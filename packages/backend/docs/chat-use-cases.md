# Chat Use Cases (Backend)

## Goal
Validate that conversational onboarding and financial operations are healthy, observable, and testable.

## Core Scenarios
1. `onboarding_rejects_pix_as_name`
- User sends PIX-like input as first message.
- Expected: onboarding remains `needs_name`.

2. `onboarding_happy_path`
- Messages: name -> pix -> profession.
- Expected: onboarding transitions to `completed`, flow to `financial_assistant`.

3. `financial_direct_create_client`
- Message: `faz direto, cria um cliente chamado ...`.
- Expected: mutation intent detected + direct requested + client persisted.

4. `financial_intent_signals`
- Message: `cria um cliente chamado ...`.
- Expected: mutation intent detected, direct override not requested.

5. `financial_update_client_phone_short_message`
- Sequence: cria cliente -> lista clientes -> envia `telefone +55...`.
- Expected: telefone do cliente atualizado e persistido.

6. `financial_recurring_indefinite_monthly`
- Sequence: cria cliente -> solicita recebiveis recorrentes mensais indeterminados.
- Expected: assistente cria lote recorrente (>=24 recebiveis) sem inventar totais.

## How To Run
Prerequisite: backend running locally.

Note on environments with WhatsApp Flow onboarding enabled (`ONBOARDING_WHATSAPP_FLOW_ID`):
- The runner auto-switches bootstrap to `flow_reply` via `/api/mock/turn`.
- Scenario phones are auto-prefixed as `mock:` in this mode.

Run full suite:
```bash
pnpm --filter backend chat:use-cases -- --base-url http://127.0.0.1:3015 --phone 5511997000000
```

Run only happy path:
```bash
pnpm --filter backend chat:happy-path -- --base-url http://127.0.0.1:3015 --phone 5511997000000
```

Optional output directory:
```bash
pnpm --filter backend chat:use-cases -- --output-dir ./test-reports/chat-use-cases/latest
```

## Outputs
Each run creates artifacts with PASS/FAIL and transcripts:
- `summary.json`
- `01-onboarding_rejects_pix_as_name.md`
- `02-onboarding_happy_path.md`
- ...

Default directory:
- `packages/backend/test-reports/chat-use-cases/<timestamp>/`

The command also prints:
- path to `summary.json`
- path to the happy path transcript

## Conversation Visibility
The runner reads transcript from:
- `GET /api/debug/users/:phone/state?sessions=1&messages=40`

This allows inspecting real user/assistant turns after each scenario.
