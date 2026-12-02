# Sketch2Schema — Workflow Architecture (`n8n/Sketch2Schema.json`)

## High-Level Execution Flow

```mermaid
flowchart TD
    A["Frontend Webhook<br/>(POST /webhook/sketch2schema)"] --> B["Validate Input & Init State"]
    B --> C{"Is Input Valid?"}
    C -- No --> ERR["Respond Error<br/>(HTTP 200 status=error)"]
    C -- Yes --> D{"Select Vision Provider<br/>(VISION_MODEL_PROVIDER)"}
    D -- openai --> VO["Vision: OpenAI Analyze ER Diagram"]
    D -- gemini --> VG["Vision: Gemini Analyze ER Diagram"]
    VO -- err --> FVE["Format Vision Error"] --> ERR
    VG -- err --> FVE
    VO -- ok --> NV["Normalize Vision & ER Model"]
    VG -- ok --> NV
    NV --> VR{"Vision Output Valid & Readable?"}
    VR -- No --> ERR
    VR -- Yes --> PAI["Prepare Agent Input"]
    PAI --> AA["AI Agent: ER Auditor & Planner<br/>+ Gemini Chat Model<br/>+ Structured Output Parser"]
    AA -- err --> FAE["Format Agent Error"] --> ERR
    AA -- ok --> VAO["Validate Agent Output & Enforce Guardrails"]
    VAO --> IAE{"Is Agent Error?"}
    IAE -- Yes --> ERR
    IAE -- No --> NC{"Needs Clarification?"}

    NC -- Yes --> PCP["Prepare Clarification Payload"]
    PCP --> RNC["Respond Needs Clarification<br/>(closes HTTP Request #1)"]
    RNC --> WFC["Wait for Clarification<br/>(resume=webhook, responseMode=responseNode)"]
    WFC --> AUC["Apply User Clarifications"]
    AUC --> ICR{"Is Clarification Resume Valid?"}
    ICR -- No --> ERR
    ICR -- Yes --> PAI

    NC -- No --> PBP["Prepare Backend Preview"]
    PBP --> BSP["HTTP: POST /api/schema/preview"]
    BSP -- err --> FBPE["Format Backend Preview Error"] --> ERR
    BSP -- ok --> NPR["Normalize Preview Response"]
    NPR --> IPV{"Is Preview Valid?"}
    IPV -- No --> ERR
    IPV -- Yes --> RNA["Respond Needs Approval<br/>(closes HTTP Request #2 / #1)"]
    RNA --> WFA["Wait for Approval<br/>(resume=webhook, responseMode=responseNode)"]
    WFA --> EAR["Evaluate Approval Response"]
    EAR --> ISA{"Is SQL Approved?"}
    ISA -- No --> ERR
    ISA -- Yes --> BEV["HTTP: POST /api/schema/execute-and-verify"]
    BEV -- err --> HEE["Handle Execution Error"] --> DVP
    BEV -- ok --> EEV["Evaluate Execution & Verification"] --> DVP{"Did Verification Pass?"}
    DVP -- Yes --> RFS["Respond Final Success<br/>(status=completed)"]
    DVP -- No --> CASR{"Can Attempt Self-Repair?<br/>(repair_attempt < 2)"}
    CASR -- Yes --> PAI
    CASR -- No --> ERR
```

---

## Complete Node Inventory (38 Nodes)

### 1. Trigger & Input Validation
| Node Name | n8n Type | Purpose |
| --- | --- | --- |
| `Frontend Webhook` | `n8n-nodes-base.webhook` (v2) | Accepts `POST /webhook/sketch2schema` multipart uploads with `responseMode: "responseNode"` and CORS enabled. |
| `Validate Input & Init State` | `n8n-nodes-base.code` (v2) | Normalizes binary field (`file`/`image`/`data` → `binary.file`), validates JPG/PNG format, size limit (`MAX_IMAGE_SIZE_MB`), `mode` (`create`/`update`), `target_schema`, `notes`/`change_notes`, and optional `db_connection_url`; initializes isolated state object. |
| `Is Input Valid?` | `n8n-nodes-base.if` (v2) | Routes valid requests to Vision extraction and invalid requests to `Respond Error`. |

