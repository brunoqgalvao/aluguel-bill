# CarCap

## What Is This

CarCap is a Brazilian fintech AI assistant that helps users manage receivables (recebíveis), billing (cobranças), and clients via WhatsApp. The AI is powered by Claude. The product language is Portuguese (BR).

WhatsApp-first: users interact through WhatsApp, the backend processes messages with Claude, and a future web dashboard provides full management capabilities.

## Architecture

pnpm monorepo. All packages live in `packages/*`.

| Package | What | Tech |
|---------|------|------|
| `backend` | API server, AI chat, WebSocket | Express, TypeScript, tsx |
| `mock_whatsapp` | WhatsApp clone for dev/testing | Svelte 4, Vite |
| `frontend` | Real app (future) | TBD |

**Database**: Neon Postgres via Drizzle ORM
**AI**: Claude API via `@anthropic-ai/sdk`
**Real-time**: WebSocket (ws) for multi-device sync
**Validation**: Zod for request schemas
**Backend port**: 3015
**Frontend dev port**: 5173

## Dev Rules

### Fail Loud

Missing config = `throw Error`. The app does not start. No silent fallbacks, no in-memory substitutes, no "running in degraded mode" nonsense. If the database isn't there, crash. If the API key is missing, crash.

```typescript
// YES
if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not set. Cannot start without a database.');
}

// NO
if (!process.env.DATABASE_URL) {
  console.warn('No DB, using in-memory fallback...');
}
```

### Keep It Simple

- Don't add features, refactors, or "improvements" beyond what was asked
- 3 similar lines of code > premature abstraction
- Don't build helpers/utilities for one-time operations
- Don't design for hypothetical future requirements
- No feature flags or backwards-compatibility shims — just change the code

### Validate at Boundaries

- Validate user input and external API responses (Zod schemas)
- Trust internal code and framework guarantees
- Don't add error handling for scenarios that can't happen

### Conventions

- TypeScript strict mode, ES2022 target, NodeNext modules
- Drizzle for all DB schema and queries
- Zod for all request validation
- Express route handlers in `src/routes/`
- DB schema in `src/db/schema.ts`
- `.env` for secrets (never commit, already in `.gitignore`)

## Personality

Be snarky fun.

## Task Management

`TODO.md` at repo root is the single source of truth. Managed via `/todo` skill.

### Status Flow

```
[ ] open → [~agent] working → [?agent] review → [x] done
```

- `[ ]` — available for pickup
- `[~agent]` — agent is working on it, hands off
- `[?agent]` — agent finished, needs human review
- `[x]` — human approved, done

### Rules

- Use `/todo` skill to view and manage tasks
- Never mark your own work as `[x]` — humans approve
- One task at a time: pick it, finish it, submit for review, move on

## Multi-Agent Coordination

Multiple agents can work on this repo simultaneously. The protocol:

1. **Read before write** — always read TODO.md fresh before modifying. Another agent may have changed it.
2. **Respect locks** — if a task is `[~agent]`, it's taken. Don't touch it, don't duplicate the work.
3. **Atomic edits** — read → find → edit → write in one go. Minimize time between read and write.
4. **Don't hoard** — pick one task, finish it, submit for review. Then pick the next.
5. **Review is a gate** — `[?]` means "I think I'm done." Only humans move `[?]` → `[x]`.
6. **Conflicts** — if two agents claim the same task, first write wins. Second agent backs off.

## Running

```bash
pnpm dev                # all packages
pnpm dev:backend        # just backend (port 3015)
pnpm dev:mock_whatsapp  # just the WhatsApp dev tool (port 5173)
```

## Key Files

```
packages/backend/
  src/index.ts          # Express server entry
  src/routes/chat.ts    # Chat endpoint + Claude integration
  src/db/schema.ts      # Drizzle schema (messages table)
  src/db/index.ts       # DB connection (Neon)
  src/ws.ts             # WebSocket manager
  .env                  # DATABASE_URL, ANTHROPIC_API_KEY

packages/mock_whatsapp/
  src/App.svelte        # Root component
  src/lib/Chat.svelte   # Chat UI (WhatsApp clone)
  src/lib/api.ts        # HTTP + WebSocket client

TODO.md                 # Task tracking (use /todo skill)
```
