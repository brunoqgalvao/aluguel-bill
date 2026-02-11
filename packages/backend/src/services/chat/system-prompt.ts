import type { FlowConfig } from './types.js';

export function buildSystemPrompt(
  flow: FlowConfig,
  onboardingState: string,
  toolContext: Record<string, unknown>
): string {
  return [
    flow.systemPrompt,
    `Fluxo atual: ${flow.flowState}`,
    `Estado de onboarding: ${onboardingState}`,
    'Contexto operacional (ferramentas internas):',
    JSON.stringify(toolContext, null, 2),
  ].join('\n\n');
}
