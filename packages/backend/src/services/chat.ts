import Anthropic from '@anthropic-ai/sdk';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { messages, sessions, users, type Session, type User } from '../db/schema.js';
import { wsManager } from '../ws.js';
import { imageToBase64 } from './media.js';
import type { MessagePart } from './message-batcher.js';
import { FINANCIAL_TOOLS } from './tools/definitions.js';
import { executeTool } from './tools/executor.js';

if (!process.env.ANTHROPIC_API_KEY) {
  throw new Error('ANTHROPIC_API_KEY is not set. Cannot start without it.');
}

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const MODEL = 'claude-sonnet-4-20250514';
const SESSION_TIMEOUT_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_HISTORY_MESSAGES = 30;
const MAX_TOOL_ROUNDS = 5;

type FlowState = 'onboarding' | 'financial_assistant';
type OnboardingState = 'needs_name' | 'needs_pix_key' | 'needs_profession' | 'completed';
type MissingOnboardingField = 'name' | 'pix_key' | 'profession' | 'objective' | 'selfie';
type ContextToolId = 'user_profile' | 'onboarding_progress' | 'session_meta' | 'financial_capabilities';

interface FlowConfig {
  flowState: FlowState;
  systemPrompt: string;
  contextTools: ContextToolId[];
}

interface SessionResolution {
  session: Session;
  isNewSession: boolean;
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
    flowState: string;
    replyFlowState: string;
    flowStateBefore: string;
    onboardingStateBefore: string;
    onboardingState: string;
    onboardingAdvanced: boolean;
  };
}

const FLOW_CONFIGS: Record<FlowState, FlowConfig> = {
  onboarding: {
    flowState: 'onboarding',
    systemPrompt: `Você é o assistente de onboarding do CarCap no WhatsApp.
Seu objetivo é concluir o cadastro pedindo exatamente um dado por vez:
1) nome da pessoa
2) chave PIX para receber cobranças
3) profissão

Regras:
- Sempre priorize o próximo campo faltante.
- Mensagens curtas e diretas.
- Se o dado enviado parecer inválido, explique o formato esperado e peça novamente.
- Quando o onboarding estiver completo, confirme e avise que o assistente financeiro está pronto.`,
    contextTools: ['user_profile', 'onboarding_progress', 'session_meta'],
  },
  financial_assistant: {
    flowState: 'financial_assistant',
    systemPrompt: `Você é o assistente financeiro do CarCap no WhatsApp.
Ajude com recebíveis, cobranças e clientes usando as ferramentas disponíveis.

Regras:
- Quando o usuário mencionar um valor que alguém deve, use create_receivable (criando o cliente automaticamente via client_name se necessário).
- Quando o usuário pedir para cobrar, use create_cobranca.
- Quando o usuário perguntar sobre seus recebíveis ou clientes, use list_receivables ou list_clients.
- Se faltar contexto crítico (valor, data de vencimento), faça perguntas curtas e específicas ANTES de chamar a ferramenta.
- Formate valores monetários como R$ X.XXX,XX.
- Mensagens curtas e diretas, adequadas para WhatsApp.
- Quando relevante, lembre dados do perfil do usuário sem expor dados sensíveis desnecessariamente.`,
    contextTools: ['user_profile', 'session_meta', 'financial_capabilities'],
  },
};

/**
 * Core chat pipeline used by both /api/chat and /webhook/whatsapp.
 * Handles user creation, session management, onboarding state machine,
 * Claude AI call, message persistence, and WebSocket broadcast.
 *
 * Accepts either a simple text string or a batch of MessageParts (text + audio + images).
 */
