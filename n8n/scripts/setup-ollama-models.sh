#!/usr/bin/env bash
# ==============================================================================
# Sketch2Schema — Safe Ollama Model Initialization & Verification Script
#
# Pulls required local vision and reasoning models once into persistent storage
# (either native macOS ~/.ollama or Docker volume sketch2schema_ollama_data).
# Never deletes models and does not run automatically on container restarts.
#
# Usage:
#   ./n8n/scripts/setup-ollama-models.sh              # Native Mac Ollama (http://127.0.0.1:11434)
#   ./n8n/scripts/setup-ollama-models.sh --docker     # Docker container (sketch2schema_ollama)
#   ./n8n/scripts/setup-ollama-models.sh --verify     # Also run reasoning + vision smoke tests
# ==============================================================================
set -euo pipefail

VISION_MODEL="${OLLAMA_VISION_MODEL:-qwen2.5vl:7b}"
AGENT_MODEL="${OLLAMA_AGENT_MODEL:-qwen3:8b}"
OLLAMA_HOST_URL="${OLLAMA_HOST:-http://127.0.0.1:11434}"
USE_DOCKER=false
RUN_VERIFY=false

for arg in "$@"; do
  case "$arg" in
    --docker) USE_DOCKER=true ;;
    --verify) RUN_VERIFY=true ;;
    -h|--help)
      sed -n '2,14p' "$0"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

run_ollama() {
  if [ "$USE_DOCKER" = true ]; then
    docker exec sketch2schema_ollama ollama "$@"
  else
    OLLAMA_HOST="$OLLAMA_HOST_URL" ollama "$@"
  fi
}

echo "=== 1. Checking Ollama runtime health ==="
if [ "$USE_DOCKER" = true ]; then
  if ! docker ps --format '{{.Names}}' | grep -qx "sketch2schema_ollama"; then
    echo "Container 'sketch2schema_ollama' is not running. Start it first with:" >&2
    echo "  docker compose -f docker-compose.yml -f docker-compose.n8n.yml up -d ollama" >&2
    exit 1
  fi
  docker exec sketch2schema_ollama ollama list >/dev/null
  echo "Docker Ollama (sketch2schema_ollama) is healthy."
else
  if ! curl -fsS --max-time 3 "${OLLAMA_HOST_URL}/api/tags" >/dev/null 2>&1; then
    echo "Native Ollama is not reachable at ${OLLAMA_HOST_URL}." >&2
    echo "Start it with: ollama serve (or open the Ollama macOS app)." >&2
    exit 1
  fi
  echo "Native Ollama at ${OLLAMA_HOST_URL} is healthy."
fi

echo ""
echo "=== 2. Currently installed models ==="
INSTALLED_OUTPUT="$(run_ollama list)"
echo "$INSTALLED_OUTPUT"

pull_if_missing() {
  local model="$1"
  if echo "$INSTALLED_OUTPUT" | awk 'NR>1 {print $1}' | grep -Fxq "$model"; then
    echo "Model '$model' is already installed."
  else
    echo "Pulling missing model '$model'..."
    run_ollama pull "$model"
  fi
}

echo ""
echo "=== 3. Ensuring required models are installed ==="
pull_if_missing "$VISION_MODEL"
pull_if_missing "$AGENT_MODEL"

echo ""
echo "=== 4. Updated installed models ==="
run_ollama list

if [ "$RUN_VERIFY" = true ]; then
  echo ""
  echo "=== 5. Testing reasoning model ($AGENT_MODEL) JSON output ==="
  if [ "$USE_DOCKER" = true ]; then
    docker exec sketch2schema_ollama sh -c "curl -fsS http://127.0.0.1:11434/api/chat -d '{\"model\":\"$AGENT_MODEL\",\"stream\":false,\"think\":false,\"format\":\"json\",\"messages\":[{\"role\":\"user\",\"content\":\"Return JSON {\\\"status\\\":\\\"ok\\\",\\\"model\\\":\\\"$AGENT_MODEL\\\"}\"}]}'" | head -c 500
  else
    curl -fsS "${OLLAMA_HOST_URL}/api/chat" \
      -H "Content-Type: application/json" \
      -d "{\"model\":\"${AGENT_MODEL}\",\"stream\":false,\"think\":false,\"format\":\"json\",\"messages\":[{\"role\":\"user\",\"content\":\"Return JSON {\\\"status\\\":\\\"ok\\\",\\\"model\\\":\\\"${AGENT_MODEL}\\\"}\"}]}" | head -c 500
  fi
  echo ""

  SAMPLE_IMG="$(cd "$(dirname "$0")/../.." && pwd)/src/assets/images/sample_er_college_1795799125894.jpg"
  if [ -f "$SAMPLE_IMG" ]; then
    echo ""
    echo "=== 6. Testing vision model ($VISION_MODEL) with sample ER diagram ==="
    B64_IMG="$(base64 < "$SAMPLE_IMG" | tr -d '\n')"
    PAYLOAD_FILE="$(mktemp)"
    cat > "$PAYLOAD_FILE" <<EOF
{
  "model": "${VISION_MODEL}",
  "stream": false,
  "think": false,
  "format": "json",
  "messages": [
    {
      "role": "user",
      "content": "List the ER entity names visible in this diagram as JSON: {\"entities\": [\"...\"]}",
      "images": ["${B64_IMG}"]
    }
  ]
}
EOF
    if [ "$USE_DOCKER" = true ]; then
      docker exec -i sketch2schema_ollama curl -fsS http://127.0.0.1:11434/api/chat -H "Content-Type: application/json" -d @- < "$PAYLOAD_FILE" | head -c 600
    else
      curl -fsS "${OLLAMA_HOST_URL}/api/chat" -H "Content-Type: application/json" -d @"$PAYLOAD_FILE" | head -c 600
    fi
    rm -f "$PAYLOAD_FILE"
    echo ""
  fi
fi

echo ""
echo "Ollama model setup complete."
