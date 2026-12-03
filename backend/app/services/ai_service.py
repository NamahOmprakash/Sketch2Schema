from __future__ import annotations

import base64
import ipaddress
import json
import logging
import re
import time
from typing import Any, Literal
from urllib.parse import urlparse

import httpx
from pydantic import BaseModel, Field

from app.core.config import Settings, get_settings
from app.core.crypto import sign_s2s_request
from app.models.er_model import AttributeInput, EntityInput, ERModelInput, RelationshipInput
from app.utils.error_handler import AppError

logger = logging.getLogger("sketch2schema.ai")

VALID_CARDINALITIES = {"1:1", "1:N", "N:1", "M:N"}
AIProviderChoice = Literal["gemini", "anthropic", "openai", "ollama"]


class AIRuntimeOverride(BaseModel):
    """Per-request in-memory AI engine & BYOK override (never persisted or logged)."""

    vision_provider: AIProviderChoice | None = None
    vision_model: str | None = Field(default=None, max_length=160)
    reasoning_provider: AIProviderChoice | None = None
    reasoning_model: str | None = Field(default=None, max_length=160)
    ollama_base_url: str | None = Field(default=None, max_length=300)
    openai_base_url: str | None = Field(default=None, max_length=300)
    api_key: str | None = Field(default=None, max_length=512)
    reasoning_api_key: str | None = Field(default=None, max_length=512)


class AITestResponse(BaseModel):
    status: Literal["connected", "failed"]
    provider: str
    vision_model: str
    reasoning_model: str
    available_models: list[str] = Field(default_factory=list)
    missing_models: list[str] = Field(default_factory=list)
    latency_ms: int | None = None
    message: str

VISION_SYSTEM_PROMPT = """You inspect ONLY the attached Entity-Relationship (ER) diagram image and extract a faithful, complete structured JSON representation.

STRICT RULES:
1. Examine ONLY the attached image. Never invent, guess, or copy example entity names, attribute names, relationship names, confidence scores, or ambiguities from outside this image.
2. Extract EVERY entity box visible in the diagram, EVERY attribute attached to each entity, primary key markings (underlined, bold, key icon, or PK label), and EVERY relationship diamond or connector line.
3. Preserve separate relationships even when multiple relationship diamonds share the same label (for example two separate diamonds labeled "TEACHES" between different entity pairs MUST produce two separate entries in "relationships").
4. Do NOT collapse multiple entities or skip disconnected attributes, and do NOT invent or synthesize implied foreign-key columns or redundant parent-entity name/descriptor attributes when a relationship already links those entities; extract only attributes visibly attached to each entity in the diagram.
5. For any relationship whose cardinality markers (1, N, M, crow's foot, arrows) are unclear or missing in the image, set cardinality to "UNKNOWN" and record an entry in "ambiguities".
6. Output ONLY valid JSON conforming strictly to this generic placeholder schema:
{
  "confidence": 0.0,
  "entities": [
    {
      "name": "<ENTITY_NAME>",
      "attributes": [
        {
          "name": "<ATTRIBUTE_NAME>",
          "type": "<POSTGRES_TYPE_LIKE_INTEGER_VARCHAR(100)_TEXT_BOOLEAN_DATE_TIMESTAMP_NUMERIC(10,2)>",
          "primary_key": false,
          "nullable": true,
          "unique": false
        }
      ]
    }
  ],
  "relationships": [
    {
      "name": "<RELATIONSHIP_LABEL>",
      "entity_a": "<FIRST_ENTITY_NAME>",
      "entity_b": "<SECOND_ENTITY_NAME>",
      "cardinality": "1:1 | 1:N | N:1 | M:N | UNKNOWN"
    }
  ],
  "ambiguities": [
    "<SHORT_DESCRIPTION_OF_UNCLEAR_MARKING_IN_ATTACHED_IMAGE>"
  ]
}"""

REASONING_SYSTEM_PROMPT = """You are reviewing an extracted ER diagram model and user clarification answers.
STRICT RULES:
1. Preserve all valid extracted or user-defined entities, attributes, primary keys, and relationships (including multiple relationships with the same label across different entity pairs), unless explicitly removed by the user.
2. Apply the user's clarification answers deterministically to resolve matching ambiguities.
3. NEVER re-ask a question whose topic/id is already resolved in clarification_history.
4. Keep questions minimal, concrete, and strictly focused on unresolved primary keys, missing endpoints, or UNKNOWN cardinalities.
5. Do NOT invent or duplicate redundant foreign-key columns or parent-entity descriptor attributes (such as adding department, dept_name, or dept_id onto Professor when a Professor-Department relationship already links them); the SQL compiler generates foreign keys deterministically from relationships.
6. Output ONLY valid JSON matching:
{
  "er_model": {
    "entities": [...],
    "relationships": [...]
  },
  "pending_questions": [
    {
      "id": "clarify_1",
      "question": "Short user question",
      "type": "cardinality | primary_key | relationship_endpoints | attribute_type",
      "options": ["1:N", "N:1", "M:N", "1:1"],
      "target_relationship": null,
      "target_entity": null
    }
  ],
  "warnings": ["..."]
}"""


class ClarificationQuestion(BaseModel):
    id: str
    question: str
    type: str = "cardinality"
    options: list[str] = Field(default_factory=list)
    target_entity: str | None = None
    target_relationship: str | None = None
    entity_a: str | None = None
    entity_b: str | None = None


class ClarificationHistoryItem(BaseModel):
    question_id: str
    question: str = ""
    answer: str
    round_number: int = 1


class AIAnalysisResult(BaseModel):
    status: Literal["clarification_needed", "ready_for_preview"]
    source_provider: str
    confidence: float = 0.9
    er_model: ERModelInput
    ambiguities: list[str] = Field(default_factory=list)
    pending_questions: list[ClarificationQuestion] = Field(default_factory=list)
    clarification_history: list[ClarificationHistoryItem] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    logs: list[str] = Field(default_factory=list)


def _strip_json_fences(raw_text: str) -> str:
    text = re.sub(r"<think>[\s\S]*?</think>", "", raw_text, flags=re.IGNORECASE).strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r"\s*```$", "", text)
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end != -1 and end > start:
        return text[start : end + 1]
    return text