export async function processChatMessage(phone: string, input: string | MessagePart[]): Promise<ChatResult> {
  const now = new Date();
  const parts = typeof input === 'string' ? [{ type: 'text' as const, text: input }] : input;

  // Build the text representation (for DB storage and onboarding state machine)
  const textContent = buildTextFromParts(parts);

  const user = await getOrCreateUser(phone, now);
  const { session, isNewSession } = await resolveSession(user.id, now);

  await db.insert(messages).values({
    phone,
    sessionId: session.id,
    role: 'user',
    flowState: user.flowState as FlowState,
    content: textContent || '[mídia sem texto]',
  });

  const updatedUser = await advanceOnboardingState(user, textContent, now);
  const justCompletedOnboarding =
    user.onboardingState !== 'completed' && updatedUser.onboardingState === 'completed';
  const activeFlow: FlowState = justCompletedOnboarding
    ? 'onboarding'
    : (updatedUser.flowState as FlowState);
  const flowConfig = FLOW_CONFIGS[activeFlow];

  const history = await db
    .select()
    .from(messages)
    .where(eq(messages.sessionId, session.id))
    .orderBy(desc(messages.createdAt))
    .limit(MAX_HISTORY_MESSAGES);

  // Build history messages (all text-only from DB)
  const claudeMessages: Anthropic.MessageParam[] = history
    .reverse()
    .slice(0, -1) // exclude the message we just inserted — we'll add the rich version
    .map((msg) => ({
      role: msg.role as 'user' | 'assistant',
      content: msg.content,
    }));

  // Add current message with full multimodal content
  const currentContent = buildClaudeContentBlocks(parts);
  claudeMessages.push({ role: 'user', content: currentContent });

  const toolContext = buildToolContext(flowConfig.contextTools, updatedUser, session, isNewSession);
  const systemPrompt = buildSystemPrompt(flowConfig, updatedUser, toolContext);

  // Tool_use loop: Claude may call tools, we execute them, and loop until Claude responds with text
  const tools = activeFlow === 'financial_assistant' ? FINANCIAL_TOOLS : undefined;
  let currentMessages = [...claudeMessages];
  let allTextParts: string[] = [];

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const response = await anthropic.messages.create({
      model: MODEL,
      max_tokens: 1024,
      system: systemPrompt,
      messages: currentMessages,
      ...(tools ? { tools } : {}),
    });

    // Collect text from this response
    const textParts = response.content
      .filter((block): block is Anthropic.TextBlock => block.type === 'text')
      .map((block) => block.text);
    allTextParts.push(...textParts);

    // If no tool_use, we're done
    if (response.stop_reason !== 'tool_use') {
      break;
    }

    // Extract tool_use blocks and execute them
    const toolUseBlocks = response.content
      .filter((block): block is Anthropic.ToolUseBlock => block.type === 'tool_use');

    // Push the full assistant response (text + tool_use blocks) to messages
    currentMessages.push({ role: 'assistant', content: response.content });

    // Execute each tool and collect results
    const toolResults: Anthropic.ToolResultBlockParam[] = [];
    for (const toolUse of toolUseBlocks) {
      console.log(`[Tools] Executing ${toolUse.name} for ${phone}`);
      const result = await executeTool(
        toolUse.name,
        toolUse.input as Record<string, unknown>,
        updatedUser
      );
      console.log(`[Tools] ${toolUse.name} → ${result.success ? 'OK' : result.error}`);
      toolResults.push({
        type: 'tool_result',
        tool_use_id: toolUse.id,
        content: JSON.stringify(result),
        is_error: !result.success,
      });
    }

    // Add tool results as user message for next round
    currentMessages.push({ role: 'user', content: toolResults });
  }

  const assistantMessage = allTextParts.join('\n').trim() || 'Não consegui processar isso agora. Tente novamente em instantes.';

  await db.insert(messages).values({
    phone,
    sessionId: session.id,
    role: 'assistant',
    flowState: activeFlow,
    content: assistantMessage,
  });

  await db
    .update(sessions)
    .set({
      lastMessageAt: now,
    })
    .where(eq(sessions.id, session.id));

  wsManager.broadcast(phone, {
    role: 'assistant',
    content: assistantMessage,
    flowState: updatedUser.flowState,
    replyFlowState: activeFlow,
    onboardingState: updatedUser.onboardingState,
    timestamp: new Date().toISOString(),
  });

  return {
    assistantMessage,
    meta: {
      sessionId: session.id,
      isNewSession,
      flowState: updatedUser.flowState,
      replyFlowState: activeFlow,
      flowStateBefore: user.flowState,
      onboardingStateBefore: user.onboardingState,
      onboardingState: updatedUser.onboardingState,
      onboardingAdvanced: user.onboardingState !== updatedUser.onboardingState,
    },
  };
}

