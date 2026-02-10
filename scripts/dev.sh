#!/usr/bin/env bash
# Start everything: backend, mock_whatsapp, and ngrok tunnel with auto-registration.
# Ctrl+C kills all three.

set -euo pipefail

trap 'kill 0; wait' EXIT INT TERM

# Start backend + mock_whatsapp
pnpm --parallel --recursive dev &

# Give backend a moment to bind port 3015
sleep 3

# Start tunnel (ngrok + auto-register with Zap Gateway)
./scripts/tunnel.sh &

wait
