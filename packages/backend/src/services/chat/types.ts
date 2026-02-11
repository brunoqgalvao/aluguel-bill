import type { Session, User } from '../../db/schema.js';

export type FlowState = 'onboarding' | 'financial_assistant';
export type OnboardingState = 'needs_name' | 'needs_pix_key' | 'needs_profession' | 'completed';
export type MissingOnboardingField = 'name' | 'pix_key' | 'profession' | 'objective' | 'selfie';
export type ContextToolId = 'user_profile' | 'onboarding_progress' | 'session_meta' | 'financial_capabilities';

export interface FlowConfig {
  flowState: FlowState;
  systemPrompt: string;
  contextTools: ContextToolId[];
  tools?: unknown;
}

export interface SessionResolution {
  session: Session;
  isNewSession: boolean;
}

export interface UserResolution {
  user: User;
  isNewUser: boolean;
}

export interface OnboardingFlowSubmission {
  name?: string;
  pixKey?: string;
  profession?: string;
  objective?: string;
  selfieToken?: string;
  selfieConfirmed?: string;
  pixConfirmed?: string;
  confirmOwnership?: string;
  flowToken?: string;
}

export interface OnboardingFlowApplyResult {
  applied: boolean;
  completed: boolean;
  onboardingState: string;
  flowState: string;
  rejectedByOwnership: boolean;
  missingFields: MissingOnboardingField[];
  pixKey?: string | null;
}

export interface ChatResult {
  assistantMessage: string;
  meta: {
    sessionId: string;
    isNewSession: boolean;
    isNewUser: boolean;
    flowState: string;
    replyFlowState: string;
    flowStateBefore: string;
    onboardingStateBefore: string;
    onboardingState: string;
    onboardingAdvanced: boolean;
    mutationIntentDetected: boolean;
    directMutationRequested: boolean;
    shouldLaunchFinancialFlow: boolean;
  };
}

export interface FlowBusinessDecision {
  activeFlow: FlowState;
  shouldBypassLlm: boolean;
  bypassMessage?: string;
  mutationIntentDetected: boolean;
  directMutationRequested: boolean;
  shouldLaunchFinancialFlow: boolean;
}