/**
 * Applies structured onboarding fields coming from a WhatsApp Flow submission.
 * This bypasses LLM parsing and updates user profile/state deterministically.
 */
export async function applyOnboardingFlowSubmission(
  phone: string,
  submission: OnboardingFlowSubmission
): Promise<OnboardingFlowApplyResult> {
  const now = new Date();
  const user = await getOrCreateUser(phone, now);

  let nextOnboardingState = user.onboardingState as OnboardingState;
  let nextFlowState = user.flowState as FlowState;

  let name = user.name ?? null;
  let pixKey = user.pixKey ?? null;
  let profession = user.profession ?? null;
  let applied = false;
  let rejectedByOwnership = false;
  let objectiveMissing = false;
  let selfieMissing = false;

  const normalizedName = submission.name ? extractName(submission.name) : null;
  const normalizedPix = submission.pixKey ? extractPixKey(submission.pixKey) : null;
  const normalizedProfession = submission.profession ? normalizeProfessionValue(submission.profession) : null;
  const normalizedConfirmOwnership = normalizeOwnershipChoice(submission.confirmOwnership);
  const normalizedObjective = submission.objective ? sanitizeCapturedValue(submission.objective) : null;
  const hasSelfie =
    Boolean(submission.selfieToken && sanitizeCapturedValue(submission.selfieToken)) ||
    normalizeOwnershipChoice(submission.selfieConfirmed) === 'sim';
  const pixConfirmed = normalizeOwnershipChoice(submission.pixConfirmed);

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

  if (nextOnboardingState === 'needs_profession' && normalizedProfession) {
    profession = normalizedProfession;
    objectiveMissing = !normalizedObjective;
    selfieMissing = !hasSelfie;

    const shouldBlockCompletion = pixConfirmed === 'nao' || objectiveMissing || selfieMissing;

    if (shouldBlockCompletion) {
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
    await db
      .update(users)
      .set({
        name,
        pixKey,
        profession,
        onboardingState: nextOnboardingState,
        flowState: nextFlowState,
        updatedAt: now,
      })
      .where(eq(users.id, user.id));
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
      ...(selfieMissing ? ['selfie' as const] : []),
    ],
    pixKey,
  };
}

/**
 * Extract all text from a batch of message parts.
 * Used for DB storage and onboarding state machine (which only works on text).
 */
function buildTextFromParts(parts: MessagePart[]): string {
  const texts: string[] = [];
  for (const part of parts) {
    if (part.type === 'text') {
      texts.push(part.text);
    } else if (part.type === 'image' && part.caption) {
      texts.push(part.caption);
    } else if (part.type === 'audio') {
      texts.push(part.transcription);
    } else if (part.type === 'image') {
      texts.push('[imagem]');
    }
  }
  return texts.join('\n');
}

/**
 * Build Claude API content blocks from message parts.
 * Text → TextBlock, Image → ImageBlock (vision), Audio → InputAudioBlock (native).
 */
function buildClaudeContentBlocks(parts: MessagePart[]): Anthropic.ContentBlockParam[] {
  const blocks: Anthropic.ContentBlockParam[] = [];

  for (const part of parts) {
    if (part.type === 'text') {
      blocks.push({ type: 'text', text: part.text });
    } else if (part.type === 'image') {
      const source = imageToBase64(part.media);
      blocks.push({
        type: 'image',
        source: {
          type: 'base64',
          media_type: source.media_type as 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp',
          data: source.data,
        },
      });
      if (part.caption) {
        blocks.push({ type: 'text', text: part.caption });
      }
    } else if (part.type === 'audio') {
      // Audio was already transcribed via Whisper before reaching here
      blocks.push({
        type: 'text',
        text: `[Áudio transcrito]: ${part.transcription}`,
      });
    }
  }

  // Fallback if somehow no blocks were created
  if (blocks.length === 0) {
    blocks.push({ type: 'text', text: '[mensagem vazia]' });
  }

  return blocks;
}

