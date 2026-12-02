# Sketch2Schema — Local Ollama AI Setup Guide (Apple Silicon & Docker)

Sketch2Schema supports fully local AI inference using **Ollama** for both:
- **Vision Extraction (`VISION_MODEL_PROVIDER=ollama`):** Reads uploaded Chen-notation ER diagram photos (`qwen2.5vl:7b`).
- **ER Reasoning & Clarification Agent (`AGENT_MODEL_PROVIDER=ollama`):** Audits entities, primary keys, cardinalities, data types, and repair fixes with strict JSON schema output (`qwen3:8b`).

---

## 1. Choosing Docker Ollama vs. Native Apple Silicon Mac Ollama

| Setup | Recommended For | `OLLAMA_BASE_URL` (from n8n container) | Performance on Apple Silicon M4 |
| --- | --- | --- | --- |
| **Native macOS Ollama (Recommended for M4 Mac)** | Apple Silicon Macs (`16 GB+` RAM) | `http://host.docker.internal:11434` | **Fast (Metal GPU acceleration)** |
| **Docker Compose `ollama` Service (Zero-host-install default)** | Single-command Compose portability (`docker compose up`) | `http://ollama:11434` | Slower on macOS (Docker Linux VM runs CPU-only; Linux with GPU passthrough is fast) |

> **Important:** Run **one** Ollama runtime at a time (either the Docker `ollama` container **or** native macOS Ollama) to avoid wasting RAM.

---

## 2. Installing & Starting Ollama on Apple Silicon Mac

Ollama (`v0.40.16` or latest) can be installed via Homebrew or the official macOS installer from https://ollama.com/:

```bash
# Option A: Homebrew
brew install ollama

# Start native Ollama server (listen on 0.0.0.0 so Docker containers can reach host.docker.internal:11434)
OLLAMA_HOST=0.0.0.0:11434 OLLAMA_MAX_LOADED_MODELS=1 OLLAMA_KEEP_ALIVE=5m ollama serve
```

If using the Ollama macOS menu-bar app instead of `ollama serve`, allow container access by setting:

```bash
launchctl setenv OLLAMA_HOST "0.0.0.0:11434"
launchctl setenv OLLAMA_MAX_LOADED_MODELS "1"
```
and restarting the Ollama app.

---

## 3. Downloading Models (Persistent, One-Time Setup)

Models persist in `~/.ollama` (native) or Docker volume `sketch2schema_ollama_data` (Docker) and are **never** re-downloaded on container restarts.

### Using the Setup Script
```bash
# For native macOS Ollama:
chmod +x n8n/scripts/setup-ollama-models.sh
./n8n/scripts/setup-ollama-models.sh

# For the Dockerized Ollama container (after starting compose):
./n8n/scripts/setup-ollama-models.sh --docker
```

### Manual Commands
```bash
# Check Ollama health
curl -fsS http://127.0.0.1:11434/api/tags

# List installed models
ollama list

# Pull default models
ollama pull qwen2.5vl:7b
ollama pull qwen3:8b
```

---

## 4. Memory Requirements & Model-Size Tradeoffs (16 GB Apple M4)

This Mac has **16 GB unified memory** (`Apple M4`):

| Role | Default Model | Approx. RAM When Loaded | Low-Memory Alternative (16 GB safe with heavy Docker) |
| --- | --- | --- | --- |
| **Vision** | `qwen2.5vl:7b` | ~5.5–6.0 GB | `qwen2.5vl:3b` (~3.2 GB) or `llama3.2-vision:11b` (needs 16 GB+ free) |
| **Reasoning** | `qwen3:8b` | ~5.0–5.5 GB | `qwen3:4b` (~3.0 GB) or `qwen2.5:7b-instruct` (~4.7 GB) |

- Always set **`OLLAMA_MAX_LOADED_MODELS=1`** on 16 GB Macs so Ollama unloads the vision model cleanly before loading the reasoning model (or keeps total active footprint around ~6 GB instead of ~11.5 GB simultaneously).
- If Docker Desktop is running alongside macOS, allocate at least **8 GB** memory to Docker Desktop if using Dockerized Ollama, or run **native macOS Ollama** (`OLLAMA_BASE_URL=http://host.docker.internal:11434`) so macOS Metal GPU shares unified memory directly.

---

## 5. Connecting n8n to Ollama

`n8n/Sketch2Schema.json` reads these environment variables directly—no extra credential entry is required for Ollama:

