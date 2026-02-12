import { BRAND } from './brand.js';

/**
 * Single source of truth for onboarding WhatsApp copy.
 * Keep all onboarding user-facing texts and CTA assets here.
 */

export const ONBOARDING_COPY = {
  llmBypassInstruction:
    'Para iniciar seu cadastro, abra esta conversa no WhatsApp do celular e toque em "Iniciar cadastro".',

  learnMore:
    `No ${BRAND.name} voce organiza recebiveis (cobrancas), clientes e comunicacoes no WhatsApp.`,

  welcomeInstruction:
    `Bem-vindo ao ${BRAND.name}.\nCom a gente voce pode:\n- Organizar recebiveis\n- Cobrar clientes\n- Acompanhar pagamentos\n\nPara iniciar seu cadastro, abra esta conversa no WhatsApp do celular e toque em "Iniciar cadastro".`,

  continueInstruction:
    'Vamos continuar seu cadastro. Abra esta conversa no WhatsApp do celular e toque em "Iniciar cadastro".',

  flowLaunch: {
    ctaText: 'Iniciar cadastro',
    bodyText: 'Inicie seu cadastro no formulario nativo do WhatsApp.',
    footerText: `${BRAND.name} onboarding`,
    headerText: 'Iniciar Cadastro',
  },

  success:
    `Cadastro concluido com sucesso. Seu assistente financeiro ${BRAND.name} ja esta pronto para uso.`,

  failure:
    'Nao consegui concluir seu cadastro. Refaca o cadastro no formulario para continuar.',

  retryFlowLaunch: {
    ctaText: 'Refazer cadastro',
    bodyText: 'Preencha novamente o cadastro para continuar.',
    footerText: `${BRAND.name} onboarding`,
    headerText: 'Refazer Cadastro',
  },
};

export function getOnboardingInstruction(isNewUser: boolean): string {
  return isNewUser
    ? ONBOARDING_COPY.welcomeInstruction
    : ONBOARDING_COPY.continueInstruction;
}

export function buildOnboardingFlowLaunchPayload(phone: string): {
  flowToken: string;
  ctaText: string;
  bodyText: string;
  footerText: string;
  headerText: string;
} {
  return {
    flowToken: `${BRAND.slug}-onboarding-${phone}-${Date.now()}`,
    ...ONBOARDING_COPY.flowLaunch,
  };
}

export function buildOnboardingRetryFlowLaunchPayload(phone: string): {
  flowToken: string;
  ctaText: string;
  bodyText: string;
  footerText: string;
  headerText: string;
} {
  return {
    flowToken: `${BRAND.slug}-redo-${phone}-${Date.now()}`,
    ...ONBOARDING_COPY.retryFlowLaunch,
  };
}
