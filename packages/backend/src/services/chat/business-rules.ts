import type { User } from '../../db/schema.js';
import { ONBOARDING_COPY } from '../../content/onboarding-copy.js';
import type { FlowBusinessDecision } from './types.js';

export function evaluateFlowBusinessRules(params: {
  user: User;
  messageText: string;
}): FlowBusinessDecision {
  const { user, messageText } = params;
  const activeFlow = user.flowState;
  const shouldBypassLlm =
    activeFlow === 'onboarding' && Boolean(process.env.ONBOARDING_WHATSAPP_FLOW_ID);

  const mutationIntentDetected =
    activeFlow === 'financial_assistant' && detectFinancialMutationIntent(messageText);
  const directMutationRequested =
    mutationIntentDetected && requestsDirectFinancialMutation(messageText);

  return {
    activeFlow,
    shouldBypassLlm,
    bypassMessage: shouldBypassLlm
      ? ONBOARDING_COPY.llmBypassInstruction
      : undefined,
    mutationIntentDetected,
    directMutationRequested,
    shouldLaunchFinancialFlow: mutationIntentDetected && !directMutationRequested,
  };
}

function detectFinancialMutationIntent(message: string): boolean {
  const normalized = message.trim().toLowerCase();
  if (!normalized) {
    return false;
  }

  const mutationPatterns = [
    /\bcri(ar|a)\b.*\bcliente\b/,
    /\bcadastr(ar|a)\b.*\bcliente\b/,
    /\bnovo\b.*\bcliente\b/,
    /\bcri(ar|a)\b.*\breceb[ií]vel\b/,
    /\bcadastr(ar|a)\b.*\breceb[ií]vel\b/,
    /\bregistr(ar|a)\b.*\breceb[ií]vel\b/,
    /\bme deve\b/,
    /\bdeve\b.*\br\$/,
    /\bcobr(ar|a)\b/,
    /\benviar\b.*\bcobran[çc]a\b/,
    /\bger(ar|a)\b.*\bpix\b/,
    /\batualiz(ar|a)\b.*\breceb[ií]vel\b/,
    /\bmarcar\b.*\bpago\b/,
  ];

  return mutationPatterns.some((pattern) => pattern.test(normalized));
}

function requestsDirectFinancialMutation(message: string): boolean {
  const normalized = message.trim().toLowerCase();
  if (!normalized) {
    return false;
  }

  const directPatterns = [
    /\bfaz direto\b/,
    /\bfazer direto\b/,
    /\bsem flow\b/,
    /\bsem fluxo\b/,
    /\bpor mensagem\b/,
    /\bpode criar por aqui\b/,
    /\bconfirma por mensagem\b/,
    /\bna conversa mesmo\b/,
  ];

  return directPatterns.some((pattern) => pattern.test(normalized));
}
