# Sketch2Schema — Integration Contract

This document specifies all JSON and HTTP contracts between **Person 1 (Frontend)**, **Person 2 (n8n)**, and **Person 3 (FastAPI Backend)**.

Each interface is explicitly labeled as either:
- **CONFIRMED:** Directly observed in the repository's existing frontend code (`src/services/api.ts`, `src/types/workflow.ts`, `src/App.tsx`, `.env.example`).
- **PROVISIONAL:** Derived from Person 2/3 integration specifications because Person 3's backend branch is not yet merged into this branch.

---

## 1. Frontend → n8n: Initial Diagram Upload (**CONFIRMED**)

- **Endpoint:** `POST ${VITE_N8N_WEBHOOK_URL}` (default `http://localhost:5678/webhook/sketch2schema`)
- **Source of truth:** `src/services/api.ts` (`analyzeDiagram`)
- **Content-Type:** `multipart/form-data`

| Form Field | Type | Required | Notes / Reconciliation |
| --- | --- | --- | --- |
| `file` | Binary (`File`) | Yes | JPG, JPEG, or PNG. Note: n8n `Validate Input & Init State` also accepts `image` or `data` binary fields for CLI testing convenience and normalizes to `binary.file`. |
| `mode` | String | Yes | `'create'` or `'update'`. |
| `target_schema` | String | Conditional | Required by frontend validation when `mode === 'update'`; optional in `create` mode (n8n defaults to sanitized `project_id` or `'generated'`). |
| `notes` | String | No | Sent by frontend (`formData.append('notes', ...)`). n8n accepts both `notes` and provisional `change_notes`. |
| `db_connection_url` | String | No | Optional `postgresql://...` or `postgres://...` URL. Isolated internally by n8n and never sent to AI models or returned in responses. |
| `project_id` | String | No (Provisional) | Not currently sent by `src/services/api.ts`. n8n derives a sanitized `project_id` from `target_schema` or defaults to `'project_001'`. |

---

## 2. n8n → Frontend: Workflow Stage Responses (**CONFIRMED**)

**Source of truth:** `src/types/workflow.ts` (`WorkflowResponse`) and `src/App.tsx` (`applyWorkflowResponse`).

> **Important Contract Reconciliation (`needs_approval` vs `approval_required`):**
> The provisional specification referenced `approval_required`, but `src/types/workflow.ts` and `src/App.tsx` strictly switch on `res.status === 'needs_approval'`. Returning `approval_required` would cause `App.tsx` to fall into the error branch. Therefore, n8n returns **`status: "needs_approval"`** while also including **`preview_id`** in the payload for backend correlation.

> **Important HTTP Status Convention for Errors:**
> In `src/services/api.ts`, if `res.ok` is `false` (HTTP 4xx/5xx), the frontend discards the JSON body and builds a generic `Webhook request failed` error with a single synthetic log entry. To preserve full n8n diagnostic `logs` inside `ErrorView.tsx`, `Respond Error` returns **HTTP `200`** with `status: "error"`, `error_code`, `message`, and `logs`.

### 2A. Clarification Needed (`needs_clarification`)
```json
{
  "status": "needs_clarification",
  "job_id": "job_m4x9k_12",
  "project_id": "college_db",
  "resume_url": "http://localhost:5678/webhook-waiting/12",
  "questions": [
    {
      "id": "teaches_cardinality",
      "question": "The \"TEACHES\" diamond connects PROFESSOR and COURSE with overlapping labels. What is the intended cardinality?",
      "type": "choice",
      "options": ["1:N", "M:N", "1:1"]
    },
    {
      "id": "enrollment_pk",
      "question": "Confirm or customize the primary key column name for the ENROLLS junction table.",
      "type": "text"
    }
  ],
  "logs": [
    {
      "step": "ER Graph Validation",
      "tool": "er_auditor_agent",
      "message": "Detected 2 ambiguity item(s) requiring human clarification (round 1/3).",
      "timestamp": "2026-12-02T16:30:00.000Z"
    }
  ]
}
```