// --- Helper functions ---

async function getOrCreateUser(phone: string, now: Date): Promise<User> {
  const existing = await db
    .select()
    .from(users)
    .where(eq(users.phone, phone))
    .limit(1);

  if (existing[0]) {
    return existing[0];
  }

  const [created] = await db
    .insert(users)
    .values({
      phone,
      updatedAt: now,
    })
    .returning();

  return created;
}

async function resolveSession(userId: string, now: Date): Promise<SessionResolution> {
  const active = await db
    .select()
    .from(sessions)
    .where(and(eq(sessions.userId, userId), eq(sessions.status, 'active')))
    .orderBy(desc(sessions.lastMessageAt))
    .limit(1);

  const current = active[0];

  if (!current) {
    const [created] = await db
      .insert(sessions)
      .values({
        userId,
        status: 'active',
        startedAt: now,
        lastMessageAt: now,
      })
      .returning();

    return { session: created, isNewSession: true };
  }

  const lastMessageTimestamp = new Date(current.lastMessageAt).getTime();
  const shouldRotate = now.getTime() - lastMessageTimestamp > SESSION_TIMEOUT_MS;

  if (!shouldRotate) {
    return { session: current, isNewSession: false };
  }

  await db
    .update(sessions)
    .set({
      status: 'closed',
      endedAt: now,
      lastMessageAt: now,
    })
    .where(eq(sessions.id, current.id));

  const [created] = await db
    .insert(sessions)
    .values({
      userId,
      status: 'active',
      startedAt: now,
      lastMessageAt: now,
    })
    .returning();

  return { session: created, isNewSession: true };
}

async function advanceOnboardingState(user: User, incomingMessage: string, now: Date): Promise<User> {
  const state = user.onboardingState as OnboardingState;
  const trimmedMessage = incomingMessage.trim();

  if (state === 'completed') {
    return user;
  }

  if (state === 'needs_name') {
    const name = extractName(trimmedMessage);
    if (!name) {
      return user;
    }

    const [updated] = await db
      .update(users)
      .set({
        name,
        onboardingState: 'needs_pix_key',
        flowState: 'onboarding',
        updatedAt: now,
      })
      .where(eq(users.id, user.id))
      .returning();

    return updated ?? user;
  }

  if (state === 'needs_pix_key') {
    const pixKey = extractPixKey(trimmedMessage);
    if (!pixKey) {
      return user;
    }

    const [updated] = await db
      .update(users)
      .set({
        pixKey,
        onboardingState: 'needs_profession',
        flowState: 'onboarding',
        updatedAt: now,
      })
      .where(eq(users.id, user.id))
      .returning();

    return updated ?? user;
  }

  const profession = extractProfession(trimmedMessage);
  if (!profession) {
    return user;
  }

  const [updated] = await db
    .update(users)
    .set({
      profession,
      onboardingState: 'completed',
      flowState: 'financial_assistant',
      updatedAt: now,
    })
    .where(eq(users.id, user.id))
    .returning();

  return updated ?? user;
}

function buildToolContext(
  contextToolIds: ContextToolId[],
  user: User,
  session: Session,
  isNewSession: boolean
): Record<string, unknown> {
  const output: Record<string, unknown> = {};

  for (const toolId of contextToolIds) {
    if (toolId === 'user_profile') {
      output.user_profile = {
        phone: user.phone,
        name: user.name ?? null,
        profession: user.profession ?? null,
        pixKeySet: Boolean(user.pixKey),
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
      };
    }

    if (toolId === 'financial_capabilities') {
      output.financial_capabilities = {
        note: 'Use as ferramentas disponíveis para gerenciar clientes, recebíveis e cobranças.',
      };
    }
  }

  return output;
}

function buildSystemPrompt(flow: FlowConfig, user: User, toolContext: Record<string, unknown>): string {
  return [
    flow.systemPrompt,
    `Fluxo atual: ${flow.flowState}`,
    `Estado de onboarding: ${user.onboardingState}`,
    'Contexto operacional (ferramentas internas):',
    JSON.stringify(toolContext, null, 2),
  ].join('\n\n');
}