def _coerce_pg_type(raw: Any) -> str:
    val = str(raw or "VARCHAR(255)").strip().upper()
    if not val:
        return "VARCHAR(255)"
    aliases = {
        "INT": "INTEGER",
        "INT4": "INTEGER",
        "INT8": "BIGINT",
        "STRING": "VARCHAR(255)",
        "VARCHAR": "VARCHAR(255)",
        "BOOL": "BOOLEAN",
        "DECIMAL": "NUMERIC(10, 2)",
        "NUMBER": "NUMERIC(10, 2)",
        "DATETIME": "TIMESTAMP",
    }
    return aliases.get(val, val)


def normalize_er_payload(raw_data: dict[str, Any]) -> tuple[ERModelInput, float, list[str]]:
    """
    Normalize raw LLM extraction output into typed ERModelInput + confidence + ambiguities.
    """
    if "er_model" in raw_data and isinstance(raw_data["er_model"], dict):
        model_dict = raw_data["er_model"]
    else:
        model_dict = raw_data

    raw_entities = model_dict.get("entities") or []
    raw_relationships = model_dict.get("relationships") or []
    confidence_raw = raw_data.get("confidence", model_dict.get("confidence", 0.85))
    try:
        confidence = max(0.0, min(1.0, float(confidence_raw)))
    except (TypeError, ValueError):
        confidence = 0.85
    if confidence > 1.0:
        confidence = min(1.0, confidence / 100.0)

    entities: list[EntityInput] = []
    seen_entities: set[str] = set()
    for ent in raw_entities:
        if not isinstance(ent, dict):
            continue
        ent_name = str(ent.get("name", "")).strip()
        if not ent_name or ent_name.lower() in seen_entities:
            continue
        seen_entities.add(ent_name.lower())

        attrs: list[AttributeInput] = []
        seen_attrs: set[str] = set()
        for attr in ent.get("attributes") or []:
            if not isinstance(attr, dict):
                continue
            attr_name = str(attr.get("name", "")).strip()
            if not attr_name or attr_name.lower() in seen_attrs:
                continue
            seen_attrs.add(attr_name.lower())
            is_pk = bool(attr.get("primary_key", False))
            attrs.append(
                AttributeInput(
                    name=attr_name,
                    type=_coerce_pg_type(attr.get("type")),
                    primary_key=is_pk,
                    nullable=False if is_pk else bool(attr.get("nullable", True)),
                    unique=bool(attr.get("unique", False)),
                )
            )
        if not attrs:
            attrs.append(
                AttributeInput(
                    name=f"{ent_name.lower()}_id",
                    type="SERIAL",
                    primary_key=True,
                    nullable=False,
                )
            )
        entities.append(EntityInput(name=ent_name, attributes=attrs))

    relationships: list[RelationshipInput] = []
    raw_unknown_markers: list[str] = []
    for rel in raw_relationships:
        if not isinstance(rel, dict):
            continue
        rel_name = str(rel.get("name", "relates_to")).strip() or "relates_to"
        entity_a = str(rel.get("entity_a", "")).strip()
        entity_b = str(rel.get("entity_b", "")).strip()
        raw_card = str(rel.get("cardinality", "UNKNOWN")).strip().upper()
        is_known = raw_card in VALID_CARDINALITIES
        if entity_a or entity_b:
            rel_idx = len(relationships)
            raw_fk_side = rel.get("fk_side")
            fk_side = raw_fk_side if raw_fk_side in {"entity_a", "entity_b"} else None
            raw_on_delete = rel.get("on_delete")
            on_delete = (
                raw_on_delete
                if raw_on_delete in {"RESTRICT", "CASCADE", "SET NULL", "NO ACTION"}
                else None
            )
            raw_junc = str(rel.get("junction_table_name") or "").strip() or None
            relationships.append(
                RelationshipInput(
                    name=rel_name,
                    entity_a=entity_a,
                    entity_b=entity_b,
                    cardinality=raw_card if is_known else "1:N",  # type: ignore[arg-type]
                    junction_table_name=raw_junc,
                    fk_side=fk_side,
                    on_delete=on_delete,
                )
            )
            if not is_known:
                raw_unknown_markers.append(
                    f"UNKNOWN_CARDINALITY::{rel_idx}::{rel_name}::{entity_a}::{entity_b}"
                )

    ambiguities = [
        str(item).strip()
        for item in (raw_data.get("ambiguities") or [])
        if str(item).strip()
    ]
    ambiguities.extend(raw_unknown_markers)

    return ERModelInput(entities=entities, relationships=relationships), confidence, ambiguities


def _validate_ai_endpoint_url(raw_url: str, *, settings: Settings) -> str:
    cleaned = raw_url.strip().rstrip("/")
    parsed = urlparse(cleaned)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise AppError(
            error_code="INVALID_AI_ENDPOINT",
            message="AI endpoint URL must use http:// or https:// with a valid hostname.",
            status_code=400,
        )
    host = parsed.hostname.lower()
    if host == "169.254.169.254" or host.endswith(".internal.cloudapp.net"):
        raise AppError(
            error_code="AI_ENDPOINT_BLOCKED",
            message="Cloud metadata addresses are not allowed for AI endpoints.",
            status_code=403,
        )
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_link_local or ip.is_multicast:
            raise AppError(
                error_code="AI_ENDPOINT_BLOCKED",
                message="Link-local or multicast addresses are not allowed for AI endpoints.",
                status_code=403,
            )
        if settings.is_production and not settings.allow_private_db_hosts and (ip.is_private or ip.is_loopback):
            raise AppError(
                error_code="AI_ENDPOINT_BLOCKED",
                message="Private AI endpoint hosts are disabled in production.",
                status_code=403,
            )
    except ValueError:
        if settings.is_production and not settings.allow_private_db_hosts and host in {"localhost", "host.docker.internal"}:
            raise AppError(
                error_code="AI_ENDPOINT_BLOCKED",
                message="Localhost AI endpoint hosts are disabled in production.",
                status_code=403,
            )
    return cleaned


