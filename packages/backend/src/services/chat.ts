import Anthropic from '@anthropic-ai/sdk';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { messages, sessions, users, type Session, type User } from '../db/schema.js';
import { wsManager } from '../ws.js';

if (!process.env.ANTHROPIC_API_KEY) {
  throw new Error('ANTHROPIC_API_KEY is not set. Cannot start without it.');
}

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const MODEL = 'claude-sonnet-4-20250514';
const SESSION_TIMEOUT_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_HISTORY_MESSAGES = 30;

type FlowState = 'onboarding' | 'financial_assistant';
type OnboardingState = 'needs_name' | 'needs_pix_key' | 'needs_profession' | 'completed';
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

export interface ChatResult {
  assistantMessage: string;
  meta: {
    sessionId: string;
    isNewSession: boolean;
    flowState: string;
    replyFlowState: string;
    onboardingState: string;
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
Ajude com recebíveis, cobranças e clientes, com tom profissional e objetivo.

Regras:
- Responda com ações práticas e próximos passos.
- Se faltar contexto crítico, faça perguntas curtas e específicas.
- Quando relevante, lembre dados do perfil do usuário (nome, profissão, PIX) sem expor dados sensíveis desnecessariamente.`,
    contextTools: ['user_profile', 'session_meta', 'financial_capabilities'],
  },
};

/**
 * Core chat pipeline used by both /api/chat and /webhook/whatsapp.
 * Handles user creation, session management, onboarding state machine,
 * Claude AI call, message persistence, and WebSocket broadcast.
 */
export async function processChatMessage(phone: string, message: string): Promise<ChatResult> {
  const now = new Date();

  const user = await getOrCreateUser(phone, now);
  const { session, isNewSession } = await resolveSession(user.id, now);

  await db.insert(messages).values({
    phone,
    sessionId: session.id,
    role: 'user',
    flowState: user.flowState as FlowState,
    content: message,
  });

  const updatedUser = await advanceOnboardingState(user, message, now);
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

  const claudeMessages: Anthropic.MessageParam[] = history
    .reverse()
    .map((msg) => ({
      role: msg.role as 'user' | 'assistant',
      content: msg.content,
    }));

  const toolContext = buildToolContext(flowConfig.contextTools, updatedUser, session, isNewSession);
  const systemPrompt = buildSystemPrompt(flowConfig, updatedUser, toolContext);

  const response = await anthropic.messages.create({
    model: MODEL,
    max_tokens: 1024,
    system: systemPrompt,
    messages: claudeMessages,
  });

  const assistantMessage = extractTextContent(response.content) || 'Não consegui processar isso agora. Tente novamente em instantes.';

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
      onboardingState: updatedUser.onboardingState,
    },
  };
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
        available: [
          'registrar_recebivel',
          'listar_recebiveis',
          'criar_cobranca',
          'listar_clientes',
        ],
        note: 'Ferramentas operacionais ainda em fase de implementação.',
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

  if (candidate.length < 3 || candidate.length > 80) {
    return null;
  }

  if (greetingOnlyValues.has(normalizedCandidate)) {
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
