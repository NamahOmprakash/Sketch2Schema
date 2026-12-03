from __future__ import annotations

from pathlib import Path
import json
import pytest
import httpx

from app.core.config import Settings
from app.services import ai_service
from app.utils.error_handler import AppError


def test_gemini_extraction_preserves_duplicate_relationship_labels_and_uses_header_auth(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured_requests: list[dict] = []

    class _FakeResponse:
        status_code = 200

        def __init__(self, payload: dict) -> None:
            self._payload = payload

        def json(self) -> dict:
            return self._payload

    class _FakeClient:
        def __init__(self, timeout: float) -> None:
            self.timeout = timeout

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url: str, headers: dict, json: dict):
            captured_requests.append({"url": url, "headers": headers, "json": json})
            req_parts = json["contents"][0]["parts"]
            if any("inline_data" in p for p in req_parts):
                model_json = {
                    "confidence": 0.94,
                    "entities": [
                        {
                            "name": "STUDENT",
                            "attributes": [
                                {"name": "student_id", "type": "INTEGER", "primary_key": True},
                                {"name": "name", "type": "VARCHAR(100)", "nullable": False},
                            ],
                        },
                        {
                            "name": "COURSE",
                            "attributes": [
                                {"name": "course_id", "type": "INTEGER", "primary_key": True},
                                {"name": "title", "type": "VARCHAR(120)", "nullable": False},
                            ],
                        },
                        {
                            "name": "PROFESSOR",
                            "attributes": [
                                {"name": "prof_id", "type": "INTEGER", "primary_key": True},
                            ],
                        },
                        {
                            "name": "DEPARTMENT",
                            "attributes": [
                                {"name": "dept_id", "type": "INTEGER", "primary_key": True},
                            ],
                        },
                    ],
                    "relationships": [
                        {"name": "ENROLLS", "entity_a": "STUDENT", "entity_b": "COURSE", "cardinality": "M:N"},
                        {"name": "TEACHES", "entity_a": "PROFESSOR", "entity_b": "COURSE", "cardinality": "1:N"},
                        {"name": "TEACHES", "entity_a": "PROFESSOR", "entity_b": "DEPARTMENT", "cardinality": "UNKNOWN"},
                    ],
                    "ambiguities": ["Second TEACHES relationship missing cardinality marker"],
                }
            else:
                ctx = json_lib.loads(req_parts[0]["text"])
                model_json = {
                    "er_model": ctx["er_model"],
                    "pending_questions": [],
                    "warnings": [],
                }
            return _FakeResponse(
                {
                    "candidates": [
                        {"content": {"parts": [{"text": json_lib.dumps(model_json)}]}}
                    ]
                }
            )

    json_lib = json
    monkeypatch.setattr(httpx, "Client", _FakeClient)

    cfg = Settings(
        ai_provider="gemini",
        gemini_api_key="test-secret-gemini-key-xyz",
        gemini_vision_model="gemini-3.8-flash",
        gemini_reasoning_model="gemini-4-argon",
    )

    result = ai_service.extract_er_from_diagram(
        image_bytes=b"fake-png-bytes",
        mime_type="image/png",
        settings=cfg,
    )

    # Both vision AND reasoning models invoked via direct orchestration
    assert len(captured_requests) == 2
    vision_req, reason_req = captured_requests[0], captured_requests[1]
    assert "gemini-3.8-flash:generateContent" in vision_req["url"]
    assert "gemini-4-argon:generateContent" in reason_req["url"]
    for req in (vision_req, reason_req):
        # Security check: API key must be sent via x-goog-api-key header, NEVER in URL query params
        assert "test-secret-gemini-key-xyz" not in req["url"]
        assert req["headers"]["x-goog-api-key"] == "test-secret-gemini-key-xyz"
        # Ensure zero DB credential fields exist anywhere in prompt payload
        serialized_prompt = json.dumps(req["json"]).lower()
        assert "password" not in serialized_prompt
        assert "postgresql://" not in serialized_prompt

    # Ensure BOTH separate TEACHES relationships and all 4 entities were preserved
    assert len(result.er_model.entities) == 4
    assert len(result.er_model.relationships) == 3
    teaches = [r for r in result.er_model.relationships if r.name == "TEACHES"]
    assert len(teaches) == 2

    # Unclear cardinality produces targeted clarification question
    assert result.status == "clarification_needed"
    assert len(result.pending_questions) == 1
    q = result.pending_questions[0]
    assert q.id == "rel_card_2"

    # Submitting clarification resolves the ambiguity and never re-asks the question
    clarified = ai_service.process_clarification_round(
        er_model=result.er_model,
        answers={q.id: "N:1"},
        pending_questions=result.pending_questions,
        clarification_history=result.clarification_history,
        raw_ambiguities=result.ambiguities,
        source_provider=result.source_provider,
    )
    assert clarified.status == "ready_for_preview"
    assert clarified.pending_questions == []
    assert clarified.er_model.relationships[2].cardinality == "N:1"