def _call_gemini_generate_content(
    *,
    model: str,
    parts: list[dict[str, Any]],
    system_instruction: str,
    settings: Settings,
    api_key_override: str | None = None,
) -> dict[str, Any]:
    api_key = (api_key_override or settings.gemini_api_key).strip()
    if not api_key:
        raise AppError(
            error_code="GEMINI_API_KEY_MISSING",
            message=(
                "Google Gemini API key is not configured on the server. "
                "Set GEMINI_API_KEY or switch AI_PROVIDER=ollama for local inference."
            ),
            status_code=503,
        )

    normalized_model = model.removeprefix("models/").strip() or "gemini-3.8-flash"
    candidate_models = [normalized_model]
    for fallback_model in ("gemini-3-flash-preview", "gemini-3.5-flash"):
        if fallback_model not in candidate_models:
            candidate_models.append(fallback_model)

    payload = {
        "system_instruction": {"parts": [{"text": system_instruction}]},
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": {
            "temperature": 0.1,
            "responseMimeType": "application/json",
        },
    }
    headers = {
        "Content-Type": "application/json",
        "x-goog-api-key": api_key,
    }

    last_error: str = "Unknown error"
    for model_idx, active_model in enumerate(candidate_models):
        endpoint = f"https://generativelanguage.googleapis.com/v1beta/models/{active_model}:generateContent"
        try:
            with httpx.Client(timeout=settings.gemini_timeout_seconds) as client:
                resp = client.post(endpoint, headers=headers, json=payload)
        except httpx.TimeoutException as exc:
            last_error = f"Gemini request timed out ({exc})"
            logger.warning("Gemini timeout on model %s", active_model)
            continue
        except httpx.HTTPError as exc:
            last_error = f"Gemini HTTP transport failure ({type(exc).__name__})"
            logger.warning("Gemini transport error on model %s: %s", active_model, type(exc).__name__)
            continue

        if resp.status_code in {401, 403}:
            logger.warning("Gemini API rejected API key with HTTP %d", resp.status_code)
            raise AppError(
                error_code="GEMINI_API_KEY_INVALID",
                message=(
                    f"Google Gemini API key was rejected (HTTP {resp.status_code}). "
                    "Verify GEMINI_API_KEY in the server environment."
                ),
                status_code=502,
            )

        if resp.status_code == 404:
            if model_idx == 0:
                logger.warning("Gemini model '%s' returned HTTP 404", active_model)
                raise AppError(
                    error_code="GEMINI_MODEL_NOT_FOUND",
                    message=(
                        f"Configured Gemini model '{active_model}' was not found (HTTP 404). "
                        "Verify GEMINI_VISION_MODEL and GEMINI_REASONING_MODEL."
                    ),
                    status_code=502,
                )
            continue

        if resp.status_code >= 400:
            err_detail = ""
            try:
                err_json = resp.json()
                err_detail = str(err_json.get("error", {}).get("message", "")).strip()
            except Exception:
                err_detail = ""
            logger.warning("Gemini API returned HTTP %d on model %s", resp.status_code, active_model)
            last_error = (
                f"Gemini API returned HTTP {resp.status_code}"
                + (f": {err_detail[:200]}" if err_detail else "")
            )
            if resp.status_code == 400:
                break
            # On 503/429 high demand, fall through immediately to the next candidate model
            continue

        try:
            body = resp.json()
            candidates = body.get("candidates") or []
            text_out = candidates[0]["content"]["parts"][0]["text"]
            parsed = json.loads(_strip_json_fences(text_out))
            if isinstance(parsed, dict):
                return parsed
        except (KeyError, IndexError, TypeError, ValueError) as exc:
            last_error = f"Invalid Gemini JSON response ({type(exc).__name__})"
            logger.warning("Gemini returned malformed JSON on model %s", active_model)
            if model_idx == 0:
                # Retry once on malformed JSON before trying fallback
                continue

    raise AppError(
        error_code="AI_EXTRACTION_FAILED",
        message=f"Google Gemini failed to return a valid structured ER schema: {last_error}.",
        status_code=502,
    )


def _call_ollama_chat(
    *,
    model: str,
    prompt_text: str,
    image_b64: str | None,
    settings: Settings,
    base_url_override: str | None = None,
) -> dict[str, Any]:
    base_url = _validate_ai_endpoint_url(
        base_url_override or settings.ollama_base_url,
        settings=settings,
    )
    url = f"{base_url}/api/chat"
    message: dict[str, Any] = {"role": "user", "content": prompt_text}
    if image_b64:
        message["images"] = [image_b64]

    payload: dict[str, Any] = {
        "model": model,
        "messages": [message],
        "stream": False,
        "format": "json",
        "options": {"temperature": 0.1},
    }
    if "qwen3" in model.lower():
        payload["think"] = False
    last_err = "Local Ollama AI model failed to produce valid ER JSON."
    for attempt in range(2):
        try:
            with httpx.Client(timeout=settings.ollama_timeout_seconds) as client:
                resp = client.post(url, json=payload)
            resp.raise_for_status()
            data = resp.json()
            content = data.get("message", {}).get("content", "")
            parsed = json.loads(_strip_json_fences(content))
            if isinstance(parsed, dict):
                return parsed
        except httpx.ConnectError:
            last_err = f"Cannot reach Ollama at {base_url}. Ensure Ollama is running locally."
            logger.warning("Ollama connect error on attempt %d", attempt + 1)
        except httpx.HTTPStatusError as exc:
            status_code = exc.response.status_code
            detail = exc.response.text[:160].strip()
            last_err = f"Ollama returned HTTP {status_code}: {detail or 'model error'}"
            logger.warning("Ollama HTTP %d on attempt %d", status_code, attempt + 1)
        except (httpx.HTTPError, ValueError, KeyError) as exc:
            logger.warning("Ollama call failed on attempt %d: %s", attempt + 1, type(exc).__name__)
    raise AppError(
        error_code="AI_EXTRACTION_FAILED",
        message=last_err,
        status_code=502,
    )


