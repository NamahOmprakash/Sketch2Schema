# Sketch2Schema — n8n Orchestration Workflow (Person 2)

This directory contains the standalone n8n workflow, configuration template, test payloads, and integration documentation for **Sketch2Schema**.

## What the Workflow Does

`n8n/Sketch2Schema.json` orchestrates the end-to-end ER-diagram-to-PostgreSQL compilation lifecycle without holding long HTTP connections open while waiting for human input:

1. **Webhook Intake & Validation:** Receives `POST /webhook/sketch2schema` (`multipart/form-data`) from the React frontend and validates the uploaded JPG/PNG diagram, file size, operation `mode` (`create` | `update`), `target_schema`, and optional `db_connection_url`.
2. **Vision Extraction:** Routes the binary image to a genuinely multimodal vision model (**Google Gemini Vision** by default, or **OpenAI GPT-4o Vision** when `VISION_MODEL_PROVIDER=openai`) to extract entities, attributes, data types, keys, relationships, cardinalities, optionality, and readability confidence.
3. **Quality Gate & Normalization:** Rejects severely blurry or unreadable images before compilation and normalizes the extracted ER JSON without inventing missing facts.
4. **AI Agent Auditing (`@n8n/n8n-nodes-langchain.agent` + Structured Output Parser):** Validates primary keys, relationship endpoints, cardinalities, naming conflicts (including PostgreSQL reserved keywords), and decides whether to request clarification or advance to SQL preview. Never generates or executes SQL directly.
5. **Human-in-the-Loop Clarification (`Wait` node):** Returns `needs_clarification` with `job_id`, `resume_url`, `questions`, and `logs`, pauses via a Webhook `Wait` node, applies user answers on resume, and loops back to the AI Agent (capped at `MAX_CLARIFICATION_ROUNDS`, default `3`).
6. **Backend SQL Preview:** Calls Person 3's FastAPI service (`POST ${BACKEND_URL}/api/schema/preview`) with the validated ER model JSON.
7. **SQL Approval Gate (`Wait` node):** Returns `needs_approval` (with `preview_id`, `sql_preview`, `er_summary`, `warnings`, and `resume_url`) and pauses until the user explicitly submits `approved: true` or rejects.
8. **Execution, Verification & Bounded Self-Repair:** Calls `POST ${BACKEND_URL}/api/schema/execute-and-verify`. If constraint verification or execution fails, routes structured error diagnostics back to the AI Agent for ER correction, fetches a fresh SQL preview, and requires user re-approval—strictly capped at **2 repair attempts**.
9. **Final Structured Response:** Returns verified table definitions, columns, sample rows, relationships, verification scorecard, repair trace, and agent logs to the frontend.

---

## Folder Contents

```text
n8n/
├── Sketch2Schema.json              # Importable n8n workflow (38 nodes)
├── README.md                       # Setup, import, testing & troubleshooting guide
├── .env.example                    # Non-secret environment variable template
├── test-payloads/
│   ├── sample-er-model.json        # Sample normalized ER payload for backend preview
│   ├── sample-clarification.json   # Sample resume payload for clarification Wait node
│   └── sample-approval.json        # Sample resume payload for SQL approval Wait node
└── docs/
    ├── workflow-architecture.md    # Node-by-node graph, state model, and error paths
    └── integration-contract.md     # Frontend ↔ n8n ↔ Backend JSON contracts
```

---

## 1. How to Import the Workflow JSON

1. Open your n8n instance (recommended **n8n >= 1.47** so `Wait` v1.1 supports `responseMode: "responseNode"` cleanly).
2. In the n8n top-right menu (`...`), select **Import from File...**
3. Choose `n8n/Sketch2Schema.json`.
4. Save the workflow immediately after import.

---

## 2. Required n8n Credentials

API keys are **never** hardcoded in `Sketch2Schema.json` or `.env.example`. Configure them in n8n under **Settings / Credentials**:

1. **Google Gemini (PaLM) API (`googlePalmApi`)** — *Required by default*
   - Credential Name in workflow: `Google Gemini(PaLM) Api account`
   - Used by:
     - `Vision: Gemini Analyze ER Diagram`
     - `Gemini Chat Model (Agent)` (connected to `AI Agent: ER Auditor & Planner`)
   - Paste your Google AI Studio / Gemini API key.
