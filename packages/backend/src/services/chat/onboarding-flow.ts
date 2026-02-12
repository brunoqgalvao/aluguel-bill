import type { User } from '../../db/schema.js';
import {
  getOrCreateUser,
  updateUserOnboarding,
} from './persistence.js';
import type {
  FlowState,
  MissingOnboardingField,
  OnboardingFlowApplyResult,
  OnboardingFlowSubmission,
  OnboardingState,
} from './types.js';

export async function applyOnboardingFlowSubmission(
  phone: string,
  submission: OnboardingFlowSubmission
): Promise<OnboardingFlowApplyResult> {
  const now = new Date();
  const { user } = await getOrCreateUser(phone, now);

  let nextOnboardingState = user.onboardingState as OnboardingState;
  let nextFlowState = user.flowState as FlowState;

  let name = user.name ?? null;
  let pixKey = user.pixKey ?? null;
  let profession = user.profession ?? null;
  let selfieToken = user.selfieToken ?? null;
  let selfieConfirmed = user.selfieConfirmed ?? false;
  let applied = false;
  let rejectedByOwnership = false;
  let objectiveMissing = false;

  const normalizedName = normalizeField(submission.name);
  const normalizedPix = normalizeField(submission.pixKey);
  const normalizedProfession = normalizeProfessionValue(submission.profession);
  const normalizedSelfieToken = normalizeField(submission.selfieToken);
  const normalizedSelfieConfirmed = normalizeOwnershipChoice(submission.selfieConfirmed);
  const normalizedConfirmOwnership = normalizeOwnershipChoice(submission.confirmOwnership);
  const normalizedObjective = normalizeField(submission.objective);
  if (normalizedConfirmOwnership === 'nao') {
    rejectedByOwnership = true;
    return {
      applied: false,
      completed: false,
      onboardingState: user.onboardingState,
      flowState: user.flowState,
      rejectedByOwnership,
      missingFields: getMissingFields(user.onboardingState as OnboardingState),
      pixKey: user.pixKey,
    };
  }

  if (normalizedSelfieToken && normalizedSelfieToken !== selfieToken) {
    selfieToken = normalizedSelfieToken;
    applied = true;
  }

  if (normalizedSelfieConfirmed === 'sim' && selfieConfirmed !== true) {
    selfieConfirmed = true;
    applied = true;
  }

  if (normalizedSelfieConfirmed === 'nao' && selfieConfirmed !== false) {
    selfieConfirmed = false;
    applied = true;
  }

  if (normalizedConfirmOwnership === 'sim' && selfieConfirmed !== true) {
    selfieConfirmed = true;
    applied = true;
  }

  if (nextOnboardingState === 'needs_name' && normalizedName) {
    name = normalizedName;
    nextOnboardingState = 'needs_pix_key';
    nextFlowState = 'onboarding';
    applied = true;
  }

  if (nextOnboardingState === 'needs_pix_key' && normalizedPix) {
    pixKey = normalizedPix;
    nextOnboardingState = 'needs_profession';
    nextFlowState = 'onboarding';
    applied = true;
  }

  const professionForCompletion = normalizedProfession ?? profession;
  if (nextOnboardingState === 'needs_profession' && professionForCompletion) {
    profession = professionForCompletion;
    objectiveMissing = !normalizedObjective;

    if (objectiveMissing) {
      nextOnboardingState = 'needs_profession';
      nextFlowState = 'onboarding';
      applied = true;
    } else {
      nextOnboardingState = 'completed';
      nextFlowState = 'financial_assistant';
      applied = true;
    }
  }

  if (applied) {
    await updateUserOnboarding({
      userId: user.id,
      now,
      name,
      pixKey,
      profession,
      selfieToken,
      selfieConfirmed,
      onboardingState: nextOnboardingState,
      flowState: nextFlowState,
    });
  }

  return {
    applied,
    completed: nextOnboardingState === 'completed',
    onboardingState: nextOnboardingState,
    flowState: nextFlowState,
    rejectedByOwnership,
    missingFields: [
      ...getMissingFields(nextOnboardingState),
      ...(objectiveMissing ? ['objective' as const] : []),
    ],
    pixKey,
  };
}

function getMissingFields(state: OnboardingState): MissingOnboardingField[] {
  if (state === 'needs_name') {
    return ['name', 'pix_key', 'profession'];
  }

  if (state === 'needs_pix_key') {
    return ['pix_key', 'profession'];
  }

  if (state === 'needs_profession') {
    return ['profession'];
  }

  return [];
}

function normalizeField(value: string | undefined): string | null {
  if (!value) {
    return null;
  }

  const normalized = value
    .replace(/[\s"'`.,:;!?-]+$/g, '')
    .replace(/^[\s"'`.,:;!?-]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return normalized || null;
}

function normalizeProfessionValue(value: string | undefined): string | null {
  const cleaned = normalizeField(value)?.toLowerCase();
  if (!cleaned) {
    return null;
  }

  const mappedValues: Record<string, string> = {
    autonomo: 'Autonomo',
    clt: 'CLT',
    mei: 'MEI',
    profissional_liberal: 'Profissional liberal',
    'profissional liberal': 'Profissional liberal',
    empreendedor: 'Empreendedor',
    outro: 'Outro',
  };

  return mappedValues[cleaned] ?? normalizeField(value);
}

function normalizeOwnershipChoice(value: string | undefined): 'sim' | 'nao' | null {
  if (!value) {
    return null;
  }

  const normalized = normalizeField(value)?.toLowerCase();
  if (!normalized) {
    return null;
  }

  if (normalized === 'sim' || normalized === 'yes' || normalized === 'true') {
    return 'sim';
  }

  if (normalized === 'nao' || normalized === 'não' || normalized === 'no' || normalized === 'false') {
    return 'nao';
  }

  return null;
}

export function hasOnboardingFlowPayload(submission: OnboardingFlowSubmission): boolean {
  return Boolean(
    submission.name ||
    submission.pixKey ||
    submission.profession ||
    submission.objective ||
    submission.selfieToken ||
    submission.selfieConfirmed ||
    submission.confirmOwnership
  );
}

export function ensureOnboardingFlowState(user: User): {
  flowState: FlowState;
  onboardingState: OnboardingState;
} {
  if (user.onboardingState === 'completed') {
    return {
      flowState: 'financial_assistant',
      onboardingState: 'completed',
    };
  }

  return {
    flowState: 'onboarding',
    onboardingState: user.onboardingState as OnboardingState,
  };
}
