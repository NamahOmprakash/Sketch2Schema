# Sketch2Schema — Integration Contract

This document records the **verified** JSON and HTTP contracts connecting **Frontend (`src/`)**, **n8n (`n8n/`)**, and **Backend (`backend/`)**.

---

## 1. Compatibility & Reconciliation Summary

| Integration Point | Backend Actual Contract (`backend/`) | n8n Handling (`n8n/Sketch2Schema.json`) | Frontend Actual Contract (`src/`) |
| --- | --- | --- | --- |
| Ollama Vision / Agent | `POST ${OLLAMA_BASE_URL}/api/chat` with `{ model, stream: false, think: false, format: "json" \| Schema, messages }` | `Extract Image Base64` encodes `binary.file` to base64 in `messages[0].images`; `Normalize Vision` & `Validate Agent Output` parse `message.content` | N/A |
| Schema Discovery | `GET /api/schemas` → `{ "schemas": string[] }` | N/A (Frontend calls Backend directly) | `listSchemas()` expects `{ schemas: string[] }` |
| SQL Preview Request | `POST /api/schema/preview` expects `{ project_id, target_schema, er_model }` where each entity has `attributes: [{ name, type, primary_key, nullable, unique }]` and each relationship has `{ name, entity_a, entity_b, cardinality }` | `Validate Agent Output` & `Prepare Backend Preview` map Vision/Agent output strictly to `SchemaPreviewRequest` (no unsupported top-level fields) | N/A |
| SQL Preview Response | Returns `{ status: "preview_ready", project_id, preview_id, target_schema, sql, tables, relationships, warnings }` | `Normalize Preview Response` reads `sql`, `preview_id`, `tables`, `relationships`, `warnings` and emits `status: "needs_approval"` | `App.tsx` switches on `res.status === 'needs_approval'` and reads `er_summary`, `sql_preview`, `warnings`, `resume_url` |
| SQL Execution Request | `POST /api/schema/execute-and-verify` expects `{ project_id, preview_id, approved: true }` | `Evaluate Approval Response` verifies `approved === true`, ignores any client-supplied SQL, and forwards exact `ExecuteAndVerifyRequest` | `Step4Approval` posts `{ approved: true, job_id }` to `resume_url` |
| Execution & Verification Response | Returns `{ status: "completed", project_id, preview_id, schema_name, target_schema, sql_final, tables: [{ name, columns: TableResultColumn[], sample_rows }], relationships, verification: VerificationResult }` | `Evaluate Execution & Verification` flattens `tables[].columns` to `string[]` (preserving `column_details`), maps `duplicate_primary_key_blocked` / `invalid_foreign_key_blocked` / `null_primary_key_blocked` to frontend scorecard keys, and checks `verification.overall_status` | `Step5Results` reads `target_schema`, `sql_final`, `verification.{valid_inserts, duplicate_pk_blocked, bad_fk_blocked, null_pk_blocked}`, `repair_attempts`, `tables[{ name, columns: string[], sample_rows }]`, `logs` |
| Backend Error Responses | HTTP `400`, `403`, `404`, `409`, `413`, `422`, `500`, `503` with `{ status: "error", error_code, message, details? }` | `Format Backend Preview Error` & `Handle Execution Error` parse FastAPI `error_code`/`message`/`details` and respond `HTTP 200` `{ status: "error", error_code, message, logs }` | `api.ts` parses JSON on HTTP `200` so `ErrorView.tsx` displays full agent `logs` |

---

## 2. Frontend ↔ n8n Contracts

### 2A. Initial Diagram Upload (`POST /webhook/sketch2schema`)
- **Content-Type:** `multipart/form-data` (`src/services/api.ts`)
- **Fields:**
  - `file` (required JPG/JPEG/PNG; n8n also accepts `image` or `data` for CLI tests)
  - `mode` (required `'create'` | `'update'`)
  - `target_schema` (required in `'update'` mode; defaults to `'generated'` in `'create'` mode)
  - `notes` (optional; n8n also accepts `change_notes`)
  - `db_connection_url` (optional `postgresql://` / `postgres://`; never sent to Vision/AI Agent/logs)
  - `project_id` (optional; derived from `target_schema` or `'project_001'`)

### 2B. Clarification Stage (`needs_clarification` → `POST resume_url`)
- **n8n Response:**
```json
{
  "status": "needs_clarification",
  "job_id": "job_m4x9k_12",
  "project_id": "college_db",
  "resume_url": "http://localhost:5678/webhook-waiting/12",
  "questions": [
    {
      "id": "rel_card_0_Student_Course",
      "question": "What is the intended cardinality for relationship \"enrolls\" between Student and Course?",
      "type": "choice",
      "options": ["1:N", "M:N", "1:1"]
    }
  ],
  "logs": []
}
```
- **Frontend Resume POST (`resumeWorkflow`):**
```json
{
  "job_id": "job_m4x9k_12",
  "answers": {
    "rel_card_0_Student_Course": "M:N"
  }
}
```

