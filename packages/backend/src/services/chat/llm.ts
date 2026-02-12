import Anthropic from '@anthropic-ai/sdk';
import { executeTool } from '../tools/executor.js';

const MODEL = 'claude-sonnet-4-20250514';
const MAX_TOOL_ROUNDS = 10;

if (!process.env.ANTHROPIC_API_KEY) {
  throw new Error('ANTHROPIC_API_KEY is not set. Cannot start without it.');
}

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

export async function runAssistant(params: {
  systemPrompt: string;
  messages: Anthropic.MessageParam[];
  tools?: unknown;
  userPhone: string;
  toolUserContext: unknown;
}): Promise<string> {
  const { systemPrompt, messages, tools, userPhone, toolUserContext } = params;
  let currentMessages = [...messages];
  let finalText = '';

  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    const response = await anthropic.messages.create({
      model: MODEL,
      max_tokens: 1024,
      system: systemPrompt,
      messages: currentMessages,
      ...(tools ? ({ tools: tools as any }) : {}),
    });

    const textParts = response.content
      .filter((block): block is Anthropic.TextBlock => block.type === 'text')
      .map((block) => block.text);
    const roundText = textParts.join('\n').trim();
    if (roundText) {
      finalText = roundText;
    }

    if (response.stop_reason !== 'tool_use') {
      break;
    }

    const toolUseBlocks = response.content
      .filter((block): block is Anthropic.ToolUseBlock => block.type === 'tool_use');

    currentMessages.push({ role: 'assistant', content: response.content });

    const toolResults: Anthropic.ToolResultBlockParam[] = [];
    for (const toolUse of toolUseBlocks) {
      console.log(`[Tools] Executing ${toolUse.name} for ${userPhone}`);
      const result = await executeTool(
        toolUse.name,
        toolUse.input as Record<string, unknown>,
        toolUserContext as any
      );
      console.log(`[Tools] ${toolUse.name} -> ${result.success ? 'OK' : result.error}`);
      toolResults.push({
        type: 'tool_result',
        tool_use_id: toolUse.id,
        content: JSON.stringify(result),
        is_error: !result.success,
      });
    }

    currentMessages.push({ role: 'user', content: toolResults });
  }

  return finalText || 'Não consegui processar isso agora. Tente novamente em instantes.';
}
