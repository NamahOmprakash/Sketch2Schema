# Sketch2Schema Backend

Deterministic ER-to-PostgreSQL compiler, execution engine, sample data generator, and constraint verification API for **Sketch2Schema**.

---

## 1. Overview

The Sketch2Schema backend receives structured Entity-Relationship (ER) models extracted by the team's n8n + vision AI workflow and:

1. **Validates** the ER JSON (entities, primary keys, whitelisted PostgreSQL data types, SQL identifiers, relationships, and cardinalities).
2. **Compiles** the validated ER model deterministically into PostgreSQL DDL (`CREATE SCHEMA`, `CREATE TABLE`, primary keys, foreign keys, `UNIQUE` constraints, `NOT NULL`, and `M:N` junction tables) without asking an LLM to emit raw SQL.
3. **Previews** the compiled SQL via `POST /api/schema/preview` without mutating the database, issuing a server-side `preview_id`.
4. **Executes & Verifies** upon explicit human approval (`approved: true`) via `POST /api/schema/execute-and-verify` inside an atomic PostgreSQL transaction:
   - Creates the schema and tables
   - Generates and inserts domain-aware sample records (parent tables before child/junction tables)
   - Runs positive and negative verification checks inside isolated `SAVEPOINT`s (duplicate PK blocked, invalid FK blocked, NULL PK blocked, `NOT NULL` enforcement, `M:N` junction composite key uniqueness, and catalog FK verification)
   - Introspects the live PostgreSQL catalog and returns tables, columns, relationships, sample rows, and verification scorecard.

---

## 2. Technology Stack

- **Python 3.11+**
- **FastAPI** + **Uvicorn**
- **PostgreSQL 16+**
- **SQLAlchemy 2.x** + **psycopg 3** (`psycopg[binary]`)
- **Pydantic v2** + **pydantic-settings**
- **python-dotenv**
- **Docker** & **Docker Compose**
- **Pytest** + **HTTPX**

---

## 3. Folder Structure

```text
backend/
├── app/
│   ├── main.py                     # FastAPI entrypoint, CORS, request size limits, /health
│   ├── api/
│   │   ├── schemas.py              # /api/schemas, /api/schema/preview, /api/schema/execute-and-verify
│   │   ├── projects.py             # /api/projects/{project_id}/result
│   │   └── connections.py          # /api/connections/test
│   ├── models/
│   │   ├── er_model.py             # Input Pydantic models
│   │   └── database_models.py      # Compiled plan & response Pydantic models
│   ├── services/
│   │   ├── er_validator.py         # Structural, identifier, type, and cardinality validation
│   │   ├── schema_compiler.py      # Deterministic ER-to-PostgreSQL DDL compiler
│   │   ├── connection_manager.py   # SQLAlchemy engine, transactions, health, schema listing
│   │   ├── sql_executor.py         # Transactional DDL + parameterized sample insert + catalog introspection
│   │   ├── sample_generator.py     # Topology-aware, domain-aware sample row generator
│   │   ├── database_verifier.py    # Savepoint-isolated positive & negative DB verification suite
│   │   └── preview_store.py        # Server-side preview & result persistence (PostgreSQL + memory cache)
│   ├── core/
│   │   ├── config.py               # Environment settings and DSN masking
│   │   └── security.py             # Identifier validation, reserved keyword quoting, type whitelist, URL guard
│   └── utils/
│       └── error_handler.py        # Structured error classes & FastAPI exception handlers
├── tests/
│   ├── conftest.py
│   ├── test_validation.py
│   ├── test_schema_compiler.py
│   ├── test_execution.py
│   └── test_verification.py
├── .env.example
├── requirements.txt
├── Dockerfile
└── README.md
```

---

## 4. Prerequisites

- **Option A (Recommended):** Docker & Docker Compose
- **Option B (Local):** Python 3.11+ and PostgreSQL 15+ running locally

---

## 5. Environment Setup

Copy `backend/.env.example` to `backend/.env` and update credentials for local development:

```bash
cp backend/.env.example backend/.env
```

Key environment variables:

| Variable | Description | Example |
|---|---|---|
| `DATABASE_URL` | SQLAlchemy + psycopg3 DSN | `postgresql+psycopg://postgres:postgres@localhost:5432/sketch2schema` |
| `CORS_ORIGINS` | Allowed frontend origins (comma-separated) | `http://localhost:3000,http://127.0.0.1:3000` |
| `MAX_REQUEST_SIZE_BYTES` | Maximum request payload size | `1048576` |
| `PREVIEW_TTL_SECONDS` | Server-side preview lifetime in seconds | `3600` |
| `ALLOWED_CONNECTION_HOSTS` | Hosts permitted by `/api/connections/test` | `localhost,127.0.0.1,postgres` |
| `ALLOW_CUSTOM_CONNECTIONS` | Enable/disable custom URL checks on `/api/connections/test` | `true` |