### 2C. Approval Stage (`needs_approval` → `POST resume_url`)
- **n8n Response (`status: "needs_approval"`):**
```json
{
  "status": "needs_approval",
  "job_id": "job_m4x9k_12",
  "preview_id": "preview_a1b2c3d4e5f6",
  "project_id": "college_db",
  "resume_url": "http://localhost:5678/webhook-waiting/12",
  "mode": "create",
  "target_schema": "college_db",
  "er_summary": {
    "entities": [
      { "name": "Student", "primary_key": "student_id", "attributes": ["student_id", "name", "email"] }
    ],
    "relationships": [
      { "from": "enrolls", "to": "Student", "cardinality": "M:N" }
    ]
  },
  "sql_preview": "-- Deterministic PostgreSQL DDL compiled by Sketch2Schema\nCREATE SCHEMA IF NOT EXISTS \"college_db\"; ...",
  "warnings": [],
  "logs": []
}
```
- **Frontend Resume POST (`resumeWorkflow`):**
```json
{
  "approved": true,
  "job_id": "job_m4x9k_12"
}
```
- Sending `{"approved": false, "job_id": "..."}` aborts cleanly (`SQL_EXECUTION_REJECTED`) without calling `/api/schema/execute-and-verify`.

### 2D. Completed Stage (`completed`)
```json
{
  "status": "completed",
  "job_id": "job_m4x9k_12",
  "project_id": "college_db",
  "preview_id": "preview_a1b2c3d4e5f6",
  "target_schema": "college_db",
  "schema_name": "college_db",
  "sql_final": "...",
  "verification": {
    "valid_inserts": true,
    "duplicate_pk_blocked": true,
    "bad_fk_blocked": true,
    "null_pk_blocked": true,
    "table_creation": true,
    "duplicate_primary_key_blocked": true,
    "invalid_foreign_key_blocked": true,
    "null_primary_key_blocked": true,
    "not_null_enforcement": true,
    "junction_table_constraints": true,
    "relationship_correctness": true,
    "overall_status": "passed",
    "checks": []
  },
  "repair_attempts": [],
  "tables": [
    {
      "name": "Student",
      "columns": ["student_id", "name", "email"],
      "sample_rows": [{ "student_id": 1, "name": "Rahul Sharma", "email": "rahul1@example.com" }],
      "column_details": [
        { "name": "student_id", "type": "INTEGER", "primary_key": true, "foreign_key": false, "nullable": false }
      ],
      "data_types": { "student_id": "INTEGER", "name": "VARCHAR(120)", "email": "VARCHAR(255)" },
      "primary_keys": ["student_id"],
      "foreign_keys": []
    }
  ],
  "relationships": [],
  "er_summary": { "entities": [], "relationships": [] },
  "executed_at": "2026-12-02T17:20:00Z",
  "errors": [],
  "logs": []
}
```

---

## 3. n8n ↔ Backend (`backend/`) Contracts (Confirmed)

### 3A. `POST ${BACKEND_URL}/api/schema/preview`
- **Request (`SchemaPreviewRequest`):**
  `{ project_id, target_schema, er_model: { entities: [{ name, attributes: [{ name, type, primary_key, nullable, unique }] }], relationships: [{ name, entity_a, entity_b, cardinality, junction_table_name?, fk_side?, on_delete?, attributes? }] } }`
- **Response (`SchemaPreviewResponse`):**
  `{ status: "preview_ready", project_id, preview_id, target_schema, sql, tables, relationships, warnings }`
- **Errors:**
  - `422` (`MISSING_PRIMARY_KEY`, `INVALID_IDENTIFIER`, `UNSUPPORTED_DATA_TYPE`, `INVALID_CARDINALITY`, `INVALID_RELATIONSHIP`, `PROTECTED_SCHEMA`, `REQUEST_VALIDATION_ERROR`, `EMPTY_MODEL`, `DUPLICATE_ENTITY`, `DUPLICATE_ATTRIBUTE`, `EMPTY_ENTITY`)
  - `400` (`SQL_COMPILATION_ERROR`)
  - `413` (`PAYLOAD_TOO_LARGE`)

### 3B. `POST ${BACKEND_URL}/api/schema/execute-and-verify`
- **Request (`ExecuteAndVerifyRequest`):**
  `{ project_id, preview_id, approved: true }`
- **Response (`ExecutionResultResponse`):**
  `{ status: "completed", project_id, preview_id, schema_name, target_schema, sql_final, tables, relationships, verification, executed_at }`
- **Errors:**
  - `400` (`EXECUTION_NOT_APPROVED`, `SQL_EXECUTION_ERROR`)
  - `403` (`DATABASE_PERMISSION_ERROR`)
  - `404` (`PREVIEW_NOT_FOUND`, `PREVIEW_EXPIRED`)
  - `409` (`DUPLICATE_SCHEMA_OR_TABLE`)
  - `422` (`PROJECT_MISMATCH`)
  - `500` (`SAMPLE_DATA_INSERTION_ERROR`, `INTERNAL_SERVER_ERROR`)
  - `503` (`DATABASE_CONNECTION_ERROR`)

### 3C. Asynchronous Design & Timeout Behavior
- Both `Wait for Clarification` and `Wait for Approval` suspend execution in n8n's database (`limitWaitTime: true`, `60 minutes`) so the original HTTP request is never kept open indefinitely.
- Both `Wait` nodes use `responseMode: "responseNode"` (n8n ≥ 1.47) so `resumeWorkflow()` receives JSON directly. If running behind a strict reverse-proxy timeout or older n8n, an async polling alternative can target `GET /api/projects/{project_id}/result` on the backend.