def _call_anthropic_messages(
    *,
    model: str,
    prompt_text: str,
    system_instruction: str,
    image_b64: str | None,
    mime_type: str,
    api_key: str | None,
    settings: Settings,
) -> dict[str, Any]:
    cleaned_key = (api_key or "").strip()
    if not cleaned_key:
        raise AppError(
            error_code="BYOK_API_KEY_MISSING",
            message="Anthropic Claude API key is required for BYOK Claude mode.",
            status_code=400,
        )
    active_model = model.strip() or "claude-sonnet-4-5"
    content: list[dict[str, Any]] = []
    if image_b64:
        content.append(
            {
                "type": "image",
                "source": {
                    "type": "base64",
                    "media_type": mime_type,
                    "data": image_b64,
                },
            }
        )
    content.append({"type": "text", "text": prompt_text})

    payload = {
        "model": active_model,
        "max_tokens": 4096,
        "temperature": 0.1,
        "system": system_instruction,
        "messages": [{"role": "user", "content": content}],
    }
    headers = {
        "Content-Type": "application/json",
        "x-api-key": cleaned_key,
        "anthropic-version": "2023-06-01",
    }
    try:
        with httpx.Client(timeout=settings.gemini_timeout_seconds) as client:
            resp = client.post("https://api.anthropic.com/v1/messages", headers=headers, json=payload)
    except httpx.TimeoutException as exc:
        raise AppError(
            error_code="AI_EXTRACTION_FAILED",
            message=f"Anthropic Claude request timed out ({exc}).",
            status_code=502,
        ) from exc
    except httpx.HTTPError as exc:
        raise AppError(
            error_code="AI_EXTRACTION_FAILED",
            message=f"Anthropic Claude transport error ({type(exc).__name__}).",
            status_code=502,
        ) from exc

    if resp.status_code in {401, 403}:
        raise AppError(
            error_code="BYOK_API_KEY_INVALID",
            message=f"Anthropic API key was rejected (HTTP {resp.status_code}).",
            status_code=502,
        )
    if resp.status_code >= 400:
        err_msg = ""
        try:
            err_msg = str(resp.json().get("error", {}).get("message", "")).strip()
        except Exception:
            err_msg = ""
        raise AppError(
            error_code="AI_EXTRACTION_FAILED",
            message=f"Anthropic Claude returned HTTP {resp.status_code}" + (f": {err_msg[:200]}" if err_msg else ""),
            status_code=502,
        )

    try:
        blocks = resp.json().get("content") or []
        text_out = "".join(
            str(b.get("text", "")) for b in blocks if isinstance(b, dict) and b.get("type") == "text"
        )
        parsed = json.loads(_strip_json_fences(text_out))
        if isinstance(parsed, dict):
            return parsed
    except (ValueError, KeyError, TypeError) as exc:
        raise AppError(
            error_code="AI_EXTRACTION_FAILED",
            message=f"Anthropic Claude returned invalid JSON ({type(exc).__name__}).",
            status_code=502,
        ) from exc

    raise AppError(
        error_code="AI_EXTRACTION_FAILED",
        message="Anthropic Claude did not return a structured JSON object.",
        status_code=502,
    )


def _call_openai_compatible_chat(
    *,
    model: str,
    prompt_text: str,
    system_instruction: str,
    image_b64: str | None,
    mime_type: str,
    api_key: str | None,
    base_url: str | None,
    settings: Settings,
) -> dict[str, Any]:
    cleaned_key = (api_key or "").strip()
    if not cleaned_key:
        raise AppError(
            error_code="BYOK_API_KEY_MISSING",
            message="OpenAI / compatible API key is required for BYOK OpenAI mode.",
            status_code=400,
        )
    resolved_base = _validate_ai_endpoint_url(
        base_url or "https://api.openai.com/v1",
        settings=settings,
    )
    endpoint = resolved_base if resolved_base.endswith("/chat/completions") else f"{resolved_base}/chat/completions"
    active_model = model.strip() or "gpt-4.1-mini"

    user_content: Any
    if image_b64:
        user_content = [
            {"type": "text", "text": prompt_text},
            {"type": "image_url", "image_url": {"url": f"data:{mime_type};base64,{image_b64}"}},
        ]
    else:
        user_content = prompt_text

    payload = {
        "model": active_model,
        "temperature": 0.1,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": system_instruction},
            {"role": "user", "content": user_content},
        ],
    }
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {cleaned_key}",
    }

    try:
        with httpx.Client(timeout=settings.gemini_timeout_seconds) as client:
            resp = client.post(endpoint, headers=headers, json=payload)
            if resp.status_code == 400 and "response_format" in resp.text.lower():
                payload.pop("response_format", None)
                resp = client.post(endpoint, headers=headers, json=payload)
    except httpx.TimeoutException as exc:
        raise AppError(
            error_code="AI_EXTRACTION_FAILED",
            message=f"OpenAI-compatible request timed out ({exc}).",
            status_code=502,
        ) from exc
    except httpx.HTTPError as exc:
        raise AppError(
            error_code="AI_EXTRACTION_FAILED",
            message=f"OpenAI-compatible transport error ({type(exc).__name__}).",
            status_code=502,
        ) from exc

    if resp.status_code in {401, 403}:
        raise AppError(
            error_code="BYOK_API_KEY_INVALID",
            message=f"API key was rejected by provider (HTTP {resp.status_code}).",
            status_code=502,
        )
    if resp.status_code >= 400:
        err_msg = ""
        try:
            err_msg = str(resp.json().get("error", {}).get("message", "")).strip()
        except Exception:
            err_msg = ""
        raise AppError(
            error_code="AI_EXTRACTION_FAILED",
            message=f"OpenAI-compatible endpoint returned HTTP {resp.status_code}" + (f": {err_msg[:200]}" if err_msg else ""),
            status_code=502,
        )

    try:
        content = resp.json()["choices"][0]["message"]["content"]
        parsed = json.loads(_strip_json_fences(str(content)))
        if isinstance(parsed, dict):
            return parsed
    except (ValueError, KeyError, IndexError, TypeError) as exc:
        raise AppError(
            error_code="AI_EXTRACTION_FAILED",
            message=f"Provider returned invalid JSON ({type(exc).__name__}).",
            status_code=502,
        ) from exc

    raise AppError(
        error_code="AI_EXTRACTION_FAILED",
        message="Provider did not return a structured JSON object.",
        status_code=502,
    )