### 2B. SQL Approval Gate (`needs_approval`)
```json
{
  "status": "needs_approval",
  "job_id": "job_m4x9k_12",
  "preview_id": "preview_abc123",
  "project_id": "college_db",
  "resume_url": "http://localhost:5678/webhook-waiting/12",
  "mode": "create",
  "target_schema": "college_db",
  "er_summary": {
    "entities": [
      {
        "name": "student",
        "primary_key": "student_id",
        "attributes": ["student_id", "name", "major", "email"]
      }
    ],
    "relationships": [
      { "from": "student", "to": "course", "cardinality": "M:N" }
    ]
  },
  "sql_preview": "CREATE SCHEMA IF NOT EXISTS college_db;\nCREATE TABLE college_db.student (...);",
  "warnings": [],
  "logs": []
}
```

### 2C. Execution & Verification Completed (`completed`)
Combines every field required by `CompletedResponse` (`src/types/workflow.ts`) plus enriched schema/relationship fields for visual rendering:

```json
{
  "status": "completed",
  "job_id": "job_m4x9k_12",
  "project_id": "college_db",
  "target_schema": "college_db",
  "schema_name": "college_db",
  "sql_final": "CREATE SCHEMA IF NOT EXISTS college_db; ...",
  "verification": {
    "valid_inserts": true,
    "duplicate_pk_blocked": true,
    "bad_fk_blocked": true,
    "null_pk_blocked": true
  },
  "repair_attempts": [
    {
      "attempt": 1,
      "error": "ERROR: syntax error at or near \"order\"",
      "action_taken": "Renamed entity 'order' to 'orders' and re-generated preview.",
      "resolved": true
    }
  ],
  "tables": [
    {
      "name": "student",
      "columns": ["student_id", "name", "major", "email"],
      "sample_rows": [
        { "student_id": 1001, "name": "Aarav Patel", "major": "CS", "email": "aarav@univ.edu" }
      ],
      "data_types": { "student_id": "INTEGER", "name": "VARCHAR(120)" },
      "primary_keys": ["student_id"],
      "foreign_keys": []
    }
  ],
  "relationships": [
    { "from": "student", "to": "course", "cardinality": "M:N" }
  ],
  "er_summary": { "entities": [], "relationships": [] },
  "errors": [],
  "logs": []
}
```

### 2D. Structured Error (`error`)
```json
{
  "status": "error",
  "error_code": "BLURRY_OR_UNREADABLE_IMAGE",
  "job_id": "job_m4x9k_12",
  "message": "Diagram image was rejected because it could not be read reliably...",
  "logs": [
    {
      "step": "Quality Gate Rejected",
      "tool": "workflow_guard",
      "message": "Measured diagram readability confidence 14% (minimum 45%).",
      "timestamp": "2026-12-02T16:30:01.000Z"
    }
  ]
}
```

---

## 3. Frontend → n8n: Resume Requests (**CONFIRMED**)

**Source of truth:** `src/services/api.ts` (`resumeWorkflow`) and `src/App.tsx`.

### 3A. Clarification Answer Submission
- **Endpoint:** `POST ${resume_url}`
- **Headers:** `Content-Type: application/json`, `Accept: application/json`
- **Body:**
```json
{
  "job_id": "job_m4x9k_12",
  "answers": {
    "teaches_cardinality": "1:N",
    "enrollment_pk": "enrollment_id"
  }
}
```
- **n8n Response:** Returns either another `needs_clarification` (multi-round, up to `MAX_CLARIFICATION_ROUNDS`), `needs_approval` (once SQL preview is generated), or `error`.

### 3B. SQL Approval / Rejection Submission
- **Endpoint:** `POST ${resume_url}`
- **Headers:** `Content-Type: application/json`, `Accept: application/json`
- **Body (Approve):**
```json
{
  "approved": true,
  "job_id": "job_m4x9k_12"
}
```
- **Body (Reject — supported by n8n even if current frontend Cancel resets locally):**
```json
{
  "approved": false,
  "job_id": "job_m4x9k_12"
}
```
- **Security Guarantee:** `Evaluate Approval Response` ignores any raw SQL sent from the client and forwards only `{ project_id, preview_id, approved: true }` to the backend.
- **n8n Response:** Returns `completed`, `needs_approval` (if backend verification fails and self-repair proposes modified SQL requiring fresh user approval), or `error`.

---

## 4. n8n ↔ Backend (Person 3 FastAPI) Contracts

### 4A. Schema Discovery (Frontend → Backend Direct) (**CONFIRMED**)
- **Endpoint:** `GET ${VITE_API_BASE_URL}/api/schemas`
- **Source of truth:** `src/services/api.ts` (`listSchemas`)
- **Expected Response:**
```json
{
  "schemas": ["college_db", "ecommerce_v1", "project_001"]
}
```

