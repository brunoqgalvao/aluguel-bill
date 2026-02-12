#!/usr/bin/env bash
# Provision WhatsApp templates and flows for an environment.
# Usage: ./scripts/provision-whatsapp.sh [dev|prod]
#
# Prerequisites:
#   - META_GRAPH_ACCESS_TOKEN set in .env or environment
#   - WHATSAPP_BUSINESS_ACCOUNT_ID set in .env or environment

set -euo pipefail

ENV="${1:-dev}"

if [[ "$ENV" != "dev" && "$ENV" != "prod" ]]; then
  echo "Usage: $0 [dev|prod]"
  exit 1
fi

echo "=== WhatsApp Provisioning: $ENV ==="
echo ""

# --- Templates ---
echo "--- Templates (WABA-level, shared across environments) ---"
echo "Running: pnpm --filter backend whatsapp:templates:provision"
pnpm --filter backend whatsapp:templates:provision || {
  echo "Template provisioning failed or script not found. Skipping."
}
echo ""

# --- Flows ---
echo "--- Flows ---"
echo ""
echo "Onboarding flow:"
echo "  Create new:  pnpm --filter backend flow:onboarding:provision"
echo "  Update:      FLOW_ID=<id> pnpm --filter backend flow:onboarding:provision"
echo ""
echo "After provisioning, update:"
echo "  1. packages/backend/whatsapp-provisioning.json"
echo "     -> environments.$ENV.flowIds.ONBOARDING_WHATSAPP_FLOW_ID = <new_id>"
echo "  2. GitHub variable: ONBOARDING_WHATSAPP_FLOW_ID_${ENV^^}"
echo "     -> gh variable set ONBOARDING_WHATSAPP_FLOW_ID_${ENV^^} --body <new_id>"
echo "  3. Cloud Run env var (auto-updated on next deploy)"
echo ""
echo "Financial flow:"
echo "  Provisioning script TBD"
echo ""
echo "=== Done ==="