> Never commit `.env` files or real credentials.

---

## 6. Running with Docker Compose (Recommended)

From the repository root (`/Users/harshitchand/Desktop/Sketch2Schema`):

```bash
docker compose up --build
```

This starts:
- **PostgreSQL 16** on `localhost:5432` (database `sketch2schema`)
- **FastAPI Backend** on `http://localhost:8000` (using service hostname `postgres` inside the Compose network)

Interactive Swagger documentation is available at:
- `http://localhost:8000/docs`
- `http://localhost:8000/redoc`

---

## 7. Running Locally (Without Docker)

1. Ensure PostgreSQL is running and create the database:
   ```bash
   createdb sketch2schema
   ```
2. Create and activate a virtual environment:
   ```bash
   cd backend
   python3 -m venv .venv
   source .venv/bin/activate
   pip install -r requirements.txt
   ```
3. Configure `.env`:
   ```bash
   cp .env.example .env
   ```
4. Start Uvicorn:
   ```bash
   uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
   ```

---

## 8. API Endpoint Reference

### A. Health Check — `GET /health`

Response (`200 OK`):
```json
{
  "status": "ok",
  "service": "Sketch2Schema Backend",
  "database": "connected"
}
```

### B. List Available Schemas — `GET /api/schemas`

Returns user-accessible PostgreSQL schemas as an array of strings to match the existing frontend contract (`SchemasResponse` in `src/types/workflow.ts`). System schemas (`pg_catalog`, `information_schema`, `pg_toast*`, `sketch2schema_internal`) are excluded.

Response (`200 OK`):
```json
{
  "schemas": ["generated", "public"]
}
```

### C. Preview SQL — `POST /api/schema/preview`

Validates the ER model, compiles deterministic PostgreSQL DDL, and stores the plan server-side without executing DDL.

Request:
```json
{
  "project_id": "project_001",
  "target_schema": "generated",
  "er_model": {
    "entities": [
      {
        "name": "Student",
        "attributes": [
          { "name": "student_id", "type": "INTEGER", "primary_key": true },
          { "name": "name", "type": "VARCHAR(100)", "primary_key": false },
          { "name": "email", "type": "VARCHAR(150)", "primary_key": false }
        ]
      },
      {
        "name": "Course",
        "attributes": [
          { "name": "course_id", "type": "INTEGER", "primary_key": true },
          { "name": "course_name", "type": "VARCHAR(100)", "primary_key": false }
        ]
      }
    ],
    "relationships": [
      {
        "name": "enrolls",
        "entity_a": "Student",
        "entity_b": "Course",
        "cardinality": "M:N"
      }
    ]
  }
}
```

Response (`200 OK`):
```json
{
  "status": "preview_ready",
  "project_id": "project_001",
  "preview_id": "preview_a1b2c3d4e5f6",
  "target_schema": "generated",
  "sql": "-- Deterministic PostgreSQL DDL compiled by Sketch2Schema\nCREATE SCHEMA IF NOT EXISTS \"generated\";\n...",
  "tables": [
    {
      "name": "Student",
      "columns": [
        { "name": "student_id", "type": "INTEGER", "primary_key": true, "foreign_key": false, "nullable": false },
        { "name": "name", "type": "VARCHAR(100)", "primary_key": false, "foreign_key": false, "nullable": true },
        { "name": "email", "type": "VARCHAR(150)", "primary_key": false, "foreign_key": false, "nullable": true }
      ]
    }
  ],
  "relationships": [
    {
      "name": "enrolls",
      "from_table": "enrolls",
      "from_column": "student_id",
      "to_table": "Student",
      "to_column": "student_id",
      "cardinality": "M:N"
    }
  ],
  "warnings": []
}
```

### D. Execute and Verify — `POST /api/schema/execute-and-verify`

Requires `approved: true` and a valid `preview_id` belonging to `project_id`. Executes the server-stored plan (never client-supplied SQL), inserts sample data, runs verification probes, and returns introspected PostgreSQL results.

Request:
```json
{
  "project_id": "project_001",
  "preview_id": "preview_a1b2c3d4e5f6",
  "approved": true
}
```

Response (`200 OK`):
```json
{
  "status": "completed",
  "project_id": "project_001",
  "preview_id": "preview_a1b2c3d4e5f6",
  "schema_name": "generated",
  "target_schema": "generated",
  "sql_final": "...",
  "tables": [
    {
      "name": "Student",
      "columns": [
        { "name": "student_id", "type": "INTEGER", "primary_key": true, "foreign_key": false, "nullable": false }
      ],
      "sample_rows": [
        { "student_id": 1, "name": "Rahul Sharma", "email": "rahul1@example.com" }
      ]
    }
  ],
  "relationships": [...],
  "verification": {
    "table_creation": true,
    "valid_inserts": true,
    "duplicate_primary_key_blocked": true,
    "invalid_foreign_key_blocked": true,
    "null_primary_key_blocked": true,
    "not_null_enforcement": true,
    "junction_table_constraints": true,
    "relationship_correctness": true,
    "overall_status": "passed",
    "checks": [...]
  }
}
```

