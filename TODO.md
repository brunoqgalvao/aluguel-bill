# CarCap - Project TODO

> Managed by agents via `/todo` skill. Do NOT edit manually unless you enjoy merge conflicts.

## Status Legend

| Status | Meaning |
|--------|---------|
| `[ ]` | Open - available for pickup |
| `[~AGENT]` | Blocked - agent is actively working on it |
| `[?AGENT]` | Review - agent finished, needs human review |
| `[x]` | Done - reviewed and approved |

---

## 1. Core Infrastructure

- [x] Set up Neon Postgres database and configure DATABASE_URL
- [x] Run Drizzle migrations (`db:push` or `db:migrate`)
- [x] Add proper error handling for missing DB connection in chat route
- [x] Configure environment variables management (ANTHROPIC_API_KEY, DATABASE_URL)

## 2. WhatsApp Integration (Real)

- [x] Research WhatsApp Business API / Cloud API setup
- [x] Implement webhook endpoint for incoming WhatsApp messages
- [x] Implement outbound message sending via Zap Gateway `/api/send`
- [x] Map WhatsApp phone numbers to internal user/conversation model
- [?claude] Handle WhatsApp message types: audio (Whisper transcription), images (Claude vision), message batching/debounce
- [ ] Handle WhatsApp templates
- [x] Design WhatsApp-native onboarding flow (name, PIX key, profession)
- [x] Persist onboarding state machine per user
- [x] Persist onboarding profile fields (`name`, `pix_key`, `profession`)
- [x] Implement onboarding completion handoff to financial assistant flow
- [x] Implement session abstraction with inactivity rollover (>3 days)
- [x] Ngrok tunnel with auto-registration in `pnpm dev`
- [x] Implement interactive onboarding UX (buttons/list) with text fallback
- [x] Parse and normalize interactive webhook replies (`button_reply`, `list_reply`)
- [x] Add WhatsApp Flow entrypoint + screen routing for onboarding (draft mode)
- [ ] Enforce WhatsApp 24h customer-service window (template fallback outside window)
- [ ] Add idempotency/deduplication using inbound WhatsApp `messages[].id`
- [ ] Track delivery/read statuses for operational visibility
- [ ] Add throughput controls for pair-rate / burst protection
- [x] Configure multi-page WhatsApp Flow form with PIX confirmation step
- [x] Refine WhatsApp Flow order: nome -> pix -> confirmacao pix -> selfie -> profissao -> objetivo -> concluir
- [x] Add programmatic WhatsApp Flow provisioning CLI (create/upload/publish)
- [ ] Resolve Meta Integrity requirements blocking Flow publish/send
- [ ] Integrate DICT/PSP lookup for PIX key and show titular/banco in confirmation step

## 3. Backend - Chat & AI

- [ ] Refine system prompt for CarCap financial assistant persona
- [ ] Add conversation summarization for long histories (beyond 20 messages)
- [ ] Implement tool use / function calling for actual financial operations
- [ ] Add rate limiting per phone number
- [ ] Add request logging / audit trail
- [ ] Route LLM system prompt by active user flow/state
- [ ] Define flow-scoped context/access tools for the LLM runtime

## 4. Backend - Financial Domain

- [ ] Design receivables (recebiveis) data model
- [ ] Design clients data model
- [ ] Design billing/invoicing (cobrancas) data model
- [ ] Implement CRUD APIs for receivables
- [ ] Implement CRUD APIs for clients
- [ ] Implement CRUD APIs for billing
- [ ] Connect financial tools to Claude via tool_use

## 5. Frontend - Real App

- [ ] Scaffold real frontend app (packages/frontend)
- [ ] Design dashboard layout
- [ ] Implement auth (login/signup)
- [ ] Build receivables management UI
- [ ] Build client management UI
- [ ] Build billing/invoicing UI
- [ ] Integrate chat widget into real app

## 6. Mock WhatsApp (Dev Tool)

- [ ] Add message history persistence (reload doesn't wipe chat)
- [ ] Add ability to switch phone numbers for testing
- [ ] Add simulated incoming webhook trigger button
- [ ] Show connection status indicator (WS connected/disconnected)

## 7. DevOps & Deployment

- [ ] Set up CI/CD pipeline
- [ ] Configure production deployment (Vercel/Railway/Fly)
- [ ] Set up monitoring and error tracking
- [ ] Configure production database backups
