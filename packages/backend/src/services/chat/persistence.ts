import { and, desc, eq } from 'drizzle-orm';
import { db } from '../../db/index.js';
import { messages, sessions, users, type Message, type Session, type User } from '../../db/schema.js';
import type { FlowState, SessionResolution, UserResolution } from './types.js';

const SESSION_TIMEOUT_MS = 3 * 24 * 60 * 60 * 1000;

export async function getOrCreateUser(phone: string, now: Date): Promise<UserResolution> {
  const existing = await db
    .select()
    .from(users)
    .where(eq(users.phone, phone))
    .limit(1);

  if (existing[0]) {
    return { user: existing[0], isNewUser: false };
  }

  const [created] = await db
    .insert(users)
    .values({
      phone,
      updatedAt: now,
    })
    .returning();

  return { user: created, isNewUser: true };
}

export async function resolveSession(userId: string, now: Date): Promise<SessionResolution> {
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

export async function saveIncomingMessage(params: {
  phone: string;
  sessionId: string;
  flowState: FlowState;
  content: string;
}): Promise<void> {
  await db.insert(messages).values({
    phone: params.phone,
    sessionId: params.sessionId,
    role: 'user',
    flowState: params.flowState,
    content: params.content || '[mídia sem texto]',
  });
}

export async function saveAssistantMessage(params: {
  phone: string;
  sessionId: string;
  flowState: FlowState;
  content: string;
}): Promise<void> {
  await db.insert(messages).values({
    phone: params.phone,
    sessionId: params.sessionId,
    role: 'assistant',
    flowState: params.flowState,
    content: params.content,
  });
}

export async function touchSession(sessionId: string, now: Date): Promise<void> {
  await db
    .update(sessions)
    .set({
      lastMessageAt: now,
    })
    .where(eq(sessions.id, sessionId));
}

export async function loadSessionHistory(sessionId: string, limit: number): Promise<Message[]> {
  return db
    .select()
    .from(messages)
    .where(eq(messages.sessionId, sessionId))
    .orderBy(desc(messages.createdAt))
    .limit(limit);
}

export async function updateUserOnboarding(params: {
  userId: string;
  now: Date;
  name: string | null;
  pixKey: string | null;
  profession: string | null;
  selfieToken: string | null;
  selfieConfirmed: boolean;
  onboardingState: User['onboardingState'];
  flowState: User['flowState'];
}): Promise<void> {
  await db
    .update(users)
    .set({
      name: params.name,
      pixKey: params.pixKey,
      profession: params.profession,
      selfieToken: params.selfieToken,
      selfieConfirmed: params.selfieConfirmed,
      onboardingState: params.onboardingState,
      flowState: params.flowState,
      updatedAt: params.now,
    })
    .where(eq(users.id, params.userId));
}

export async function loadUserByPhone(phone: string): Promise<User | null> {
  const existing = await db
    .select()
    .from(users)
    .where(eq(users.phone, phone))
    .limit(1);

  return existing[0] ?? null;
}

export async function loadSessionById(sessionId: string): Promise<Session | null> {
  const current = await db
    .select()
    .from(sessions)
    .where(eq(sessions.id, sessionId))
    .limit(1);

  return current[0] ?? null;
}