def test_gemini_missing_key_and_malformed_json_failures(monkeypatch: pytest.MonkeyPatch) -> None:
    cfg_no_key = Settings(ai_provider="gemini", gemini_api_key="")
    with pytest.raises(AppError) as exc_missing:
        ai_service.extract_er_from_diagram(
            image_bytes=b"abc", mime_type="image/png", settings=cfg_no_key
        )
    assert exc_missing.value.error_code == "GEMINI_API_KEY_MISSING"
    assert exc_missing.value.status_code == 503

    class _BadJsonResp:
        status_code = 200

        def json(self) -> dict:
            return {"candidates": [{"content": {"parts": [{"text": "NOT VALID JSON {{{"}]}}]}

    class _BadClient:
        def __init__(self, timeout: float) -> None:
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, *args, **kwargs):
            return _BadJsonResp()

    monkeypatch.setattr(httpx, "Client", _BadClient)
    cfg = Settings(ai_provider="gemini", gemini_api_key="key-123")
    with pytest.raises(AppError) as exc_bad:
        ai_service.extract_er_from_diagram(
            image_bytes=b"abc", mime_type="image/png", settings=cfg
        )
    assert exc_bad.value.error_code == "AI_EXTRACTION_FAILED"
    assert exc_bad.value.status_code == 502

    # Invalid API key (401/403) surfaces clear GEMINI_API_KEY_INVALID error without exposing key
    class _UnauthorizedResp:
        status_code = 403

        def json(self) -> dict:
            return {"error": {"message": "API key not valid"}}

    class _UnauthorizedClient:
        def __init__(self, timeout: float) -> None:
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, *args, **kwargs):
            return _UnauthorizedResp()

    monkeypatch.setattr(httpx, "Client", _UnauthorizedClient)
    with pytest.raises(AppError) as exc_unauth:
        ai_service.extract_er_from_diagram(
            image_bytes=b"abc", mime_type="image/png", settings=Settings(ai_provider="gemini", gemini_api_key="bad-key-secret")
        )
    assert exc_unauth.value.error_code == "GEMINI_API_KEY_INVALID"
    assert "bad-key-secret" not in exc_unauth.value.message


def test_n8n_workflow_json_hardened_and_gemini_default() -> None:
    candidate = Path("/n8n/Sketch2Schema.json")
    if not candidate.exists():
        candidate = Path(__file__).resolve().parent.parent.parent / "n8n" / "Sketch2Schema.json"
    if not candidate.exists():
        pytest.skip("n8n workflow JSON not mounted in test container.")

    wf = json.loads(candidate.read_text(encoding="utf-8"))
    nodes = wf["nodes"]
    assert len(nodes) == 42

    serialized = json.dumps(wf)
    assert "structuredClone" not in serialized
    assert "gemini-2.5" not in serialized
    assert "gemini-3.8-flash" in serialized

    node_map = {n["name"]: n for n in nodes}
    assert "RAW_CREDENTIALS_FORBIDDEN" in node_map["Validate Upload"]["parameters"]["jsCode"]
    assert node_map["Generate SQL Preview"]["parameters"]["sendHeaders"] is True
    assert node_map["Execute & Verify SQL"]["parameters"]["sendHeaders"] is True


def test_ollama_provider_routes_vision_and_reasoning_without_gemini(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ollama_calls: list[dict] = []

    class _FakeOllamaResponse:
        def __init__(self, content_dict: dict) -> None:
            self._content_dict = content_dict

        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict:
            return {"message": {"content": json.dumps(self._content_dict)}}

    class _FakeHttpClient:
        def __init__(self, timeout: float) -> None:
            self.timeout = timeout

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url: str, json: dict | None = None, headers: dict | None = None, **kwargs):
            assert "generativelanguage.googleapis.com" not in url, "Gemini must NOT be called when Ollama is selected"
            ollama_calls.append({"url": url, "json": json})
            model_name = (json or {}).get("model")
            msg = ((json or {}).get("messages") or [{}])[0]
            if msg.get("images"):
                assert model_name == "qwen2.5vl:7b"
                return _FakeOllamaResponse(
                    {
                        "confidence": 0.92,
                        "entities": [
                            {
                                "name": "STUDENT",
                                "attributes": [{"name": "student_id", "type": "INTEGER", "primary_key": True}],
                            },
                            {
                                "name": "COURSE",
                                "attributes": [{"name": "course_id", "type": "INTEGER", "primary_key": True}],
                            },
                        ],
                        "relationships": [
                            {"name": "ENROLLS", "entity_a": "STUDENT", "entity_b": "COURSE", "cardinality": "UNKNOWN"}
                        ],
                        "ambiguities": ["ENROLLS cardinality unmarked"],
                    }
                )
            assert model_name == "qwen3:8b"
            assert (json or {}).get("think") is False
            content_obj = globals()["json"].loads(msg["content"].split("\n\n", 1)[1])
            return _FakeOllamaResponse({"er_model": content_obj["er_model"], "pending_questions": [], "warnings": []})

    def _forbid_gemini(*args, **kwargs):
        raise AssertionError("_call_gemini_generate_content must NEVER run when provider is ollama")

    monkeypatch.setattr(httpx, "Client", _FakeHttpClient)
    monkeypatch.setattr(ai_service, "_call_gemini_generate_content", _forbid_gemini)

    cfg = Settings(
        ai_provider="ollama",
        vision_model_provider="ollama",
        reasoning_model_provider="ollama",
        ollama_base_url="http://host.docker.internal:11434",
        gemini_api_key="",
    )
    assert cfg.effective_vision_provider == "ollama"
    assert cfg.effective_reasoning_provider == "ollama"
    assert cfg.ollama_vision_model == "qwen2.5vl:7b"
    assert cfg.ollama_reasoning_model == "qwen3:8b"

    result = ai_service.extract_er_from_diagram(
        image_bytes=b"png-bytes",
        mime_type="image/png",
        settings=cfg,
    )
    assert result.source_provider == "ollama:qwen2.5vl:7b->ollama:qwen3:8b"
    assert len(ollama_calls) == 2
    assert ollama_calls[0]["url"] == "http://host.docker.internal:11434/api/chat"
    assert ollama_calls[0]["json"]["model"] == "qwen2.5vl:7b"
    assert ollama_calls[1]["url"] == "http://host.docker.internal:11434/api/chat"
    assert ollama_calls[1]["json"]["model"] == "qwen3:8b"
    assert result.status == "clarification_needed"

    clarified = ai_service.process_clarification_round(
        er_model=result.er_model,
        answers={"rel_card_0": "M:N"},
        pending_questions=result.pending_questions,
        clarification_history=result.clarification_history,
        raw_ambiguities=result.ambiguities,
        source_provider=result.source_provider,
        settings=cfg,
    )
    assert len(ollama_calls) == 3
    assert ollama_calls[2]["json"]["model"] == "qwen3:8b"
    assert clarified.status == "ready_for_preview"
    assert clarified.er_model.relationships[0].cardinality == "M:N"