def build_questions_from_model(
    er_model: ERModelInput,
    raw_ambiguities: list[str],
    clarification_history: list[ClarificationHistoryItem],
) -> tuple[list[ClarificationQuestion], list[str]]:
    """
    Deterministically inspect an ER model + vision ambiguities to generate concise,
    non-duplicate clarification questions (ignoring anything already answered).
    """
    answered_ids = {item.question_id for item in clarification_history}
    answered_sigs = {
        f"{item.question.strip().lower()}::{item.question_id}"
        for item in clarification_history
    }

    questions: list[ClarificationQuestion] = []
    warnings: list[str] = []

    # Check UNKNOWN cardinalities flagged by vision stage
    for amb in raw_ambiguities:
        if amb.startswith("UNKNOWN_CARDINALITY::"):
            parts = amb.split("::", 4)
            if len(parts) == 5:
                idx_str, rel_label, ea, eb = parts[1], parts[2], parts[3], parts[4]
                qid = f"rel_card_{idx_str}"
                if qid in answered_ids:
                    continue
                qtext = f"What is the cardinality of relationship '{rel_label}' between {ea or '?'} and {eb or '?'}?"
                if any(qtext.lower() in s for s in answered_sigs):
                    continue
                questions.append(
                    ClarificationQuestion(
                        id=qid,
                        question=qtext,
                        type="cardinality",
                        options=["1:N", "N:1", "M:N", "1:1"],
                        target_relationship=rel_label,
                        entity_a=ea or None,
                        entity_b=eb or None,
                    )
                )

    entity_names = {e.name.lower() for e in er_model.entities}
    for idx, rel in enumerate(er_model.relationships):
        if rel.entity_a.lower() not in entity_names or rel.entity_b.lower() not in entity_names:
            qid = f"rel_endpoints_{idx}"
            if qid not in answered_ids:
                questions.append(
                    ClarificationQuestion(
                        id=qid,
                        question=f"Confirm the entities connected by relationship '{rel.name}'.",
                        type="relationship_endpoints",
                        options=[],
                        target_relationship=rel.name,
                        entity_a=rel.entity_a or None,
                        entity_b=rel.entity_b or None,
                    )
                )

    for ent in er_model.entities:
        if not any(attr.primary_key for attr in ent.attributes):
            qid = f"pk_{ent.name.lower()}"
            if qid not in answered_ids:
                questions.append(
                    ClarificationQuestion(
                        id=qid,
                        question=f"Which attribute should serve as the Primary Key for entity '{ent.name}'?",
                        type="primary_key",
                        options=[attr.name for attr in ent.attributes] + [f"{ent.name.lower()}_id (auto SERIAL)"],
                        target_entity=ent.name,
                    )
                )

    if len(er_model.entities) == 0:
        warnings.append("No entity boxes could be detected in the uploaded diagram.")

    return questions, warnings


def apply_answers_to_model(
    er_model: ERModelInput,
    answers: dict[str, str],
    pending_questions: list[ClarificationQuestion],
    raw_ambiguities: list[str],
) -> tuple[ERModelInput, list[str]]:
    """
    Deterministically apply user clarification answers to the ER model and strip
    resolved ambiguity markers.
    """
    q_map = {q.id: q for q in pending_questions}
    updated = er_model.model_copy(deep=True)
    remaining_ambiguities = list(raw_ambiguities)

    for qid, raw_answer in answers.items():
        answer = str(raw_answer).strip()
        if not answer:
            continue
        question = q_map.get(qid)

        if qid.startswith("rel_card_"):
            try:
                rel_idx = int(qid.split("_")[-1])
            except ValueError:
                rel_idx = -1
            upper_ans = answer.upper()
            if 0 <= rel_idx < len(updated.relationships) and upper_ans in VALID_CARDINALITIES:
                updated.relationships[rel_idx].cardinality = upper_ans  # type: ignore[assignment]
            remaining_ambiguities = [
                a for a in remaining_ambiguities if not a.startswith(f"UNKNOWN_CARDINALITY::{rel_idx}::")
            ]
        elif qid.startswith("rel_endpoints_"):
            try:
                rel_idx = int(qid.split("_")[-1])
            except ValueError:
                rel_idx = -1
            if 0 <= rel_idx < len(updated.relationships) and "->" in answer:
                left, right = [p.strip() for p in answer.split("->", 1)]
                if left and right:
                    updated.relationships[rel_idx].entity_a = left
                    updated.relationships[rel_idx].entity_b = right
        elif qid.startswith("pk_") or (question and question.type == "primary_key"):
            target_entity = question.target_entity if question else qid[3:]
            for ent in updated.entities:
                if ent.name.lower() == (target_entity or "").lower():
                    chosen = answer.split(" ", 1)[0].strip()
                    matched = False
                    for attr in ent.attributes:
                        if attr.name.lower() == chosen.lower():
                            attr.primary_key = True
                            attr.nullable = False
                            matched = True
                        else:
                            attr.primary_key = False
                    if not matched and chosen:
                        ent.attributes.insert(
                            0,
                            AttributeInput(
                                name=chosen,
                                type="SERIAL",
                                primary_key=True,
                                nullable=False,
                            ),
                        )

    return updated, remaining_ambiguities


def _merge_preserved_er_model(
    baseline: ERModelInput,
    candidate: ERModelInput,
) -> ERModelInput:
    """Ensure LLM reasoning refinements never drop entities or relationships from baseline."""
    merged_entities = list(candidate.entities)
    seen_entities = {e.name.lower() for e in merged_entities}
    for ent in baseline.entities:
        if ent.name.lower() not in seen_entities:
            merged_entities.append(ent)
            seen_entities.add(ent.name.lower())

    merged_rels = list(candidate.relationships)
    seen_rel_sigs = {
        (r.name.lower(), r.entity_a.lower(), r.entity_b.lower())
        for r in merged_rels
    }
    for rel in baseline.relationships:
        sig = (rel.name.lower(), rel.entity_a.lower(), rel.entity_b.lower())
        if sig not in seen_rel_sigs:
            merged_rels.append(rel)
            seen_rel_sigs.add(sig)

    return ERModelInput(entities=merged_entities, relationships=merged_rels)


def _resolve_provider_and_model(
    *,
    role: Literal["vision", "reasoning"],
    settings: Settings,
    ai_override: AIRuntimeOverride | None,
) -> tuple[str, str]:
    if role == "vision":
        provider = (
            ai_override.vision_provider
            if ai_override and ai_override.vision_provider
            else settings.effective_vision_provider
        )
        if ai_override and ai_override.vision_model and ai_override.vision_model.strip():
            return provider, ai_override.vision_model.strip()
        defaults = {
            "gemini": settings.gemini_vision_model,
            "ollama": settings.ollama_vision_model,
            "anthropic": "claude-sonnet-4-5",
            "openai": "gpt-4.1-mini",
        }
        return provider, defaults.get(provider, settings.gemini_vision_model)

    provider = (
        ai_override.reasoning_provider
        if ai_override and ai_override.reasoning_provider
        else (
            ai_override.vision_provider
            if ai_override and ai_override.vision_provider
            else settings.effective_reasoning_provider
        )
    )
    if ai_override and ai_override.reasoning_model and ai_override.reasoning_model.strip():
        return provider, ai_override.reasoning_model.strip()
    defaults = {
        "gemini": settings.gemini_reasoning_model,
        "ollama": settings.ollama_reasoning_model,
        "anthropic": "claude-sonnet-4-5",
        "openai": "gpt-4.1-mini",
    }
    return provider, defaults.get(provider, settings.gemini_reasoning_model)