function extractTextContent(content: Anthropic.ContentBlock[]): string {
  return content
    .filter((block): block is Anthropic.TextBlock => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
    .trim();
}

function extractName(message: string): string | null {
  const explicitPatterns = [
    /(?:meu nome(?: completo)?(?: é| e)?|pode me chamar de)\s+(.+)/i,
    /(?:my name is|i am|i'm)\s+(.+)/i,
  ];

  let candidate = message;

  for (const pattern of explicitPatterns) {
    const match = message.match(pattern);
    if (match?.[1]) {
      candidate = match[1];
      break;
    }
  }

  candidate = sanitizeCapturedValue(candidate);
  const normalizedCandidate = candidate.toLowerCase();
  const greetingOnlyValues = new Set(['oi', 'olá', 'ola', 'bom dia', 'boa tarde', 'boa noite', 'hello', 'hey']);
  const nonNameIntentValues = new Set([
    'quero me cadastrar',
    'quero continuar o cadastro',
    'quero saber mais',
    'cadastrar gratis',
    'continuar cadastro',
    'iniciar cadastro',
  ]);

  if (candidate.length < 3 || candidate.length > 80) {
    return null;
  }

  if (greetingOnlyValues.has(normalizedCandidate)) {
    return null;
  }

  if (nonNameIntentValues.has(normalizedCandidate)) {
    return null;
  }

  if (!/[A-Za-zÀ-ÿ]/.test(candidate)) {
    return null;
  }

  return candidate;
}

function extractPixKey(message: string): string | null {
  const trimmed = message.trim();

  const emailMatch = trimmed.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  if (emailMatch) {
    return emailMatch[0].toLowerCase();
  }

  const uuidMatch = trimmed.match(/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i);
  if (uuidMatch) {
    return uuidMatch[0].toLowerCase();
  }

  const digitsOnly = trimmed.replace(/\D/g, '');
  if (digitsOnly.length === 11 || digitsOnly.length === 14) {
    return digitsOnly;
  }

  const phoneMatch = trimmed.match(/\+?\d{10,14}/);
  if (phoneMatch) {
    return phoneMatch[0];
  }

  if (/^[A-Za-z0-9._@+-]{5,120}$/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

function extractProfession(message: string): string | null {
  const explicitPatterns = [
    /(?:sou|trabalho como|minha profiss[aã]o(?: é| e)?)\s+(.+)/i,
    /(?:i work as|my profession is)\s+(.+)/i,
  ];

  let candidate = message;

  for (const pattern of explicitPatterns) {
    const match = message.match(pattern);
    if (match?.[1]) {
      candidate = match[1];
      break;
    }
  }

  candidate = sanitizeCapturedValue(candidate);

  if (candidate.length < 2 || candidate.length > 80) {
    return null;
  }

  if (!/[A-Za-zÀ-ÿ]/.test(candidate)) {
    return null;
  }

  return candidate;
}

function sanitizeCapturedValue(value: string): string {
  return value.replace(/^[\s"'`.,:;!?-]+|[\s"'`.,:;!?-]+$/g, '').replace(/\s+/g, ' ').trim();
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

function getMissingFields(state: OnboardingState): Array<'name' | 'pix_key' | 'profession'> {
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

function normalizeProfessionValue(value: string): string | null {
  const cleaned = sanitizeCapturedValue(value).toLowerCase();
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

  const mapped = mappedValues[cleaned];
  if (mapped) {
    return mapped;
  }

  return extractProfession(value);
}

function normalizeOwnershipChoice(value: string | undefined): 'sim' | 'nao' | null {
  if (!value) {
    return null;
  }

  const normalized = sanitizeCapturedValue(value).toLowerCase();
  if (!normalized) {
    return null;
  }

  if (normalized === 'sim' || normalized === 'yes') {
    return 'sim';
  }

  if (normalized === 'nao' || normalized === 'não' || normalized === 'no') {
    return 'nao';
  }

  return null;
}
