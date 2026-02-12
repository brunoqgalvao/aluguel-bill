import type { Session, User } from '../../db/schema.js';
import type { ContextToolId, OnboardingState } from './types.js';

export function buildToolContext(
  contextToolIds: ContextToolId[],
  user: User,
  session: Session,
  isNewSession: boolean,
  isNewUser: boolean
): Record<string, unknown> {
  const output: Record<string, unknown> = {};

  for (const toolId of contextToolIds) {
    if (toolId === 'user_profile') {
      output.user_profile = {
        phone: user.phone,
        name: user.name ?? null,
        profession: user.profession ?? null,
        pixKeySet: Boolean(user.pixKey),
        selfieTokenSet: Boolean(user.selfieToken),
        selfieConfirmed: user.selfieConfirmed,
      };
    }

    if (toolId === 'onboarding_progress') {
      output.onboarding_progress = {
        state: user.onboardingState,
        missingField: getMissingFieldLabel(user.onboardingState as OnboardingState),
        completed: user.onboardingState === 'completed',
      };
    }

    if (toolId === 'session_meta') {
      output.session_meta = {
        sessionId: session.id,
        startedAt: session.startedAt,
        lastMessageAt: session.lastMessageAt,
        isNewSession,
        isNewUser,
      };
    }

    if (toolId === 'financial_capabilities') {
      output.financial_capabilities = {
        note: 'Operações podem ser feitas por conversa; Flow é opcional para UX em formulários longos.',
        write_ops_default: 'direct_or_flow_optional',
        direct_write_requires_user_opt_in: false,
        financial_flow_configured: Boolean(process.env.FINANCIAL_WHATSAPP_FLOW_ID),
        nfse_module_enabled: process.env.NFSE_MODULE_ENABLED === 'true',
        nfse_certificate_flow_configured: Boolean(process.env.NFSE_CERT_WHATSAPP_FLOW_ID),
        nfse_issue_flow_configured: Boolean(process.env.NFSE_ISSUE_WHATSAPP_FLOW_ID),
      };
    }
  }

  return output;
}

function getMissingFieldLabel(state: OnboardingState): string | null {
  if (state === 'needs_name') {
    return 'name';
  }

  if (state === 'needs_pix_key') {
    return 'pix_key';
  }

  if (state === 'needs_profession') {
    return 'profession';
  }

  return null;
}
