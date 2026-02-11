import Anthropic from '@anthropic-ai/sdk';
import { wsManager } from '../ws.js';
import type { MessagePart } from './message-batcher.js';
import { evaluateFlowBusinessRules } from './chat/business-rules.js';
import { buildClaudeContentBlocks, buildTextFromParts } from './chat/content.js';
import { buildToolContext } from './chat/context.js';
import { FLOW_CONFIGS } from './chat/flow-config.js';
import { runAssistant } from './chat/llm.js';
import {
  applyOnboardingFlowSubmission,
  ensureOnboardingFlowState,
} from './chat/onboarding-flow.js';
import {
  getOrCreateUser,
  loadSessionHistory,
  resolveSession,
  saveAssistantMessage,
  saveIncomingMessage,
  touchSession,
} from './chat/persistence.js';
import { buildSystemPrompt } from './chat/system-prompt.js';
import type {
  ChatResult,
  FlowState,
  OnboardingFlowApplyResult,
  OnboardingFlowSubmission,
} from './chat/types.js';

const MAX_HISTORY_MESSAGES = 50;

export type { ChatResult, OnboardingFlowSubmission, OnboardingFlowApplyResult };

interface ProcessChatMessageOptions {
  channel?: 'api' | 'whatsapp';
}

export async function processChatMessage(
  phone: string,
  input: string | MessagePart[],
  options: ProcessChatMessageOptions = {}
): Promise<ChatResult> {
  const now = new Date();
  const parts = typeof input === 'string' ? [{ type: 'text' as const, text: input }] : input;
  const textContent = buildTextFromParts(parts);

  const userResolution = await getOrCreateUser(phone, now);
  const persistedUser = userResolution.user;
  const normalizedState = ensureOnboardingFlowState(persistedUser);
  const user = {
    ...persistedUser,
    flowState: normalizedState.flowState,
    onboardingState: normalizedState.onboardingState,
  };

  const { session, isNewSession } = await resolveSession(user.id, now);

  await saveIncomingMessage({
    phone,
    sessionId: session.id,
    flowState: user.flowState as FlowState,
    content: textContent,
  });

  const businessDecision = evaluateFlowBusinessRules({
    user,
    messageText: textContent,
  });

  const flowConfig = FLOW_CONFIGS[businessDecision.activeFlow];
  const suppressBypassMessageInChannel =
    businessDecision.shouldBypassLlm && options.channel === 'whatsapp';

  let assistantMessage: string;
  if (businessDecision.shouldBypassLlm) {
    assistantMessage = suppressBypassMessageInChannel
      ? ''
      : (businessDecision.bypassMessage ?? 'Abra o WhatsApp no celular para continuar.');
  } else {
    const history = await loadSessionHistory(session.id, MAX_HISTORY_MESSAGES);
    const claudeMessages: Anthropic.MessageParam[] = history
      .reverse()
      .slice(0, -1)
      .map((msg) => ({
        role: msg.role as 'user' | 'assistant',
        content: msg.content,
      }));

    const currentContent = buildClaudeContentBlocks(parts);
    claudeMessages.push({ role: 'user', content: currentContent });

    const toolContext = buildToolContext(
      flowConfig.contextTools,
      user,
      session,
      isNewSession,
      userResolution.isNewUser
    );
    const systemPrompt = buildSystemPrompt(flowConfig, user.onboardingState, toolContext);

    assistantMessage = await runAssistant({
      systemPrompt,
      messages: claudeMessages,
      tools: flowConfig.tools,
      userPhone: phone,
      toolUserContext: user,
    });
  }

  if (assistantMessage) {
    await saveAssistantMessage({
      phone,
      sessionId: session.id,
      flowState: businessDecision.activeFlow,
      content: assistantMessage,
    });
  }

  await touchSession(session.id, now);

  if (assistantMessage) {
    wsManager.broadcast(phone, {
      role: 'assistant',
      content: assistantMessage,
      flowState: user.flowState,
      replyFlowState: businessDecision.activeFlow,
      onboardingState: user.onboardingState,
      mutationIntentDetected: businessDecision.mutationIntentDetected,
      directMutationRequested: businessDecision.directMutationRequested,
      shouldLaunchFinancialFlow: businessDecision.shouldLaunchFinancialFlow,
      timestamp: new Date().toISOString(),
    });
  }

  return {
    assistantMessage,
    meta: {
      sessionId: session.id,
      isNewSession,
      isNewUser: userResolution.isNewUser,
      flowState: user.flowState,
      replyFlowState: businessDecision.activeFlow,
      flowStateBefore: persistedUser.flowState,
      onboardingStateBefore: persistedUser.onboardingState,
      onboardingState: user.onboardingState,
      onboardingAdvanced: false,
      mutationIntentDetected: businessDecision.mutationIntentDetected,
      directMutationRequested: businessDecision.directMutationRequested,
      shouldLaunchFinancialFlow: businessDecision.shouldLaunchFinancialFlow,
    },
  };
}

export { applyOnboardingFlowSubmission };
