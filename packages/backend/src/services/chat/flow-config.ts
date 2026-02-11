import { FINANCIAL_TOOLS } from '../tools/definitions.js';
import { CHAT_SYSTEM_PROMPTS } from '../../content/chat-prompts.js';
import type { FlowConfig, FlowState } from './types.js';

export const FLOW_CONFIGS: Record<FlowState, FlowConfig> = {
  onboarding: {
    flowState: 'onboarding',
    systemPrompt: CHAT_SYSTEM_PROMPTS.onboarding,
    contextTools: ['user_profile', 'onboarding_progress', 'session_meta'],
  },
  financial_assistant: {
    flowState: 'financial_assistant',
    systemPrompt: CHAT_SYSTEM_PROMPTS.financialAssistant,
    contextTools: ['user_profile', 'session_meta', 'financial_capabilities'],
    tools: FINANCIAL_TOOLS,
  },
};