### 4B. SQL Preview Generation (**PROVISIONAL**)
- **Endpoint:** `POST ${BACKEND_URL}/api/schema/preview`
- **Request Body (sent by n8n `Backend SQL Preview`):**
```json
{
  "project_id": "project_001",
  "target_schema": "college_db",
  "mode": "create",
  "notes": "Optional migration notes in update mode",
  "er_model": {
    "entities": [
      {
        "name": "student",
        "primary_key": "student_id",
        "attributes": [
          { "name": "student_id", "data_type": "INTEGER", "nullable": false, "unique": true }
        ]
      }
    ],
    "relationships": [
      { "name": "enrolls", "from": "student", "to": "course", "cardinality": "M:N", "optionality": "optional" }
    ]
  }
}
```
*(Optional `db_connection_url` is included only if provided by the user in Step 1 Advanced Settings.)*

- **Expected Backend Response (Provisional):**
```json
{
  "preview_id": "preview_123",
  "target_schema": "college_db",
  "sql_preview": "CREATE SCHEMA IF NOT EXISTS college_db;\n...",
  "warnings": [],
  "er_summary": {
    "entities": [],
    "relationships": []
  }
}
```
*(n8n also accepts `sql` as a fallback alias for `sql_preview`, and `schema_name` as a fallback alias for `target_schema`.)*

### 4C. SQL Execution & Verification (**PROVISIONAL**)
- **Endpoint:** `POST ${BACKEND_URL}/api/schema/execute-and-verify`
- **Request Body (sent by n8n `Backend Execute & Verify`):**
```json
{
  "project_id": "project_001",
  "preview_id": "preview_123",
  "approved": true
}
```
- **Expected Backend Response (Provisional — Success):**
```json
{
  "status": "completed",
  "schema_name": "college_db",
  "sql_final": "CREATE SCHEMA IF NOT EXISTS college_db;\n...",
  "verification": {
    "valid_inserts": true,
    "duplicate_pk_blocked": true,
    "bad_fk_blocked": true,
    "null_pk_blocked": true
  },
  "tables": [
    {
      "name": "student",
      "columns": ["student_id", "name"],
      "sample_rows": [{ "student_id": 1, "name": "Aarav Patel" }],
      "data_types": { "student_id": "INTEGER", "name": "VARCHAR(120)" },
      "primary_keys": ["student_id"],
      "foreign_keys": []
    }
  ],
  "relationships": [
    { "from": "student", "to": "course", "cardinality": "M:N" }
  ]
}
```
- **Expected Backend Response (Provisional — Verification or Execution Failure):**
  Either HTTP `200` with `status: "failed"` / `verification_passed: false` / any `verification.* === false` / `errors: [...]`, **or** HTTP `400`/`422` containing `verification`, `failed_checks`, `sql_error`, or `errors`. In both cases, n8n routes diagnostics to the AI Agent for up to 2 bounded self-repair cycles with mandatory re-approval.

---

## 5. Asynchronous Execution & Long-Running Considerations

1. **Zero indefinite HTTP wait:** The initial `POST /webhook/sketch2schema` request terminates at `Respond Needs Clarification` or `Respond Needs Approval` **before** entering any `Wait` node. Each `Wait` node suspends state in n8n's database and resumes only when the frontend calls `resume_url`.
2. **Synchronous per-step resume assumption in current frontend (`src/services/api.ts`):**
   - Currently, `resumeWorkflow(resumeUrl, payload)` awaits the HTTP response directly from the `resume_url` POST call.
   - To support that without modifying Person 1's frontend, both `Wait for Clarification` and `Wait for Approval` are configured with `"responseMode": "responseNode"` (requires **n8n >= 1.47**).
3. **Optional Future Polling Integration (if behind strict gateway timeouts or older n8n):**
   - If the team runs behind a strict reverse-proxy timeout (<60s for Vision + Agent + Postgres execution) or an older n8n version where `Wait` returns `202` / `{"message":"Workflow was started"}`, Person 1 & Person 2 can adopt a job-status polling endpoint (`GET /webhook/sketch2schema/status?job_id=...` or FastAPI `GET /api/jobs/{job_id}`) where `resumeWorkflow` receives `{ status: "processing", job_id, status_url }` and `Step2Progress` polls until `needs_clarification`, `needs_approval`, `completed`, or `error`. No frontend edits were made in this branch per repository isolation rules.
