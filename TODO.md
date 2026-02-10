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

- [ ] Research WhatsApp Business API / Cloud API setup
- [ ] Implement webhook endpoint for incoming WhatsApp messages
- [ ] Implement outbound message sending via WhatsApp API
- [ ] Map WhatsApp phone numbers to internal user/conversation model
- [ ] Handle WhatsApp message types (text, media, templates)
- [ ] Design WhatsApp-native onboarding flow (name, PIX key, profession)
- [ ] Persist onboarding state machine per user
- [ ] Persist onboarding profile fields (`name`, `pix_key`, `profession`)
- [ ] Implement onboarding completion handoff to financial assistant flow
- [ ] Implement session abstraction with inactivity rollover (>3 days)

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
