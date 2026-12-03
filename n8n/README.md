# Sketch2Schema — n8n Orchestration Workflow (Person 2)

This directory contains the integrated n8n workflow, local Ollama setup & model scripts, configuration template, test payloads, and architecture/integration documentation for **Sketch2Schema**.

## What the Workflow Does

`n8n/Sketch2Schema.json` (36 functional nodes + 6 visual stage Sticky Notes) orchestrates the full ER-diagram-to-PostgreSQL pipeline with local Ollama AI inference by default and optional Gemini/OpenAI switching:

1. **Webhook Intake & Validation (`Validate Upload`):** Receives `POST /webhook/sketch2schema` (`multipart/form-data`) from the React frontend and validates the uploaded JPG/PNG image, file size (`MAX_IMAGE_SIZE_MB`), `mode` (`create` | `update`), `target_schema`, and configured `VISION_MODEL_PROVIDER` / `AGENT_MODEL_PROVIDER`.
2. **Vision Extraction (`Select Vision AI` — `ollama | gemini | openai`):**
   - **Ollama (default):** `Extract Image Base64` (`n8n-nodes-base.extractFromFile`) preserves binary image bytes regardless of n8n binary storage mode and `Vision: Ollama` sends them as base64 in `messages[0].images` to `${OLLAMA_BASE_URL}/api/chat` (`qwen2.5vl:7b`, `format: "json"`, `think: false`).
   - **Gemini / OpenAI:** Uses `@n8n/n8n-nodes-langchain.googleGemini` (`Vision: Gemini`) or `@n8n/n8n-nodes-langchain.openAi` (`Vision: OpenAI`).
3. **Quality Gate & Normalization (`Normalize Vision Output`):** Rejects blurry/unreadable photos (`MIN_VISION_CONFIDENCE`) and normalizes extracted ER JSON without inventing missing facts.
4. **AI Reasoning & Auditing (`Select Reasoning AI` — `ollama | gemini | openai`):**
   - **Ollama (default):** Sends ER context via `Reason: Ollama` to `${OLLAMA_BASE_URL}/api/chat` (`qwen3:8b`, GBNF JSON Schema `format`, `think: false`).
   - **Gemini / OpenAI:** Uses single-node `@n8n/n8n-nodes-langchain.openAi` (`Reason: OpenAI`, Responses JSON Schema) or `@n8n/n8n-nodes-langchain.googleGemini` (`Reason: Gemini`, JSON message).
   - Deterministic `Validate ER & Decide` checks primary keys, `entity_a`/`entity_b` endpoints, cardinalities, reserved words, blocks raw SQL output, and prepares clarification or preview payloads.
5. **Human-in-the-Loop Clarification (`Wait for Clarification`):** Emits `needs_clarification` with `job_id`, `resume_url`, `questions`, and `logs`, pauses, and loops answers back into reasoning (max 3 rounds).
6. **Backend SQL Preview (`Generate SQL Preview`):** Calls `POST ${BACKEND_URL}/api/schema/preview` with exact `SchemaPreviewRequest` JSON.
7. **SQL Approval Gate (`Wait for SQL Approval`):** `Format SQL Approval` returns `needs_approval` (`preview_id`, `sql_preview`, `er_summary`, `tables`, `warnings`, `resume_url`) and `Check SQL Approval` enforces explicit `approved: true` or rejection.
8. **Execution, Verification & Bounded Self-Repair (`Execute & Verify SQL` + `Evaluate Verification`):** Calls `POST ${BACKEND_URL}/api/schema/execute-and-verify`, inspects all verification checks, and triggers bounded self-repair (max 2 attempts) on repairable DDL/verification failures.
9. **Final Structured Response (`Send Final Results`):** Returns `CompletedResponse` (`tables` with `columns: string[]`, real PostgreSQL `sample_rows`, `verification`, `repair_attempts`, `sql_final`, `logs`).

---

## Folder Contents

```text
n8n/
├── Sketch2Schema.json                # Importable 36-node (+ 6 Sticky Notes) n8n workflow
├── README.md                         # Setup, import, testing & troubleshooting guide
├── .env.example                      # Non-secret environment variable template
├── scripts/
│   └── setup-ollama-models.sh        # Safe Ollama health check, model pull & verification script
├── test-payloads/
│   ├── sample-er-model.json          # Sample SchemaPreviewRequest matching backend ERModelInput
│   ├── sample-clarification.json     # Sample resume payload for clarification Wait node
│   └── sample-approval.json          # Sample resume payload for SQL approval Wait node
└── docs/
    ├── ollama-setup.md               # Apple Silicon M4 + Docker Ollama setup & tuning guide
    ├── workflow-architecture.md      # Node-by-node graph, state model, and error paths
    └── integration-contract.md       # Verified Frontend ↔ n8n ↔ Backend contracts
```

---

## 1. Quick Start (Docker Compose + Local Ollama)

See root [INTEGRATION.md](../INTEGRATION.md) and [docs/ollama-setup.md](docs/ollama-setup.md) for Apple Silicon native GPU vs Docker Ollama options:

```bash
# Option A: Dockerized Postgres (5433:5432), Backend (8000), n8n (5678), and Ollama (internal 11434)
docker compose -f docker-compose.yml -f docker-compose.n8n.yml up -d --build
./n8n/scripts/setup-ollama-models.sh --docker

# Option B (Recommended for Apple Silicon M4 Mac): Native macOS Ollama + Docker Postgres/Backend/n8n
OLLAMA_HOST=0.0.0.0:11434 OLLAMA_MAX_LOADED_MODELS=1 ollama serve
./n8n/scripts/setup-ollama-models.sh
OLLAMA_BASE_URL=http://host.docker.internal:11434 \
  docker compose -f docker-compose.yml -f docker-compose.n8n.yml up -d --build postgres backend n8n
```

---

## 2. Importing `Sketch2Schema.json` & Credentials

1. Open n8n (`http://localhost:5678`, image `2.44.4` / recommended **n8n ≥ 1.47**).
2. Click the menu (`...`) → **Import from File...** → select `n8n/Sketch2Schema.json` (mounted at `/files/n8n/Sketch2Schema.json` in Docker Compose).
3. **Credentials:**
   - **Ollama (`VISION_MODEL_PROVIDER=ollama`, `AGENT_MODEL_PROVIDER=ollama`):** Uses `$env.OLLAMA_BASE_URL` directly—no n8n credential required.
   - **Google Gemini (optional):** Configure `Google Gemini(PaLM) Api account` (`googlePalmApi`) and attach to `Vision: Gemini Analyze ER Diagram` & `Gemini Chat Model (Agent)`.
   - **OpenAI (optional):** Configure `OpenAI account` (`openAiApi`) and attach to `Vision: OpenAI Analyze ER Diagram` & `OpenAI Chat Model (Agent)`.
4. Save and toggle **Active** ON.

---

## 3. Environment Variables (`n8n/.env.example`)

| Variable | Default | Purpose |
| --- | --- | --- |
| `BACKEND_URL` | `http://backend:8000` | FastAPI backend URL (`http://localhost:8000` if n8n runs on host) |
| `VISION_MODEL_PROVIDER` | `ollama` | `ollama` \| `gemini` \| `openai` |
| `AGENT_MODEL_PROVIDER` | `ollama` | `ollama` \| `gemini` \| `openai` |
| `OLLAMA_BASE_URL` | `http://ollama:11434` | `http://ollama:11434` (Docker) or `http://host.docker.internal:11434` (Mac native) |
| `OLLAMA_VISION_MODEL` | `qwen2.5vl:7b` | Multimodal vision model (low-RAM alt: `qwen2.5vl:3b`) |
| `OLLAMA_AGENT_MODEL` | `qwen3:8b` | Reasoning/JSON model (low-RAM alt: `qwen3:4b`) |
| `GEMINI_VISION_MODEL` | `models/gemini-2.5-flash` | Used if `VISION_MODEL_PROVIDER=gemini` |
| `GEMINI_AGENT_MODEL` | `models/gemini-2.5-flash` | Used if `AGENT_MODEL_PROVIDER=gemini` |
| `OPENAI_VISION_MODEL` | `gpt-4o` | Used if `VISION_MODEL_PROVIDER=openai` |
| `OPENAI_AGENT_MODEL` | `gpt-4o-mini` | Used if `AGENT_MODEL_PROVIDER=openai` |
| `MIN_VISION_CONFIDENCE` | `0.45` | Minimum vision readability score before rejection |
| `MAX_IMAGE_SIZE_MB` | `10` | Maximum uploaded diagram size in MB |
| `MAX_CLARIFICATION_ROUNDS` | `3` | Maximum clarification rounds |
| `WEBHOOK_URL` | `http://localhost:5678` | Base URL for `$execution.resumeUrl` |
| `N8N_BLOCK_ENV_ACCESS_IN_NODE` | `false` | Allows `$env` reads inside expressions and Code nodes |

---

## 4. Testing End-to-End

```bash
# 1. Verify Ollama models & vision locally
./n8n/scripts/setup-ollama-models.sh --verify   # or add --docker

# 2. Upload ER diagram through n8n webhook
curl -s -X POST http://localhost:5678/webhook/sketch2schema \
  -F "file=@src/assets/images/sample_er_college_1795799125894.jpg" \
  -F "mode=create" \
  -F "target_schema=college_db" | jq .

# 3. If status=needs_clarification, submit answers to resume_url
curl -s -X POST "<RESUME_URL>" \
  -H "Content-Type: application/json" \
  -d @n8n/test-payloads/sample-clarification.json | jq .

# 4. When status=needs_approval, approve execution via resume_url
curl -s -X POST "<RESUME_URL>" \
  -H "Content-Type: application/json" \
  -d @n8n/test-payloads/sample-approval.json | jq .
```

### Connecting Person 1's Frontend
Set in root `.env`:
```env
VITE_USE_MOCKS="false"
VITE_N8N_WEBHOOK_URL="http://localhost:5678/webhook/sketch2schema"
VITE_API_BASE_URL="http://localhost:8000"
```