### 2. Vision Extraction & Quality Gate
| Node Name | n8n Type | Purpose |
| --- | --- | --- |
| `Select Vision Provider` | `n8n-nodes-base.if` (v2) | Branches on `$env.VISION_MODEL_PROVIDER` (`openai` vs default `gemini`). |
| `Vision: Gemini Analyze ER Diagram` | `@n8n/n8n-nodes-langchain.googleGemini` (v1) | Multimodal `image.analyze` using binary `file` input and Gemini Vision model. `onError: "continueErrorOutput"`. |
| `Vision: OpenAI Analyze ER Diagram` | `@n8n/n8n-nodes-langchain.openAi` (v1.8) | Multimodal `image.analyze` using base64 `file` input and GPT-4o (`detail: high`). `onError: "continueErrorOutput"`. |
| `Format Vision Error` | `n8n-nodes-base.code` (v2) | Converts Vision API/credential failures into structured `VISION_MODEL_ERROR` JSON with trace logs. |
| `Normalize Vision & ER Model` | `n8n-nodes-base.code` (v2) | Parses strict JSON from either provider, enforces the readability/confidence threshold (`MIN_VISION_CONFIDENCE`), and normalizes `entities` and `relationships` without inventing missing fields. |
| `Vision Output Valid & Readable?` | `n8n-nodes-base.if` (v2) | Rejects blurry/unreadable images or malformed Vision JSON to `Respond Error`. |

### 3. AI Agent Auditing & Deterministic Guardrails
| Node Name | n8n Type | Purpose |
| --- | --- | --- |
| `Prepare Agent Input` | `n8n-nodes-base.code` (v2) | Single convergence point before the AI Agent (fed by initial extraction, clarification loop, and self-repair loop). Strips `internal_db_url` so credentials never reach AI nodes. |
| `AI Agent: ER Auditor & Planner` | `@n8n/n8n-nodes-langchain.agent` (v1.8) | Audits entity consistency, primary keys, relationship endpoints, cardinalities, naming conflicts, and repair fixes. `hasOutputParser: true`, `onError: "continueErrorOutput"`. |
| `Gemini Chat Model (Agent)` | `@n8n/n8n-nodes-langchain.lmChatGoogleGemini` (v1) | Language model sub-node attached via `ai_languageModel` (`temperature: 0.1`). |
| `Structured Output Parser` | `@n8n/n8n-nodes-langchain.outputParserStructured` (v1.2) | Enforces strict JSON schema (`decision`, `reasoning`, `questions`, `warnings`, `validated_er_model`) via `ai_outputParser`. |
| `Format Agent Error` | `n8n-nodes-base.code` (v2) | Catches AI Agent/LLM errors cleanly and emits `AI_AGENT_ERROR`. |
| `Validate Agent Output & Enforce Guardrails` | `n8n-nodes-base.code` (v2) | Verifies schema structure, rejects any raw SQL emitted by the agent, checks missing PKs or dangling relationship endpoints/cardinalities, flags PostgreSQL reserved keywords, and enforces `MAX_CLARIFICATION_ROUNDS`. |
| `Is Agent Error?` | `n8n-nodes-base.if` (v2) | Routes agent/guardrail failures to `Respond Error`. |
| `Needs Clarification?` | `n8n-nodes-base.if` (v2) | Branches between Clarification Wait loop (`needs_clarification`) and Backend SQL Preview (`ready_for_preview`). |

### 4. Clarification Pause & Multi-Round Loop
| Node Name | n8n Type | Purpose |
| --- | --- | --- |
| `Prepare Clarification Payload` | `n8n-nodes-base.code` (v2) | Increments `clarification_round`, builds `NeedsClarificationResponse` with `$execution.resumeUrl`. |
| `Respond Needs Clarification` | `n8n-nodes-base.respondToWebhook` (v1.1) | Closes the active HTTP call immediately so the connection is never held open while waiting for the user. |
| `Wait for Clarification` | `n8n-nodes-base.wait` (v1.1) | Suspends execution in n8n DB (`resume: "webhook"`, `httpMethod: "POST"`, `responseMode: "responseNode"`, 60-minute timeout). |
| `Apply User Clarifications` | `n8n-nodes-base.code` (v2) | Validates resume payload (`answers`, `job_id`), detects Wait timeout, records answers in `clarification_history`, and logs the resume event. |
| `Is Clarification Resume Valid?` | `n8n-nodes-base.if` (v2) | Valid resume loops back to `Prepare Agent Input`; timeout or mismatched `job_id` goes to `Respond Error`. |