def _run_reasoning_stage(
    *,
    er_model: ERModelInput,
    raw_ambiguities: list[str],
    clarification_history: list[ClarificationHistoryItem],
    settings: Settings,
    ai_override: AIRuntimeOverride | None = None,
) -> tuple[ERModelInput, list[str], list[ClarificationQuestion], list[str], str]:
    """
    Execute the ER reasoning audit using the configured or BYOK reasoning provider
    (Google Gemini, Anthropic Claude, OpenAI/compatible, or local Ollama), preserving
    all valid entities/relationships and suppressing previously answered clarifications.
    """
    provider, model_name = _resolve_provider_and_model(
        role="reasoning", settings=settings, ai_override=ai_override
    )
    logs: list[str] = []
    reasoning_context = {
        "er_model": er_model.model_dump(),
        "ambiguities": raw_ambiguities,
        "clarification_history": [c.model_dump() for c in clarification_history],
    }
    prompt_json = json.dumps(reasoning_context, indent=2)
    reasoning_key = (
        (ai_override.reasoning_api_key or ai_override.api_key)
        if ai_override
        else None
    )

    if provider == "gemini":
        logs.append(f"Running ER reasoning audit with Google Gemini ({model_name}).")
        effective_settings = (
            settings.model_copy(update={"gemini_api_key": reasoning_key.strip()})
            if reasoning_key and reasoning_key.strip()
            else settings
        )
        raw_reasoning = _call_gemini_generate_content(
            model=model_name,
            parts=[{"text": prompt_json}],
            system_instruction=REASONING_SYSTEM_PROMPT,
            settings=effective_settings,
        )
        provider_tag = f"gemini:{model_name}"
    elif provider == "anthropic":
        logs.append(f"Running ER reasoning audit with Anthropic Claude ({model_name}).")
        raw_reasoning = _call_anthropic_messages(
            model=model_name,
            prompt_text=prompt_json,
            system_instruction=REASONING_SYSTEM_PROMPT,
            image_b64=None,
            mime_type="image/png",
            api_key=reasoning_key,
            settings=settings,
        )
        provider_tag = f"anthropic:{model_name}"
    elif provider == "openai":
        logs.append(f"Running ER reasoning audit with OpenAI-compatible ({model_name}).")
        raw_reasoning = _call_openai_compatible_chat(
            model=model_name,
            prompt_text=prompt_json,
            system_instruction=REASONING_SYSTEM_PROMPT,
            image_b64=None,
            mime_type="image/png",
            api_key=reasoning_key,
            base_url=ai_override.openai_base_url if ai_override else None,
            settings=settings,
        )
        provider_tag = f"openai:{model_name}"
    else:
        logs.append(f"Running ER reasoning audit with local Ollama ({model_name}).")
        raw_reasoning = _call_ollama_chat(
            model=model_name,
            prompt_text=f"{REASONING_SYSTEM_PROMPT}\n\n{prompt_json}",
            image_b64=None,
            settings=settings,
            base_url_override=ai_override.ollama_base_url if ai_override else None,
        )
        provider_tag = f"ollama:{model_name}"

    normalized_candidate, _conf, reason_ambiguities = normalize_er_payload(raw_reasoning)
    merged_model = _merge_preserved_er_model(er_model, normalized_candidate)
    # Keep unresolved UNKNOWN_CARDINALITY markers synced unless reasoning resolved them cleanly
    combined_ambiguities = list(dict.fromkeys([*raw_ambiguities, *reason_ambiguities]))

    det_questions, warnings = build_questions_from_model(
        merged_model, combined_ambiguities, clarification_history
    )

    answered_ids = {item.question_id for item in clarification_history}
    answered_texts = {item.question.strip().lower() for item in clarification_history if item.question}
    existing_q_texts = {q.question.strip().lower() for q in det_questions}

    merged_questions = list(det_questions)
    for raw_q in raw_reasoning.get("pending_questions") or []:
        if not isinstance(raw_q, dict):
            continue
        qtext = str(raw_q.get("question", "")).strip()
        qid = str(raw_q.get("id", "")).strip()
        if not qtext or not qid:
            continue
        if qid in answered_ids or qtext.lower() in answered_texts or qtext.lower() in existing_q_texts:
            continue
        merged_questions.append(
            ClarificationQuestion(
                id=qid,
                question=qtext,
                type=str(raw_q.get("type", "cardinality")).strip() or "cardinality",
                options=[str(o) for o in (raw_q.get("options") or []) if str(o).strip()],
                target_entity=raw_q.get("target_entity"),
                target_relationship=raw_q.get("target_relationship"),
            )
        )
        existing_q_texts.add(qtext.lower())

    for w in raw_reasoning.get("warnings") or []:
        w_str = str(w).strip()
        if w_str and w_str not in warnings:
            warnings.append(w_str)

    return merged_model, combined_ambiguities, merged_questions, logs, provider_tag