def test_byok_anthropic_and_openai_overrides_and_ollama_tags_check(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[dict] = []

    class _Resp:
        def __init__(self, status_code: int, payload: dict) -> None:
            self.status_code = status_code
            self._payload = payload
            self.text = json.dumps(payload)

        def raise_for_status(self) -> None:
            if self.status_code >= 400:
                raise httpx.HTTPStatusError("err", request=None, response=self)  # type: ignore[arg-type]

        def json(self) -> dict:
            return self._payload

    class _Client:
        def __init__(self, timeout: float) -> None:
            self.timeout = timeout

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def get(self, url: str):
            calls.append({"method": "GET", "url": url})
            return _Resp(
                200,
                {"models": [{"name": "qwen2.5vl:7b"}, {"name": "qwen3:8b"}]},
            )

        def post(self, url: str, headers: dict | None = None, json: dict | None = None):
            calls.append({"method": "POST", "url": url, "headers": headers or {}, "json": json or {}})
            if "anthropic.com" in url:
                return _Resp(
                    200,
                    {
                        "content": [
                            {
                                "type": "text",
                                "text": '{"confidence":0.95,"entities":[{"name":"USER","attributes":[{"name":"user_id","type":"INTEGER","primary_key":true}]}],"relationships":[],"ambiguities":[]}',
                            }
                        ]
                    },
                )
            return _Resp(
                200,
                {
                    "choices": [
                        {
                            "message": {
                                "content": '{"er_model":{"entities":[{"name":"USER","attributes":[{"name":"user_id","type":"INTEGER","primary_key":true}]}],"relationships":[]},"pending_questions":[],"warnings":[]}'
                            }
                        }
                    ]
                },
            )

    monkeypatch.setattr(httpx, "Client", _Client)
    cfg = Settings(ai_provider="gemini", gemini_api_key="")

    # 1. Mixed BYOK: Anthropic Claude Vision + OpenAI Reasoning
    res = ai_service.extract_er_from_diagram(
        image_bytes=b"png-bytes",
        mime_type="image/png",
        settings=cfg,
        ai_override=ai_service.AIRuntimeOverride(
            vision_provider="anthropic",
            vision_model="claude-sonnet-4-5",
            reasoning_provider="openai",
            reasoning_model="gpt-4.1-mini",
            api_key="sk-ant-test",
            reasoning_api_key="sk-openai-test",
        ),
    )
    assert res.source_provider == "anthropic:claude-sonnet-4-5->openai:gpt-4.1-mini"
    assert res.status == "ready_for_preview"
    assert calls[0]["headers"]["x-api-key"] == "sk-ant-test"
    assert calls[1]["headers"]["Authorization"] == "Bearer sk-openai-test"

    # 2. Local Ollama /api/tags test for qwen2.5vl:7b and qwen3:8b
    ollama_test = ai_service.test_ai_connection(
        ai_override=ai_service.AIRuntimeOverride(
            vision_provider="ollama",
            vision_model="qwen2.5vl:7b",
            reasoning_provider="ollama",
            reasoning_model="qwen3:8b",
            ollama_base_url="http://localhost:11434",
        ),
        settings=cfg,
    )
    assert ollama_test.status == "connected"
    assert "qwen2.5vl:7b" in ollama_test.available_models
    assert ollama_test.missing_models == []