### E. Test Database Connection — `POST /api/connections/test`

Request (empty body or optional `connection_url`):
```json
{
  "connection_url": "postgresql://postgres:password@localhost:5432/sketch2schema"
}
```

Response (`200 OK`):
```json
{
  "status": "connected",
  "message": "Successfully connected to PostgreSQL database.",
  "database_version": "PostgreSQL 16.4"
}
```

### F. Get Project Result — `GET /api/projects/{project_id}/result`

Returns the latest `ExecutionResultResponse` for `project_id`, or `404` (`PROJECT_NOT_FOUND`).

---

## 9. Error Response Format

All validation, compilation, approval, and database errors return a consistent JSON structure without leaking internal credentials or stack traces:

```json
{
  "status": "error",
  "error_code": "INVALID_RELATIONSHIP",
  "message": "Relationship references an entity that does not exist: 'Department'.",
  "details": {
    "entity": "Department",
    "relationship_index": 0
  }
}
```

---

## 10. Running Tests

From `backend/`:

```bash
# Run unit tests (validation and SQL compilation — no DB required)
pytest tests/test_validation.py tests/test_schema_compiler.py -v

# Run full suite including PostgreSQL execution & verification integration tests
TEST_DATABASE_URL="postgresql+psycopg://postgres:postgres@localhost:5432/sketch2schema" pytest -v
```

If `TEST_DATABASE_URL` (or `DATABASE_URL`) points to an unreachable PostgreSQL server, integration tests automatically report as skipped with a clear reason, while unit tests run everywhere.

---

## 11. Integration with n8n & Frontend

### n8n Workflow Connection Steps

1. **Webhook Node**: Receives multipart upload from the frontend (`file`, `mode`, `target_schema`, `notes`).
2. **Vision AI Node**: Extracts entities, attributes, primary keys, and relationships into the `er_model` JSON format.
3. **HTTP Request Node (Preview)**:
   - Method: `POST`
   - URL: `http://backend:8000/api/schema/preview` (or `http://localhost:8000/api/schema/preview` when n8n is outside Docker)
   - Body: `{ "project_id": ..., "target_schema": ..., "er_model": ... }`
4. **Wait / Human Approval Gate**: Returns `sql` preview and `preview_id` to the frontend (`Step4Approval`).
5. **HTTP Request Node (Execute & Verify)**:
   - Method: `POST`
   - URL: `http://backend:8000/api/schema/execute-and-verify`
   - Body: `{ "project_id": ..., "preview_id": ..., "approved": true }`
6. **Respond to Webhook**: Forwards the structured tables, sample rows, relationships, and verification scorecard to the frontend (`Step5Results`), or polls `GET /api/projects/{project_id}/result`.

### Frontend Integration

- In `.env` at the repository root, set `VITE_USE_MOCKS="false"`, `VITE_API_BASE_URL="http://localhost:8000"`, and `VITE_N8N_WEBHOOK_URL` to your n8n webhook URL.
- The frontend directly calls `GET /api/schemas` (`VITE_API_BASE_URL/api/schemas`) when switching to Update Existing Database mode.

---

## 12. Security Considerations & Design Assumptions

- **Zero Arbitrary SQL**: Clients never submit raw SQL for execution. `/api/schema/execute-and-verify` executes only the server-stored `CompiledSchemaPlan` created by deterministic Python compilation.
- **Identifier & Type Whitelisting**: Every schema, table, and column name must match `^[a-zA-Z_][a-zA-Z0-9_]{0,62}$` and is safely double-quoted (`quote_identifier`), protecting against SQL injection and PostgreSQL reserved keyword collisions (`order`, `user`, `group`, etc.). Attribute types are checked against an explicit PostgreSQL whitelist.
- **Parameterized Data Inserts**: Sample data and verification probe values are always bound as SQL parameters.
- **Protected Schemas**: System schemas (`pg_catalog`, `information_schema`, `pg_toast*`, `sketch2schema_internal`) are blocked from user targeting.
- **1:1 Default Placement Assumption**: When a `1:1` relationship does not specify `fk_side`, the compiler places the foreign key + `UNIQUE` constraint on `entity_b` referencing `entity_a` and records a warning in the preview response.
- **Known Limitations**:
  - `POST /api/schema/preview` compiles fresh `CREATE SCHEMA` / `CREATE TABLE` DDL; automated `ALTER TABLE` schema diffing for existing tables is not enabled without a dedicated migration diff engine.
  - Multi-column composite primary keys on parent tables are rejected for automatic FK inference in `1:N` / `M:N` relationships (single-column PKs are required on referenced parents).