def extract_er_from_diagram(
    *,
    image_bytes: bytes,
    mime_type: str,
    settings: Settings | None = None,
    ai_override: AIRuntimeOverride | None = None,
) -> AIAnalysisResult:
    """
    Run direct-mode Vision + Reasoning extraction pipeline using Google Gemini,
    Anthropic Claude, OpenAI-compatible, or local Ollama. Receives ONLY image data
    and generic prompts — never database credentials.
    """
    cfg = settings or get_settings()
    vision_provider, model_name = _resolve_provider_and_model(
        role="vision", settings=cfg, ai_override=ai_override
    )
    logs: list[str] = []
    vision_key = ai_override.api_key if ai_override else None

    image_b64 = base64.b64encode(image_bytes).decode("ascii")
    if vision_provider == "gemini":
        logs.append(f"Running vision extraction with Google Gemini ({model_name}).")
        effective_cfg = (
            cfg.model_copy(update={"gemini_api_key": vision_key.strip()})
            if vision_key and vision_key.strip()
            else cfg
        )
        raw_json = _call_gemini_generate_content(
            model=model_name,
            parts=[
                {"text": "Inspect ONLY this ER diagram image and return the JSON structure."},
                {"inline_data": {"mime_type": mime_type, "data": image_b64}},
            ],
            system_instruction=VISION_SYSTEM_PROMPT,
            settings=effective_cfg,
        )
        source_provider = f"gemini:{model_name}"
    elif vision_provider == "anthropic":
        logs.append(f"Running vision extraction with Anthropic Claude ({model_name}).")
        raw_json = _call_anthropic_messages(
            model=model_name,
            prompt_text="Inspect ONLY this ER diagram image and return the JSON structure.",
            system_instruction=VISION_SYSTEM_PROMPT,
            image_b64=image_b64,
            mime_type=mime_type,
            api_key=vision_key,
            settings=cfg,
        )
        source_provider = f"anthropic:{model_name}"
    elif vision_provider == "openai":
        logs.append(f"Running vision extraction with OpenAI-compatible ({model_name}).")
        raw_json = _call_openai_compatible_chat(
            model=model_name,
            prompt_text="Inspect ONLY this ER diagram image and return the JSON structure.",
            system_instruction=VISION_SYSTEM_PROMPT,
            image_b64=image_b64,
            mime_type=mime_type,
            api_key=vision_key,
            base_url=ai_override.openai_base_url if ai_override else None,
            settings=cfg,
        )
        source_provider = f"openai:{model_name}"
    else:
        logs.append(f"Running vision extraction with local Ollama ({model_name}).")
        raw_json = _call_ollama_chat(
            model=model_name,
            prompt_text=f"{VISION_SYSTEM_PROMPT}\n\nInspect the attached image carefully.",
            image_b64=image_b64,
            settings=cfg,
            base_url_override=ai_override.ollama_base_url if ai_override else None,
        )
        source_provider = f"ollama:{model_name}"

    er_model, confidence, ambiguities = normalize_er_payload(raw_json)
    logs.append(
        f"Vision stage extracted {len(er_model.entities)} entities and "
        f"{len(er_model.relationships)} relationships (confidence {round(confidence * 100)}%)."
    )

    try:
        (
            audited_model,
            combined_ambiguities,
            pending_questions,
            reason_logs,
            reason_tag,
        ) = _run_reasoning_stage(
            er_model=er_model,
            raw_ambiguities=ambiguities,
            clarification_history=[],
            settings=cfg,
            ai_override=ai_override,
        )
        er_model = audited_model
        ambiguities = combined_ambiguities
        logs.extend(reason_logs)
        source_provider = f"{source_provider}->{reason_tag}"
        warnings: list[str] = []
    except AppError as exc:
        if exc.error_code in {
            "GEMINI_API_KEY_MISSING",
            "GEMINI_API_KEY_INVALID",
            "GEMINI_MODEL_NOT_FOUND",
            "BYOK_API_KEY_MISSING",
            "BYOK_API_KEY_INVALID",
        }:
            raise
        logs.append(f"Reasoning LLM fallback triggered ({exc.error_code}); using deterministic ER validator.")
        pending_questions, warnings = build_questions_from_model(
            er_model, ambiguities, clarification_history=[]
        )

    status_val: Literal["clarification_needed", "ready_for_preview"] = (
        "clarification_needed" if pending_questions else "ready_for_preview"
    )
    return AIAnalysisResult(
        status=status_val,
        source_provider=source_provider,
        confidence=confidence,
        er_model=er_model,
        ambiguities=ambiguities,
        pending_questions=pending_questions,
        clarification_history=[],
        warnings=warnings,
        logs=logs,
    )


def process_clarification_round(
    *,
    er_model: ERModelInput,
    answers: dict[str, str],
    pending_questions: list[ClarificationQuestion],
    clarification_history: list[ClarificationHistoryItem],
    raw_ambiguities: list[str],
    source_provider: str,
    settings: Settings | None = None,
    ai_override: AIRuntimeOverride | None = None,
) -> AIAnalysisResult:
    """Apply clarification answers, run reasoning audit when configured, and cap at 3 rounds."""
    round_num = max((item.round_number for item in clarification_history), default=0) + 1
    q_lookup = {q.id: q.question for q in pending_questions}
    new_history = list(clarification_history)
    for qid, ans in answers.items():
        if str(ans).strip():
            new_history.append(
                ClarificationHistoryItem(
                    question_id=qid,
                    question=q_lookup.get(qid, qid),
                    answer=str(ans).strip(),
                    round_number=round_num,
                )
            )

    updated_model, remaining_ambiguities = apply_answers_to_model(
        er_model, answers, pending_questions, raw_ambiguities
    )
    logs = [f"Processed clarification round {round_num} ({len(answers)} answer(s))."]
    warnings: list[str] = []

    cfg = settings
    if cfg is not None:
        r_provider, _ = _resolve_provider_and_model(
            role="reasoning", settings=cfg, ai_override=ai_override
        )
        has_key = (
            r_provider != "gemini"
            or bool(cfg.gemini_api_key.strip())
            or bool(ai_override and (ai_override.reasoning_api_key or ai_override.api_key))
        )
    else:
        has_key = False

    if cfg is not None and has_key:
        try:
            (
                audited_model,
                remaining_ambiguities,
                next_questions,
                reason_logs,
                _tag,
            ) = _run_reasoning_stage(
                er_model=updated_model,
                raw_ambiguities=remaining_ambiguities,
                clarification_history=new_history,
                settings=cfg,
                ai_override=ai_override,
            )
            updated_model = audited_model
            logs.extend(reason_logs)
        except AppError as exc:
            if exc.error_code in {
                "GEMINI_API_KEY_INVALID",
                "GEMINI_MODEL_NOT_FOUND",
                "BYOK_API_KEY_MISSING",
                "BYOK_API_KEY_INVALID",
            }:
                raise
            logs.append(f"Clarification reasoning fallback ({exc.error_code}).")
            next_questions, warnings = build_questions_from_model(
                updated_model, remaining_ambiguities, new_history
            )
    else:
        next_questions, warnings = build_questions_from_model(
            updated_model, remaining_ambiguities, new_history
        )

    # Cap interactive clarification rounds cleanly at 3 to prevent infinite loops
    unique_rounds = len({item.round_number for item in new_history})
    if unique_rounds >= 3 and next_questions:
        warnings.append(
            "Maximum clarification rounds (3) reached. Remaining items can be adjusted manually in ER Review."
        )
        next_questions = []

    return AIAnalysisResult(
        status="clarification_needed" if next_questions else "ready_for_preview",
        source_provider=source_provider,
        er_model=updated_model,
        ambiguities=remaining_ambiguities,
        pending_questions=next_questions,
        clarification_history=new_history,
        warnings=warnings,
        logs=logs,
    )


