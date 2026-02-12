#!/usr/bin/env bash
# Start everything: backend, mock_whatsapp, backoffice, website, and ngrok tunnel with auto-registration.
# Ctrl+C kills all processes.

set -euo pipefail

trap 'kill 0; wait' EXIT INT TERM

# Start backend + mock_whatsapp + backoffice
pnpm --parallel --filter backend --filter mock_whatsapp --filter backoffice --filter website dev &

# Give backend a moment to bind port 3015
sleep 3

# Start tunnel (ngrok + auto-register with Zap Gateway)
./scripts/tunnel.sh &

wait
