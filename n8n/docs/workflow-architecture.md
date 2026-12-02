# Sketch2Schema — Workflow Architecture (`n8n/Sketch2Schema.json`)

## High-Level Execution Flow (50 Nodes)

```mermaid
flowchart TD
    A["Frontend Webhook<br/>(POST /webhook/sketch2schema)"] --> B["Validate Input & Init State"]
    B --> C{"Is Input Valid?"}
    C -- No --> ERR["Respond Error<br/>(HTTP 200 status=error)"]
    C -- Yes --> VPO{"Is Vision Provider Ollama?"}
    VPO -- Yes --> EIB["Extract Image Base64<br/>(binary.file → image_base64)"]
    EIB --> POVR["Prepare Ollama Vision Request"]
    POVR --> IOVR{"Is Ollama Vision Payload Ready?"}
    IOVR -- No --> ERR
    IOVR -- Yes --> VOLL["Vision: Ollama Analyze ER Diagram<br/>(POST /api/chat images=[b64])"]
    VOLL -- err --> FVE["Format Vision Error"] --> ERR
    VOLL -- ok --> NV["Normalize Vision & ER Model"]
    VPO -- No --> SVP{"Select Vision Provider<br/>(openai vs gemini)"}
    SVP -- openai --> VOAI["Vision: OpenAI Analyze ER Diagram"]
    SVP -- gemini --> VGEM["Vision: Gemini Analyze ER Diagram"]
    VOAI -- err --> FVE
    VGEM -- err --> FVE
    VOAI -- ok --> NV
    VGEM -- ok --> NV

    NV --> VR{"Vision Output Valid & Readable?"}
    VR -- No --> ERR
    VR -- Yes --> PAI["Prepare Agent Input"]
    PAI --> APO{"Is Agent Provider Ollama?"}
    APO -- Yes --> POAR["Prepare Ollama Agent Request"] --> AOLL["Agent: Ollama ER Auditor<br/>(POST /api/chat JSON Schema)"]
    AOLL -- err --> FAE["Format Agent Error"] --> ERR
    AOLL -- ok --> VAO["Validate Agent Output & Enforce Guardrails"]
    APO -- No --> SCAP{"Select Cloud Agent Provider<br/>(openai vs gemini)"}
    SCAP -- openai --> AAOAI["AI Agent: ER Auditor (OpenAI)<br/>+ OpenAI Chat Model + Parser"]
    SCAP -- gemini --> AAGEM["AI Agent: ER Auditor & Planner<br/>+ Gemini Chat Model + Parser"]
    AAOAI -- err --> FAE
    AAGEM -- err --> FAE
    AAOAI -- ok --> VAO
    AAGEM -- ok --> VAO

    VAO --> IAE{"Is Agent Error?"}
    IAE -- Yes --> ERR
    IAE -- No --> NC{"Needs Clarification?"}
    NC -- Yes --> PCP["Prepare Clarification Payload"] --> RNC["Respond Needs Clarification"] --> WFC["Wait for Clarification"] --> AUC["Apply User Clarifications"] --> ICR{"Is Clarification Resume Valid?"}
    ICR -- No --> ERR
    ICR -- Yes --> PAI

    NC -- No --> PBP["Prepare Backend Preview"] --> BSP["HTTP: POST /api/schema/preview"]
    BSP -- err --> FBPE["Format Backend Preview Error"] --> ERR
    BSP -- ok --> NPR["Normalize Preview Response"] --> IPV{"Is Preview Valid?"}
    IPV -- No --> ERR
    IPV -- Yes --> RNA["Respond Needs Approval"] --> WFA["Wait for Approval"] --> EAR["Evaluate Approval Response"] --> ISA{"Is SQL Approved?"}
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

## Key Design Decisions for Local Ollama & Multi-Provider Support

1. **Binary Image Preservation (`Extract Image Base64`):**
   - Uses `n8n-nodes-base.extractFromFile` (`operation: "binaryToPropery"`, `binaryPropertyName: "file"`, `keepSource: "both"`), which invokes n8n's `getBinaryDataBuffer` helper so real image bytes work in both `default` and `filesystem-v2` binary modes and inside n8n 2.x Task Runners.
   - `Prepare Ollama Vision Request` passes raw base64 image data inside `messages[0].images` to `${OLLAMA_BASE_URL}/api/chat` with `format: "json"` and `think: false`.
2. **Independent Provider Routing (`VISION_MODEL_PROVIDER` & `AGENT_MODEL_PROVIDER`):**
   - Each provider (`ollama`, `gemini`, `openai`) uses an isolated branch rather than `ModelSelector`, preventing n8n from requiring credentials for unused cloud providers when running locally on Ollama.
   - Ollama failures (`OLLAMA_UNAVAILABLE`, `MODEL_NOT_INSTALLED`, `MODEL_RESOURCE_EXHAUSTED`, `VISION_NOT_SUPPORTED_BY_MODEL`, `VISION_MODEL_TIMEOUT`, `AGENT_MODEL_TIMEOUT`) never fall back silently to paid external APIs.
3. **Structured Output & Guardrails:**
   - Ollama reasoning (`Agent: Ollama ER Auditor`) uses Ollama's native GBNF JSON Schema `format` parameter (`AGENT_SCHEMA_OBJ`) plus `think: false`.
   - `Validate Agent Output & Enforce Guardrails` deterministically checks primary keys, relationship `entity_a`/`entity_b` references, cardinalities, raw SQL policy violations, PostgreSQL reserved keywords, and clarification loop bounds (`MAX_CLARIFICATION_ROUNDS`).
4. **State Preservation Across Loops & Wait Nodes:**
   - Every branch after a split, Wait, HTTP Request, or AI Agent reads from its guaranteed-executed predecessor via `$('Node Name').last().json` (`Validate Input & Init State`, `Prepare Agent Input`, `Prepare Clarification Payload`, `Prepare Backend Preview`, `Normalize Preview Response`, `Evaluate Approval Response`).
   - `db_connection_url` is stored in `state.internal_db_url` only and stripped from `Prepare Agent Input`, `Prepare Backend Preview`, logs, and responses.
