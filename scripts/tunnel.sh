#!/usr/bin/env bash
# Start ngrok tunnel and register the URL with Zap Gateway for the staging number.
# Runs as part of `pnpm dev` alongside backend and mock_whatsapp.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_ENV_FILE="${BACKEND_ENV_FILE:-$SCRIPT_DIR/../packages/backend/.env}"

if [ -f "$BACKEND_ENV_FILE" ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      ''|'#'*) continue ;;
    esac

    if [[ "$line" != *=* ]]; then
      continue
    fi

    key="${line%%=*}"
    value="${line#*=}"

    if [ -z "${!key:-}" ]; then
      export "$key=$value"
    fi
  done < "$BACKEND_ENV_FILE"
fi

BACKEND_PORT="${BACKEND_PORT:-3015}"
ZAP_GATEWAY_URL="${ZAP_GATEWAY_URL:-https://zap-gateway-421768392012.us-central1.run.app}"
ZAP_GATEWAY_API_KEY="${ZAP_GATEWAY_API_KEY:-admin-gateway}"
WHATSAPP_BUSINESS_NUMBER="${WHATSAPP_BUSINESS_NUMBER:-5511939041011}"
ONBOARDING_WHATSAPP_FLOW_ID="${ONBOARDING_WHATSAPP_FLOW_ID:-}"
FINANCIAL_WHATSAPP_FLOW_ID="${FINANCIAL_WHATSAPP_FLOW_ID:-}"
FLOW_ROUTE_KEYS="${FLOW_ROUTE_KEYS:-}"
FLOW_TARGET_PATH="${FLOW_TARGET_PATH:-/health}"

# Check ngrok is installed
if ! command -v ngrok &> /dev/null; then
  echo "❌ ngrok not found. Install it: brew install ngrok"
  exit 1
fi

# Kill any existing ngrok
pkill -f "ngrok http $BACKEND_PORT" 2>/dev/null || true
sleep 1

echo "🔗 Starting ngrok tunnel on port $BACKEND_PORT..."
ngrok http "$BACKEND_PORT" > /dev/null 2>&1 &
NGROK_PID=$!

# Wait for ngrok to be ready
for i in {1..15}; do
  TUNNEL_URL=$(curl -s http://127.0.0.1:4040/api/tunnels 2>/dev/null | \
    python3 -c "import sys,json; tunnels=json.load(sys.stdin)['tunnels']; print(next(t['public_url'] for t in tunnels if t['proto']=='https'))" 2>/dev/null || true)
  if [ -n "$TUNNEL_URL" ]; then
    break
  fi
  sleep 1
done

if [ -z "$TUNNEL_URL" ]; then
  echo "❌ Failed to get ngrok tunnel URL after 15s"
  kill $NGROK_PID 2>/dev/null
  exit 1
fi

WEBHOOK_URL="$TUNNEL_URL/webhook/whatsapp"
if [[ "$FLOW_TARGET_PATH" != /* ]]; then
  FLOW_TARGET_PATH="/$FLOW_TARGET_PATH"
fi
FLOW_TARGET_URL="$TUNNEL_URL$FLOW_TARGET_PATH"
echo "✅ Tunnel: $TUNNEL_URL"
echo "📱 Webhook: $WEBHOOK_URL"
echo "💓 Flow health target: $FLOW_TARGET_URL"

# Register with Zap Gateway
echo "🔄 Updating Zap Gateway route for $WHATSAPP_BUSINESS_NUMBER..."
RESULT=$(curl -s -X PUT "$ZAP_GATEWAY_URL/api/routes/$WHATSAPP_BUSINESS_NUMBER" \
  -H "x-api-key: $ZAP_GATEWAY_API_KEY" \
  -H "Content-Type: application/json" \
  -d "{\"targetUrl\": \"$WEBHOOK_URL\"}")

if echo "$RESULT" | python3 -c "import sys,json; d=json.load(sys.stdin); assert d.get('updated')" 2>/dev/null; then
  echo "✅ Zap Gateway route updated → $WEBHOOK_URL"
else
  echo "⚠️  Gateway response: $RESULT"
fi

declare -a FLOW_ROUTE_KEY_LIST=()

if [ -n "$FLOW_ROUTE_KEYS" ]; then
  IFS=',' read -r -a RAW_KEYS <<< "$FLOW_ROUTE_KEYS"
  for raw in "${RAW_KEYS[@]}"; do
    key="$(echo "$raw" | xargs)"
    if [ -n "$key" ]; then
      FLOW_ROUTE_KEY_LIST+=("$key")
    fi
  done
else
  if [ -n "$ONBOARDING_WHATSAPP_FLOW_ID" ]; then
    FLOW_ROUTE_KEY_LIST+=("carcap-onboarding-$ONBOARDING_WHATSAPP_FLOW_ID")
  fi
  if [ -n "$FINANCIAL_WHATSAPP_FLOW_ID" ] && [ "$FINANCIAL_WHATSAPP_FLOW_ID" != "$ONBOARDING_WHATSAPP_FLOW_ID" ]; then
    FLOW_ROUTE_KEY_LIST+=("carcap-financial-$FINANCIAL_WHATSAPP_FLOW_ID")
  fi
fi

if [ ${#FLOW_ROUTE_KEY_LIST[@]} -eq 0 ]; then
  echo "ℹ️  Skipping flow-route setup (set ONBOARDING_WHATSAPP_FLOW_ID, FINANCIAL_WHATSAPP_FLOW_ID, or FLOW_ROUTE_KEYS)."
else
  for ROUTE_KEY in "${FLOW_ROUTE_KEY_LIST[@]}"; do
    echo "🔄 Updating Zap Gateway flow route '$ROUTE_KEY'..."
    FLOW_RESULT=$(curl -s -X POST "$ZAP_GATEWAY_URL/api/flow-routes" \
      -H "x-api-key: $ZAP_GATEWAY_API_KEY" \
      -H "Content-Type: application/json" \
      -d "{\"routeKey\": \"$ROUTE_KEY\", \"targetUrl\": \"$FLOW_TARGET_URL\", \"label\": \"CarCap flow ($ROUTE_KEY)\"}")

    if echo "$FLOW_RESULT" | python3 -c "import sys,json; d=json.load(sys.stdin); assert d.get('route_key') or d.get('routeKey') or d.get('id')" 2>/dev/null; then
      echo "✅ Flow route '$ROUTE_KEY' updated → $FLOW_TARGET_URL"
      echo "🔗 Set Meta endpoint_uri to: $ZAP_GATEWAY_URL/flows/$ROUTE_KEY"
    else
      echo "⚠️  Flow route response: $FLOW_RESULT"
    fi
  done
fi

echo ""
echo "📲 Send a WhatsApp message to +${WHATSAPP_BUSINESS_NUMBER:0:2} ${WHATSAPP_BUSINESS_NUMBER:2:2} ${WHATSAPP_BUSINESS_NUMBER:4} to test"
echo "🛑 Press Ctrl+C to stop tunnel"
echo ""

# Keep running — forward ngrok logs. Trap to clean up on exit.
trap "kill $NGROK_PID 2>/dev/null; echo ''; echo '🛑 Tunnel stopped'" EXIT INT TERM

wait $NGROK_PID