### 5. Backend SQL Preview & User Approval Gate
| Node Name | n8n Type | Purpose |
| --- | --- | --- |
| `Prepare Backend Preview` | `n8n-nodes-base.code` (v2) | Formats `POST /api/schema/preview` JSON payload (`project_id`, `target_schema`, `mode`, `notes`, `er_model`, plus optional `db_connection_url`). |
| `Backend SQL Preview` | `n8n-nodes-base.httpRequest` (v4.2) | Calls `${BACKEND_URL}/api/schema/preview` (30s timeout, `onError: "continueErrorOutput"`). |
| `Format Backend Preview Error` | `n8n-nodes-base.code` (v2) | Surfaces backend unavailability or HTTP failure as `BACKEND_PREVIEW_FAILED` without fabricating SQL. |
| `Normalize Preview Response` | `n8n-nodes-base.code` (v2) | Validates non-empty SQL preview and builds frontend `NeedsApprovalResponse` (`status: "needs_approval"`, `preview_id`, `sql_preview`, `er_summary`, `warnings`, `resume_url`). |
| `Is Preview Valid?` | `n8n-nodes-base.if` (v2) | Routes empty/rejected previews to `Respond Error`. |
| `Respond Needs Approval` | `n8n-nodes-base.respondToWebhook` (v1.1) | Returns SQL preview and `resume_url` to frontend before pausing. |
| `Wait for Approval` | `n8n-nodes-base.wait` (v1.1) | Suspends execution until explicit user approval/rejection arrives via `POST $execution.resumeUrl` (60-minute timeout). |
| `Evaluate Approval Response` | `n8n-nodes-base.code` (v2) | Enforces `approved === true` (ignores any arbitrary SQL supplied by frontend), handles explicit rejection (`SQL_EXECUTION_REJECTED`) and timeout (`APPROVAL_WAIT_TIMEOUT`). |
| `Is SQL Approved?` | `n8n-nodes-base.if` (v2) | Approved requests proceed to backend execution; rejected/timed-out requests exit via `Respond Error`. |

### 6. Execution, Verification, Bounded Self-Repair & Responders
| Node Name | n8n Type | Purpose |
| --- | --- | --- |
| `Backend Execute & Verify` | `n8n-nodes-base.httpRequest` (v4.2) | Calls `${BACKEND_URL}/api/schema/execute-and-verify` with `{ project_id, preview_id, approved: true }` (60s timeout). |
| `Handle Execution Error` | `n8n-nodes-base.code` (v2) | Distinguishes structured HTTP 400/422 SQL/verification errors (eligible for bounded self-repair) from transport outages (`BACKEND_UNAVAILABLE`). |
| `Evaluate Execution & Verification` | `n8n-nodes-base.code` (v2) | Evaluates 4-point verification scorecard (`valid_inserts`, `duplicate_pk_blocked`, `bad_fk_blocked`, `null_pk_blocked`). Triggers self-repair (`repair_attempt < 2`) or builds final `completed` response. |
| `Did Verification Pass?` | `n8n-nodes-base.if` (v2) | Passing executions go to `Respond Final Success`; failures go to `Can Attempt Self-Repair?`. |
| `Can Attempt Self-Repair?` | `n8n-nodes-base.if` (v2) | If `outcome === 'repair'` (`repair_attempt <= 2`), loops back to `Prepare Agent Input` → Agent fix → Backend Preview → Mandatory User Re-Approval. Otherwise exits to `Respond Error`. |
| `Respond Final Success` | `n8n-nodes-base.respondToWebhook` (v1.1) | Sends `CompletedResponse` JSON (`HTTP 200`) back to the approval resume request. |
| `Respond Error` | `n8n-nodes-base.respondToWebhook` (v1.1) | Shared terminal responder for all validation, vision, agent, timeout, rejection, backend, and repair-limit errors. |

---

## State Preservation Across Loops and Wait Nodes

In n8n, `$json` is replaced whenever an HTTP Request, AI Agent, or Wait node executes. To preserve complete workflow state across multiple clarification rounds, Wait pauses, and repair cycles without referencing unexecuted branches:

1. Every major stage passes a cloned `state` envelope inside `json.state`.
2. Any node placed immediately after a split, Wait, HTTP Request, or AI Agent reads from its **deterministic immediate state-holder predecessor** via `$('Node Name').last().json`:
   - `Normalize Vision & ER Model` / `Format Vision Error` → `$('Validate Input & Init State').last().json`
   - `Validate Agent Output & Enforce Guardrails` / `Format Agent Error` → `$('Prepare Agent Input').last().json`
   - `Apply User Clarifications` → `$('Prepare Clarification Payload').last().json`
   - `Normalize Preview Response` / `Format Backend Preview Error` → `$('Prepare Backend Preview').last().json`
   - `Evaluate Approval Response` → `$('Normalize Preview Response').last().json`
   - `Evaluate Execution & Verification` / `Handle Execution Error` → `$('Evaluate Approval Response').last().json`

Because `Prepare Agent Input` is the single convergence node before `AI Agent: ER Auditor & Planner`, using `.last()` always retrieves the latest iteration's state during both multi-round clarification and self-repair loops.

## Credential Isolation Boundaries

- `db_connection_url` (optional user input from Step 1) is stored exclusively in `state.internal_db_url`.
- `Prepare Agent Input` explicitly constructs a fresh `agentContext` object omitting `internal_db_url`, so database credentials are **never** sent to Gemini/OpenAI prompts, AI Agent memory, `logs`, or frontend HTTP responses.
- `internal_db_url` is attached only inside `Prepare Backend Preview` when calling Person 3's FastAPI backend (if provided).
