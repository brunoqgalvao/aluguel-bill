---
name: mock-whatsapp-harness
description: Drive end-to-end WhatsApp-like conversations programmatically in this repo. Use when an LLM/agent needs to send turns, read assistant/interactive events, or export transcripts through the mock conversation API.
---

# Mock WhatsApp Harness Skill

Use this skill to run deterministic, scriptable conversations through the same backend WhatsApp pipeline used by the mock app.

## When To Use

- You want an LLM/agent to chat with Lev programmatically.
- You need to test onboarding/financial flows without real WhatsApp.
- You need machine-readable event polling or transcript export.

## API Surface

Base URL (local): `http://localhost:3015`

1. `POST /api/mock/turn`
2. `GET /api/mock/events`
3. `GET /api/mock/transcript`

All mock phones **must** use the prefix `mock:` (example: `mock:5511991625959`).

## 1) Send A Turn

### Text

```bash
curl -sS -X POST http://localhost:3015/api/mock/turn \
  -H 'Content-Type: application/json' \
  -d '{
    "phone":"mock:5511991625959",
    "kind":"text",
    "text":"Oi, quero me cadastrar"
  }'
```

### Interactive button reply

```bash
curl -sS -X POST http://localhost:3015/api/mock/turn \
  -H 'Content-Type: application/json' \
  -d '{
    "phone":"mock:5511991625959",
    "kind":"button_reply",
    "id":"onboarding:start_signup",
    "title":"Cadastrar gratis"
  }'
```

### Interactive list reply

```bash
curl -sS -X POST http://localhost:3015/api/mock/turn \
  -H 'Content-Type: application/json' \
  -d '{
    "phone":"mock:5511991625959",
    "kind":"list_reply",
    "id":"profession:mei",
    "title":"MEI"
  }'
```

### Flow reply

```bash
curl -sS -X POST http://localhost:3015/api/mock/turn \
  -H 'Content-Type: application/json' \
  -d '{
    "phone":"mock:5511991625959",
    "kind":"flow_reply",
    "responseJson":{
      "name":"Bruno Galvao",
      "pix_key":"bruno@example.com",
      "pix_confirmed":true,
      "selfie_token":"selfie_ok_001",
      "profession":"MEI",
      "objective":"organizar cobrancas"
    }
  }'
```

## 2) Poll Events (Cursor-Based)

```bash
curl -sS "http://localhost:3015/api/mock/events?phone=mock:5511991625959&after=0&limit=100"
```

Response includes:

- `events[]`: ordered events
- `nextCursor`: pass this into the next poll

Polling loop pattern:

1. Keep `cursor` (start with `0`)
2. Send `turn`
3. Poll events with `after=cursor`
4. Process events, set `cursor=nextCursor`
5. Decide next turn and repeat

## 3) Export Transcript

### LLM-friendly prompt text

```bash
curl -sS "http://localhost:3015/api/mock/transcript?phone=mock:5511991625959&format=llm_prompt"
```

### JSONL

```bash
curl -sS "http://localhost:3015/api/mock/transcript?phone=mock:5511991625959&format=jsonl"
```

## Event Semantics

- `source=mock_turn`: user turn injected by API
- `source=ws_broadcast`: outbound events produced by backend pipeline
- Common outbound payloads:
  - assistant text: `{ "role":"assistant", "content":"..." }`
  - typing: `{ "type":"typing", "active":true|false }`
  - interactive flow/buttons/list payloads

Ignore reaction-only events if you only care about dialog state.

## Practical Agent Strategy

1. Use one stable phone per scenario (session memory is per phone).
2. Send one turn at a time.
3. Poll until you receive meaningful outbound content (assistant or interactive payload).
4. For interactive payloads, respond with `button_reply`, `list_reply`, or `flow_reply`.
5. Periodically pull `transcript` to summarize context back into your own state.