- **When using Docker `ollama` service:**
  ```env
  OLLAMA_BASE_URL=http://ollama:11434
  ```
- **When using native Apple Silicon Mac Ollama:**
  ```env
  OLLAMA_BASE_URL=http://host.docker.internal:11434
  ```
  Start only `postgres`, `backend`, and `n8n` (no second Ollama container):
  ```bash
  OLLAMA_BASE_URL=http://host.docker.internal:11434 \
    docker compose -f docker-compose.yml -f docker-compose.n8n.yml up -d --build postgres backend n8n
  ```

> Never use `http://localhost:11434` inside the n8n Docker container—`localhost` inside the container points to n8n itself, not Ollama.

---

## 6. Switching Between Ollama, Gemini, and OpenAI

Vision and Agent providers are **independently configurable** via environment variables in `docker-compose.n8n.yml` / `n8n/.env.example`:

```env
# Full local inference (default)
VISION_MODEL_PROVIDER=ollama
AGENT_MODEL_PROVIDER=ollama

# Hybrid example: Ollama local vision + Gemini cloud agent
VISION_MODEL_PROVIDER=ollama
AGENT_MODEL_PROVIDER=gemini

# Cloud OpenAI vision + Ollama local agent
VISION_MODEL_PROVIDER=openai
AGENT_MODEL_PROVIDER=ollama
```

- When switching either provider to `gemini` or `openai`, configure the matching credential in n8n UI (**Google Gemini(PaLM) Api account** or **OpenAI account**).
- If the configured provider fails (e.g., Ollama down or model missing), the workflow returns an explicit structured error (`OLLAMA_UNAVAILABLE`, `MODEL_NOT_INSTALLED`, etc.) and **never** silently falls back to external paid APIs.

---

## 7. Testing Ollama Directly (Health, Text/JSON, and Vision)

```bash
# 1. Health & installed models
curl -fsS http://127.0.0.1:11434/api/tags | jq '.models[].name'

# 2. Reasoning JSON schema test
curl -fsS http://127.0.0.1:11434/api/chat \
  -H "Content-Type: application/json" \
  -d '{
    "model": "qwen3:8b",
    "stream": false,
    "think": false,
    "format": "json",
    "messages": [
      { "role": "user", "content": "Return valid JSON: {\"ok\": true, \"entities\": [\"Student\", \"Course\"]}" }
    ]
  }' | jq -r '.message.content'

# 3. Vision image understanding test (using bundled ER diagram)
./n8n/scripts/setup-ollama-models.sh --verify
```

Inside the `n8n` container, verify Docker network reachability:

```bash
# Docker Ollama:
docker exec sketch2schema_n8n wget -qO- http://ollama:11434/api/tags

# Native Mac Ollama from inside n8n container:
docker exec sketch2schema_n8n wget -qO- http://host.docker.internal:11434/api/tags
```

---

## 8. Troubleshooting

- **`OLLAMA_UNAVAILABLE` (`ECONNREFUSED`):**
  - If using Docker Ollama: verify `sketch2schema_ollama` is healthy (`docker ps`).
  - If using native Mac Ollama: verify `OLLAMA_HOST=0.0.0.0:11434` is set (by default native Ollama binds `127.0.0.1:11434`, which rejects connections from `host.docker.internal`) and `OLLAMA_BASE_URL=http://host.docker.internal:11434`.
- **`MODEL_NOT_INSTALLED` (HTTP 404):**
  - Run `./n8n/scripts/setup-ollama-models.sh` (or `--docker`) to pull `qwen2.5vl:7b` and `qwen3:8b`.
- **`VISION_NOT_SUPPORTED_BY_MODEL`:**
  - Ensure `OLLAMA_VISION_MODEL` is a multimodal vision model (such as `qwen2.5vl:7b` or `qwen2.5vl:3b`), not a text-only model like `qwen3:8b`.
- **`MODEL_RESOURCE_EXHAUSTED` (Out of memory):**
  - Set `OLLAMA_MAX_LOADED_MODELS=1` or switch to `OLLAMA_VISION_MODEL=qwen2.5vl:3b` and `OLLAMA_AGENT_MODEL=qwen3:4b`.
- **`VISION_MODEL_TIMEOUT` / `AGENT_MODEL_TIMEOUT`:**
  - First cold load on CPU inside Docker can exceed 60s. Prefer native Apple Silicon Ollama (`http://host.docker.internal:11434`) for fast Metal GPU inference.
