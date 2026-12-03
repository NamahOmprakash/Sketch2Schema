# Sketch2Schema — Workflow Architecture (`n8n/Sketch2Schema.json`)

## High-Level Execution Flow (36 Functional Nodes + 6 Visual Stage Notes)

Organized into 5 color-coded swimlanes plus a shared Error Handling lane on the n8n canvas:

```mermaid
flowchart TD
    A["Frontend Webhook<br/>(POST /webhook/sketch2schema)"] --> B["Validate Upload"]
    B --> C{"Upload Valid?"}
    C -- No --> ERR["Respond Error<br/>(HTTP 200 status=error)"]

    C -- Yes --> SVA{"Select Vision AI<br/>(ollama | openai | gemini)"}
    SVA -- ollama --> EIB["Extract Image Base64"] --> BOVR["Build Ollama Vision Request"] --> VOLL["Vision: Ollama<br/>(POST /api/chat images=[b64])"]
    SVA -- openai --> VOAI["Vision: OpenAI"]
    SVA -- gemini --> VGEM["Vision: Gemini"]
    BOVR & VOLL & VOAI & VGEM -- err --> FAE["Format AI Error"] --> ERR
    VOLL & VOAI & VGEM -- ok --> NVO["Normalize Vision Output"] --> DR{"Diagram Readable?"}
    DR -- No --> ERR

    DR -- Yes --> PRI["Prepare Reasoning Input"] --> SRA{"Select Reasoning AI<br/>(ollama | openai | gemini)"}
    SRA -- ollama --> BORR["Build Ollama Reasoning Request"] --> ROLL["Reason: Ollama<br/>(POST /api/chat JSON Schema)"]
    SRA -- openai --> ROAI["Reason: OpenAI (Responses JSON Schema)"]
    SRA -- gemini --> RGEM["Reason: Gemini (JSON Message)"]
    ROLL & ROAI & RGEM -- err --> FAE
    ROLL & ROAI & RGEM -- ok --> VED["Validate ER & Decide"] --> RED{"Route ER Decision"}

    RED -- error --> ERR
    RED -- needs_clarification --> SCP["Send Clarification Prompt"] --> WFC["Wait for Clarification"] --> AC["Apply Clarifications"] --> CV{"Clarification Valid?"}
    CV -- No --> ERR
    CV -- Yes --> PRI

    RED -- ready_for_preview --> GSP["Generate SQL Preview<br/>(POST /api/schema/preview)"]
    GSP -- err --> HBE["Handle Backend Error"]
    GSP -- ok --> FSA["Format SQL Approval"]
    FSA -- err --> HBE
    FSA -- ok --> SSP["Send SQL Preview"] --> WSA["Wait for SQL Approval"] --> CSA["Check SQL Approval"] --> SA{"SQL Approved?"}
    SA -- No --> ERR

    SA -- Yes --> EVS["Execute & Verify SQL<br/>(POST /api/schema/execute-and-verify)"]
    EVS -- err --> HBE --> RVR
    EVS -- ok --> EV["Evaluate Verification"] --> RVR{"Route Verification Result"}
    RVR -- completed --> SFR["Send Final Results<br/>(status=completed)"]
    RVR -- repair --> PRI
    RVR -- error --> ERR
```

---

## Key Simplifications & Design Decisions

1. **Clear `Switch` Routing & Visual Stage Notes:**
   - Replaced nested `If` chains with 4 labeled `n8n-nodes-base.switch` nodes (`Select Vision AI`, `Select Reasoning AI`, `Route ER Decision`, `Route Verification Result`) and 6 canvas Sticky Notes marking each stage.
   - Replaced multi-node LangChain Agent + Chat Model + Parser clusters with single direct `@n8n/n8n-nodes-langchain.openAi` (v2.1 `text/response`) and `@n8n/n8n-nodes-langchain.googleGemini` (v1.1 `text/message`) nodes.
2. **Binary Image Preservation (`Extract Image Base64`):**
   - Uses `n8n-nodes-base.extractFromFile` (`operation: "binaryToPropery"`, `binaryPropertyName: "file"`, `keepSource: "both"`) so image bytes work cleanly in both `default` and `filesystem-v2` binary modes.
   - `Build Ollama Vision Request` encodes base64 into `messages[0].images` with `format: "json"` and `think: false`.
3. **Unified Error Handlers (`Format AI Error` & `Handle Backend Error`):**
   - `Format AI Error` handles failures from both Vision and Reasoning branches without silent cloud fallbacks (`OLLAMA_UNAVAILABLE`, `MODEL_NOT_INSTALLED`, `MODEL_RESOURCE_EXHAUSTED`, `VISION_NOT_SUPPORTED_BY_MODEL`, `MISSING_IMAGE_BYTES`, `IMAGE_TOO_LARGE`, timeouts).
   - `Handle Backend Error` handles both Preview and Execution backend errors, routing repairable DDL errors back into bounded self-repair while halting immediately on `404`/`409`/`422`/`503`.
4. **Loop-Safe State Tracking (`_step_seq`):**
   - Multi-round clarification and repair loops increment `state._step_seq` and `state.stage` so shared error nodes always read the newest execution state, while keeping `state.internal_db_url` out of AI prompts, logs, and API responses.