2. **OpenAI API (`openAiApi`)** — *Required only when `VISION_MODEL_PROVIDER=openai`*
   - Credential Name in workflow: `OpenAI account`
   - Used by: `Vision: OpenAI Analyze ER Diagram`

After creating credentials in n8n, open those nodes in the imported canvas and bind them to your saved credentials.

---

## 3. Environment Variables

Copy the settings from `n8n/.env.example` into your n8n runtime environment (or Docker Compose `.env`):

| Variable | Default | Purpose |
| --- | --- | --- |
| `BACKEND_URL` | `http://localhost:8000` | Base URL for Person 3's FastAPI backend |
| `VISION_MODEL_PROVIDER` | `gemini` | `gemini` or `openai` |
| `GEMINI_VISION_MODEL` | `models/gemini-2.5-flash` | Multimodal vision model for Gemini |
| `GEMINI_AGENT_MODEL` | `models/gemini-2.5-flash` | Chat model for the ER Auditor AI Agent |
| `OPENAI_VISION_MODEL` | `gpt-4o` | Multimodal vision model if `VISION_MODEL_PROVIDER=openai` |
| `MIN_VISION_CONFIDENCE` | `0.45` | Rejects blurry/glare photos below threshold |
| `MAX_IMAGE_SIZE_MB` | `10` | Upload size limit in MB |
| `MAX_CLARIFICATION_ROUNDS` | `3` | Prevents infinite clarification loops |
| `WEBHOOK_URL` | `http://localhost:5678` | Ensures `$execution.resumeUrl` points to a reachable n8n URL |
| `N8N_DEFAULT_CORS` | `true` | Enables CORS responses for browser requests |
| `WEBHOOK_CORS_ALLOWED_ORIGINS` | `http://localhost:3000` | Allows the React frontend origin |
| `N8N_BLOCK_ENV_ACCESS_IN_NODE` | `false` | Allows `$env` reads inside expressions and Code nodes |

---

## 4. How to Configure the Vision Model

- **Default (Gemini Vision):** Keep `VISION_MODEL_PROVIDER=gemini` and attach your `Google Gemini(PaLM) Api account` credential to `Vision: Gemini Analyze ER Diagram`.
- **Switch to OpenAI Vision:** Set `VISION_MODEL_PROVIDER=openai`, restart n8n, and attach your `OpenAI account` credential to `Vision: OpenAI Analyze ER Diagram`.
- **Optional Agent Swap:** The `AI Agent: ER Auditor & Planner` defaults to `Gemini Chat Model (Agent)`. You may replace that single sub-node with `OpenAI Chat Model` on the canvas without modifying any prompts, parsers, or connections.

---

## 5. How to Connect Person 3's Backend

- **Same machine (n8n on host + FastAPI on host):**
  ```env
  BACKEND_URL=http://localhost:8000
  ```
- **Docker Compose (n8n in one container, FastAPI in another container):**
  Use the Docker Compose service name instead of `localhost`:
  ```env
  BACKEND_URL=http://backend:8000
  ```
  (On macOS/Windows Docker Desktop where FastAPI runs directly on the host rather than in Compose, use `http://host.docker.internal:8000`.)

> See `n8n/docs/integration-contract.md` for exact provisional backend endpoint payloads (`POST /api/schema/preview` and `POST /api/schema/execute-and-verify`) so Person 2 and Person 3 can reconcile any schema differences during integration.

---

## 6. How to Connect Person 1's Frontend

