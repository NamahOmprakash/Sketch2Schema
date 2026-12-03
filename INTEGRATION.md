# Sketch2Schema — Full-Stack Integration Guide

This repository integrates all three team layers plus local Ollama AI inference:

- **Frontend (`src/`):** React 19 + TypeScript + Vite 5-step wizard (`Upload` → `Analyze` → `Clarify` → `Approve SQL` → `Results`).
- **Orchestration (`n8n/`):** Streamlined 36-node (+ 6 Sticky Notes) n8n workflow (`n8n/Sketch2Schema.json`) handling upload validation, multimodal vision extraction (`ollama` | `gemini` | `openai`), ER auditing/clarification (`ollama` | `gemini` | `openai`), human-in-the-loop Wait/Resume gates, and bounded self-repair.
- **Local AI (`ollama`):** Ollama runtime (`qwen2.5vl:7b` vision, `qwen3:8b` reasoning) via Docker container (`http://ollama:11434`) or native Apple Silicon Mac Metal GPU (`http://host.docker.internal:11434`).
- **Backend (`backend/`):** FastAPI + SQLAlchemy + PostgreSQL deterministic ER-to-SQL compiler, server-side preview store, transactional executor, sample data seeder, and savepoint verification engine.

---

## 1. Service Responsibilities & Network Topology

```text
React Frontend (localhost:3000)
  ├── GET  http://localhost:8000/api/schemas           ──► FastAPI Backend (localhost:8000 / backend:8000)
  ├── POST http://localhost:5678/webhook/sketch2schema ──► n8n Workflow (localhost:5678)
  └── POST http://localhost:5678/webhook-waiting/<id>  ──► n8n Wait Resume Nodes
                                                              ├── POST ${OLLAMA_BASE_URL}/api/chat
                                                              ├── POST ${BACKEND_URL}/api/schema/preview
                                                              └── POST ${BACKEND_URL}/api/schema/execute-and-verify
                                                                      └──► PostgreSQL 16 (host 5433 / container postgres:5432)
```

---

## 2. Port Mapping & Conflict Avoidance

- **PostgreSQL:** Mapped `5433:5432` in `docker-compose.yml` so Docker PostgreSQL never collides with an existing local PostgreSQL instance on macOS port `5432`. Inside the Docker network, `backend` continues connecting to **`postgres:5432`**.
- **Backend:** Exposed as `${BACKEND_HOST_PORT:-8000}:8000` (default `8000:8000`). If port `8000` is occupied on the host, pass `BACKEND_HOST_PORT=8001` (n8n inside Docker still calls `http://backend:8000`).
- **n8n:** `${N8N_HOST_PORT:-5678}:5678`.
- **Ollama:** Uses internal Docker port `expose: ["11434"]` (`http://ollama:11434`) without publishing `11434` on the host, avoiding conflicts with native macOS Ollama.

---

## 3. Environment Configuration

### A. Root Frontend (`.env` — copy from `.env.example`)
```env
VITE_USE_MOCKS="false"
VITE_N8N_WEBHOOK_URL="http://localhost:5678/webhook/sketch2schema"
VITE_API_BASE_URL="http://localhost:8000"
```

### B. Backend (`backend/.env` — copy from `backend/.env.example`)
```env
# Host-run backend connecting to Docker PostgreSQL (5433:5432):
DATABASE_URL=postgresql+psycopg://postgres:postgres@localhost:5433/sketch2schema
CORS_ORIGINS=http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173
ALLOWED_CONNECTION_HOSTS=localhost,127.0.0.1,postgres
ALLOW_CUSTOM_CONNECTIONS=true
```
*(Inside Docker Compose, `docker-compose.yml` automatically sets `DATABASE_URL=postgresql+psycopg://...@postgres:5432/...`.)*

### C. n8n & Ollama (`n8n/.env.example` / `docker-compose.n8n.yml`)
- `BACKEND_URL=http://backend:8000` (Docker Compose) or `http://localhost:8000` (host n8n)
- `VISION_MODEL_PROVIDER=ollama` (`ollama` | `gemini` | `openai`)
- `AGENT_MODEL_PROVIDER=ollama` (`ollama` | `gemini` | `openai`)
- `OLLAMA_BASE_URL=http://ollama:11434` (Docker Ollama) or `http://host.docker.internal:11434` (native Mac M4 Ollama)
- `OLLAMA_VISION_MODEL=qwen2.5vl:7b`
- `OLLAMA_AGENT_MODEL=qwen3:8b`

---

## 4. Startup Sequence

### Option A: All Backend Services in Docker Compose (`postgres` + `backend` + `n8n` + `ollama`)

1. Start all services from the repository root:
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.n8n.yml up -d --build
   ```
2. Download Ollama models once into the persistent `sketch2schema_ollama_data` volume:
   ```bash
   ./n8n/scripts/setup-ollama-models.sh --docker
   ```
3. Verify `GET http://localhost:8000/health` returns `{"status":"ok","database":"connected"}`.
4. Open n8n at `http://localhost:5678`, import `/files/n8n/Sketch2Schema.json` (or `n8n/Sketch2Schema.json`), and toggle the workflow **Active**.
5. Start the frontend:
   ```bash
   cp .env.example .env   # set VITE_USE_MOCKS="false"
   npm run dev
   ```

### Option B: Recommended Apple Silicon M4 Mac Setup (Native Ollama GPU + Docker Postgres/Backend/n8n)

Running Ollama natively on macOS leverages Apple Silicon Metal GPU acceleration while running only one Ollama server:

1. Start native Ollama bound for container access:
   ```bash
   OLLAMA_HOST=0.0.0.0:11434 OLLAMA_MAX_LOADED_MODELS=1 OLLAMA_KEEP_ALIVE=5m ollama serve
   ```
2. Pull the models once into `~/.ollama`:
   ```bash
   ./n8n/scripts/setup-ollama-models.sh
   ```
3. Start PostgreSQL, FastAPI backend, and n8n (excluding the Docker `ollama` container):
   ```bash
   OLLAMA_BASE_URL=http://host.docker.internal:11434 \
     docker compose -f docker-compose.yml -f docker-compose.n8n.yml up -d --build postgres backend n8n
   ```
4. Import & activate `n8n/Sketch2Schema.json` in `http://localhost:5678`, then start the frontend (`npm run dev`).

See [n8n/docs/ollama-setup.md](n8n/docs/ollama-setup.md) for full Apple Silicon memory guidance and troubleshooting.

---

## 5. Multi-User SaaS Architecture Notes

- **Multi-User Isolation & External Target Execution:** Each authenticated user creates encrypted PostgreSQL connection profiles (`AES-256-GCM` bound to `user_id` AAD). Compiled DDL previews and executions run strictly inside isolated non-pooled transactions against the user's selected external PostgreSQL connection (`sketch2schema_internal` metadata stays isolated in the internal SaaS database).
- **Google Gemini Primary Inference:** Defaults to `gemini-3.8-flash` (`GEMINI_API_KEY`) with local Ollama (`qwen2.5vl:7b` / `qwen3:8b`) optional fallback. Database passwords and URLs are never sent to AI models or returned to the browser.
- **Production Deployment:** See [DEPLOYMENT.md](DEPLOYMENT.md) and `docker-compose.prod.yml` for HTTPS reverse proxy, secret requirements, key rotation, and SSRF protection defaults.
- **Update Mode & n8n Version:** Deterministic schema compiler generates `CREATE SCHEMA` / `CREATE TABLE` DDL; n8n Wait resume responses require **n8n ≥ 1.47**.
