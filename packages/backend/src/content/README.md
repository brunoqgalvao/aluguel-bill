# Content Assets

Single source of truth for text content used by chat and WhatsApp flows.

## Files

- `chat-prompts.ts`
  - System prompts for each chat state (`onboarding`, `financialAssistant`).
  - Used by `services/chat/flow-config.ts`.

- `onboarding-copy.ts`
  - Onboarding WhatsApp copy (welcome, learn-more, failure/success, flow CTA labels).
  - Helper builders for dynamic flow payloads (`flowToken` per phone).
  - Used by `routes/whatsapp.ts` and `services/chat/business-rules.ts`.

## Editing guidance

1. Update text in these files only.
2. Keep business logic out of asset files.
3. Re-run `pnpm --filter backend exec tsc --noEmit` after edits.