In the repository root (Person 1's frontend), configure `.env` locally (do not commit `.env`, which is gitignored):

```env
VITE_USE_MOCKS="false"
VITE_N8N_WEBHOOK_URL="http://localhost:5678/webhook/sketch2schema"
VITE_API_BASE_URL="http://localhost:8000"
```

When testing against an unactivated workflow in n8n's editor (**Execute workflow** button), use `/webhook-test/sketch2schema` temporarily; for normal runs, activate the workflow and use `/webhook/sketch2schema`.

---

## 7. Testing Step-by-Step

### Test 1: Initial Webhook Upload

```bash
curl -s -X POST http://localhost:5678/webhook/sketch2schema \
  -F "file=@src/assets/images/sample_er_college_1795799125894.jpg" \
  -F "mode=create" \
  -F "target_schema=college_db" | jq .
```

Expected response: JSON with `status: "needs_clarification"` (or `status: "needs_approval"` if unambiguous), a `job_id`, and a `resume_url`.

### Test 2: Clarification Resume

Copy `resume_url` and `job_id` from Test 1, update `n8n/test-payloads/sample-clarification.json` with that `job_id`, and post to `resume_url`:

```bash
curl -s -X POST "<RESUME_URL_FROM_STEP_1>" \
  -H "Content-Type: application/json" \
  -d @n8n/test-payloads/sample-clarification.json | jq .
```

Expected response: JSON with `status: "needs_approval"`, `preview_id`, `sql_preview`, `er_summary`, and a `resume_url`.

### Test 3: SQL Approval & Execution

Update `n8n/test-payloads/sample-approval.json` with the same `job_id` and post to the approval `resume_url`:

```bash
curl -s -X POST "<RESUME_URL_FROM_STEP_2>" \
  -H "Content-Type: application/json" \
  -d @n8n/test-payloads/sample-approval.json | jq .
```

Expected response: JSON with `status: "completed"`, `tables`, `verification`, `repair_attempts`, and `logs` (or `status: "needs_approval"` again if self-repair modified the ER model and requires re-approval).

To test **rejection**, send `{"approved": false, "job_id": "<JOB_ID>"}`. The workflow halts immediately with `error_code: "SQL_EXECUTION_REJECTED"` without calling `/api/schema/execute-and-verify`.

### Test 4: Error Cases

- **Missing image:** Omit `-F "file=..."` → returns `{ "status": "error", "error_code": "MISSING_IMAGE", ... }`.
- **Blurry image:** Upload `src/assets/images/sample_er_blurry_1795799126737.jpg` → rejected at Vision quality gate (`error_code: "BLURRY_OR_UNREADABLE_IMAGE"`).

---

## 8. Activating the Production Workflow

1. Ensure credentials (`googlePalmApi` and optional `openAiApi`) are attached with no warning badges.
2. Verify `WEBHOOK_URL` matches the public/host URL reachable by the frontend (`http://localhost:5678` locally).
3. Toggle the workflow **Active** switch ON in the n8n top bar.
4. Confirm the production webhook path is `POST /webhook/sketch2schema` (not `/webhook-test/...`).

---

## 9. Troubleshooting Common Errors

- **404 on `/webhook/sketch2schema`:** Workflow is inactive (use `/webhook-test/sketch2schema` only while clicking **Listen for Test Event**, or toggle **Active** ON for `/webhook/sketch2schema`).
- **`$env` access denied error in n8n:** Set `N8N_BLOCK_ENV_ACCESS_IN_NODE=false` in n8n's environment and restart n8n.
- **CORS error in browser on `localhost:3000`:** Ensure `N8N_DEFAULT_CORS=true` and `WEBHOOK_CORS_ALLOWED_ORIGINS=http://localhost:3000` (or `*`) are configured on n8n so browser `OPTIONS` preflight requests on both `/webhook/*` and `/webhook-waiting/*` succeed.
- **`resume_url` points to `http://localhost:5678` when running remotely or inside Docker:** Set `WEBHOOK_URL` to the externally reachable URL of n8n.
- **Resume webhook returns `{"message": "Workflow was started"}` instead of JSON (`needs_approval` / `completed`):** Your n8n version may be older than 1.47 where `Wait` v1.1 ignores `responseMode: "responseNode"`. Upgrade n8n, or see the asynchronous polling alternative in `n8n/docs/integration-contract.md`.
- **`ECONNREFUSED 127.0.0.1:8000` inside `Backend SQL Preview`:** n8n is running inside Docker and trying to reach `localhost:8000` inside its own container. Change `BACKEND_URL` to `http://backend:8000` or `http://host.docker.internal:8000`.