def test_ai_connection(
    *,
    ai_override: AIRuntimeOverride | None,
    settings: Settings,
) -> AITestResponse:
    """Verify local Ollama models (e.g. qwen2.5vl:7b / qwen3:8b) or BYOK cloud API keys."""
    start = time.perf_counter()
    v_provider, v_model = _resolve_provider_and_model(
        role="vision", settings=settings, ai_override=ai_override
    )
    r_provider, r_model = _resolve_provider_and_model(
        role="reasoning", settings=settings, ai_override=ai_override
    )

    if v_provider == "ollama" or r_provider == "ollama":
        base_url = _validate_ai_endpoint_url(
            (ai_override.ollama_base_url if ai_override else None) or settings.ollama_base_url,
            settings=settings,
        )
        try:
            with httpx.Client(timeout=min(settings.ollama_timeout_seconds, 10)) as client:
                resp = client.get(f"{base_url}/api/tags")
            resp.raise_for_status()
            models_raw = resp.json().get("models") or []
            available = [
                str(m.get("name", "")).strip()
                for m in models_raw
                if isinstance(m, dict) and str(m.get("name", "")).strip()
            ]
            required = []
            if v_provider == "ollama":
                required.append(v_model)
            if r_provider == "ollama" and r_model not in required:
                required.append(r_model)

            missing = [
                req
                for req in required
                if not any(avail == req or avail.startswith(f"{req}:") for avail in available)
            ]
            elapsed = round((time.perf_counter() - start) * 1000)
            if missing:
                return AITestResponse(
                    status="failed",
                    provider="ollama",
                    vision_model=v_model,
                    reasoning_model=r_model,
                    available_models=available,
                    missing_models=missing,
                    latency_ms=elapsed,
                    message=f"Ollama is reachable at {base_url}, but missing model(s): {', '.join(missing)}. Run: ollama pull {' && ollama pull '.join(missing)}",
                )
            return AITestResponse(
                status="connected",
                provider="ollama",
                vision_model=v_model,
                reasoning_model=r_model,
                available_models=available,
                missing_models=[],
                latency_ms=elapsed,
                message=f"Connected to Ollama at {base_url}. Required model(s) ready ({', '.join(required)}).",
            )
        except Exception as exc:
            elapsed = round((time.perf_counter() - start) * 1000)
            return AITestResponse(
                status="failed",
                provider="ollama",
                vision_model=v_model,
                reasoning_model=r_model,
                latency_ms=elapsed,
                message=f"Could not reach Ollama at {base_url} ({type(exc).__name__}). Start Ollama and verify the URL.",
            )

    # Cloud BYOK or server-configured provider test
    test_key = ai_override.api_key if ai_override else None
    try:
        if v_provider == "gemini":
            _call_gemini_generate_content(
                model=v_model,
                parts=[{"text": 'Return {"ok":true}'}],
                system_instruction="Return valid JSON.",
                settings=settings,
                api_key_override=test_key,
            )
        elif v_provider == "anthropic":
            _call_anthropic_messages(
                model=v_model,
                prompt_text='Return {"ok":true}',
                system_instruction="Return valid JSON only.",
                image_b64=None,
                mime_type="image/png",
                api_key=test_key,
                settings=settings,
            )
        elif v_provider == "openai":
            _call_openai_compatible_chat(
                model=v_model,
                prompt_text='Return {"ok":true}',
                system_instruction="Return valid JSON only.",
                image_b64=None,
                mime_type="image/png",
                api_key=test_key,
                base_url=ai_override.openai_base_url if ai_override else None,
                settings=settings,
            )
        elapsed = round((time.perf_counter() - start) * 1000)
        return AITestResponse(
            status="connected",
            provider=v_provider,
            vision_model=v_model,
            reasoning_model=r_model,
            latency_ms=elapsed,
            message=f"{v_provider.title()} API verified ({v_model} · {elapsed}ms).",
        )
    except AppError as exc:
        elapsed = round((time.perf_counter() - start) * 1000)
        return AITestResponse(
            status="failed",
            provider=v_provider,
            vision_model=v_model,
            reasoning_model=r_model,
            latency_ms=elapsed,
            message=exc.message,
        )


def trigger_n8n_signed_workflow(
    *,
    user_id: str,
    project_id: str,
    filename: str,
    mime_type: str,
    image_bytes: bytes,
    target_schema: str,
    mode: str,
    settings: Settings | None = None,
) -> dict[str, Any]:
    """
    Optional server-to-server signed webhook invocation for n8n orchestration.
    Sends signed X-S2S-* headers and NEVER includes any database credentials.
    """
    cfg = settings or get_settings()
    ts, sig = sign_s2s_request(user_id=user_id, project_id=project_id, settings=cfg)
    headers = {
        "X-S2S-User-Id": user_id,
        "X-S2S-Project-Id": project_id,
        "X-S2S-Timestamp": ts,
        "X-S2S-Signature": sig,
    }
    files = {"diagram": (filename, image_bytes, mime_type)}
    data = {
        "project_id": project_id,
        "target_schema": target_schema,
        "mode": mode,
        "user_id": user_id,
    }
    try:
        with httpx.Client(timeout=max(cfg.gemini_timeout_seconds, 120)) as client:
            resp = client.post(cfg.n8n_webhook_url, headers=headers, data=data, files=files)
        resp.raise_for_status()
        return resp.json()
    except (httpx.HTTPError, ValueError) as exc:
        raise AppError(
            error_code="N8N_WORKFLOW_ERROR",
            message=f"n8n workflow request failed: {type(exc).__name__}.",
            status_code=502,
        ) from exc
