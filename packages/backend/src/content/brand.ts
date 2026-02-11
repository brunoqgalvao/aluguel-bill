/**
 * Single source of truth for brand identity.
 * Change the name here and it propagates everywhere.
 */
export const BRAND = {
  /** Display name shown to users */
  name: 'Lev',

  /** Lowercase slug for tokens, flow IDs, technical identifiers */
  slug: 'lev',

  /** One-line tagline */
  tagline: 'Financeiro leve.',

  /** Short description for onboarding / about */
  description: 'Seu assistente financeiro no WhatsApp.',
} as const;
