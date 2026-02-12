import { Request, Response } from 'express';
import { and, asc, count, desc, eq, ilike, inArray, or, sql, type SQLWrapper } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.js';
import {
  clients,
  cobrancas,
  contracts,
  payables,
  contractStatusEnum,
  flowStateEnum,
  messages,
  notifications,
  onboardingStateEnum,
  receivables,
  sessions,
  users,
} from '../db/schema.js';

const onboardingStateValues = onboardingStateEnum.enumValues;
const flowStateValues = flowStateEnum.enumValues;
const MOCK_WHATSAPP_PHONE_PREFIX = process.env.MOCK_WHATSAPP_PHONE_PREFIX || 'mock:';
const mockPhonePattern = `${MOCK_WHATSAPP_PHONE_PREFIX}%`;
const queryBooleanSchema = z
  .union([z.boolean(), z.literal('true'), z.literal('false')])
  .optional()
  .transform((value) => value === true || value === 'true')
  .default(false);

const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).optional().default(200),
  search: z.string().trim().optional(),
  userId: z.string().uuid().optional(),
  sessionId: z.string().uuid().optional(),
  status: z.string().optional(),
  role: z.enum(['user', 'assistant']).optional(),
  excludeMock: queryBooleanSchema,
});

const overviewQuerySchema = z.object({
  excludeMock: queryBooleanSchema,
});

const updateUserSchema = z.object({
  phone: z.string().min(1).optional(),
  name: z.string().min(1).nullable().optional(),
  pixKey: z.string().min(1).nullable().optional(),
  profession: z.string().min(1).nullable().optional(),
  selfieToken: z.string().min(1).nullable().optional(),
  selfieConfirmed: z.boolean().optional(),
  onboardingState: z.enum(onboardingStateValues).optional(),
  flowState: z.enum(flowStateValues).optional(),
});

const updateSessionSchema = z.object({
  status: z.enum(['active', 'closed']).optional(),
  endedAt: z.string().datetime().nullable().optional(),
  lastMessageAt: z.string().datetime().optional(),
});

const updateMessageSchema = z.object({
  role: z.enum(['user', 'assistant']).optional(),
  flowState: z.enum(flowStateValues).optional(),
  content: z.string().min(1).optional(),
});

const updateClientSchema = z.object({
  name: z.string().min(1).optional(),
  phone: z.string().min(1).nullable().optional(),
  email: z.string().email().nullable().optional(),
  cpfCnpj: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  cobrancaOptOut: z.boolean().optional(),
});

const createClientSchema = z.object({
  userId: z.string().uuid(),
  name: z.string().min(1),
  phone: z.string().min(1).nullable().optional(),
  email: z.string().email().nullable().optional(),
  cpfCnpj: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  cobrancaOptOut: z.boolean().optional(),
});

const updateReceivableSchema = z.object({
  description: z.string().min(1).optional(),
  amount: z.number().positive().optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  status: z.enum(['pending', 'overdue', 'paid', 'cancelled']).optional(),
  notificationPreference: z.enum(['manual_only', 'whatsapp_reminder', 'whatsapp_pix']).optional(),
  notes: z.string().nullable().optional(),
  paidAt: z.string().datetime().nullable().optional(),
});

const createReceivableSchema = z.object({
  userId: z.string().uuid(),
  clientId: z.string().uuid(),
  description: z.string().min(1),
  amount: z.number().positive(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  status: z.enum(['pending', 'overdue', 'paid', 'cancelled']).optional(),
  notificationPreference: z.enum(['manual_only', 'whatsapp_reminder', 'whatsapp_pix']).optional(),
  notes: z.string().nullable().optional(),
  paidAt: z.string().datetime().nullable().optional(),
});

const updateCobrancaSchema = z.object({
  type: z.enum(['reminder', 'pix_link']).optional(),
  status: z.enum(['queued', 'pending', 'sent', 'failed', 'skipped']).optional(),
  channel: z.enum(['whatsapp_template', 'whatsapp_text', 'none']).optional(),
  sentAt: z.string().datetime().nullable().optional(),
  recipient: z.string().nullable().optional(),
  error: z.string().nullable().optional(),
  pixPayload: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
});

const createContractSchema = z.object({
  userId: z.string().uuid(),
  clientId: z.string().uuid().nullable().optional(),
  title: z.string().min(1),
  description: z.string().nullable().optional(),
  amount: z.number().positive(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  status: z.enum(contractStatusEnum.enumValues).optional(),
  notes: z.string().nullable().optional(),
});

const updateContractSchema = z.object({
  clientId: z.string().uuid().nullable().optional(),
  title: z.string().min(1).optional(),
  description: z.string().nullable().optional(),
  amount: z.number().positive().optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  status: z.enum(contractStatusEnum.enumValues).optional(),
  notes: z.string().nullable().optional(),
});

const userDashboardQuerySchema = z.object({
  sessionsLimit: z.coerce.number().int().min(1).max(100).optional().default(20),
  messagesLimit: z.coerce.number().int().min(1).max(300).optional().default(120),
  excludeMock: queryBooleanSchema,
});

function excludeMockCondition(column: SQLWrapper, excludeMock: boolean) {
  return excludeMock ? sql`${column} not like ${mockPhonePattern}` : undefined;
}

function isContractsTableMissingError(error: unknown): boolean {
  const record = error as { code?: string; message?: string } | null;
  return Boolean(record?.code === '42P01' && String(record?.message ?? '').toLowerCase().includes('contracts'));
}

function contractsTableUnavailableResponse(res: Response) {
  return res.status(503).json({
    success: false,
    error: 'Contracts table is not available in the current database. Run migrations before using admin contract endpoints.',
  });
}

function normalizeCommunicationStatusInput(status: string | undefined): 'queued' | 'sent' | 'failed' | 'skipped' | null {
  if (!status) {
    return null;
  }
  if (status === 'queued') return 'queued';
  if (status === 'pending') return 'queued';
  if (status === 'sent') return 'sent';
  if (status === 'failed') return 'failed';
  if (status === 'skipped') return 'skipped';
  return null;
}

function parseNotificationPayload(payload: string | null): Record<string, unknown> {
  if (!payload) {
    return {};
  }
  try {
    const parsed = JSON.parse(payload) as Record<string, unknown>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function mapNotificationEventToCobranca(row: {
  id: string;
  userId: string;
  receivableId: string;
  kind: 'reminder' | 'pix_charge';
  status: 'queued' | 'sent' | 'failed' | 'skipped';
  channel: 'whatsapp_template' | 'whatsapp_text' | 'none';
  sentAt: Date | null;
  recipient: string | null;
  payload: string | null;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
  receivableDescription: string | null;
  receivableAmount: string | null;
  clientName: string | null;
  userPhone: string | null;
}) {
  const payload = parseNotificationPayload(row.payload);
  return {
    id: row.id,
    userId: row.userId,
    receivableId: row.receivableId,
    type: row.kind === 'pix_charge' ? 'pix_link' : 'reminder',
    status: row.status,
    channel: row.channel,
    sentAt: row.sentAt,
    paidAt: null,
    recipient: row.recipient,
    pixPayload: typeof payload.pixPayload === 'string' ? payload.pixPayload : null,
    notes: typeof payload.notes === 'string' ? payload.notes : null,
    error: row.error,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    receivableDescription: row.receivableDescription,
    receivableAmount: row.receivableAmount,
    clientName: row.clientName,
    userPhone: row.userPhone,
    notificationId: row.id,
  };
}

export async function handleAdminOverview(req: Request, res: Response) {
  try {
    const { excludeMock } = overviewQuerySchema.parse(req.query);

    const contractsCountPromise = db
      .select({ count: count() })
      .from(contracts)
      .leftJoin(users, eq(contracts.userId, users.id))
      .where(excludeMockCondition(users.phone, excludeMock))
      .catch((error) => {
        if (isContractsTableMissingError(error)) {
          return [{ count: 0 }];
        }
        throw error;
      });

    const [
      usersCount,
      sessionsCount,
      messagesCount,
      clientsCount,
      receivablesCount,
      payablesCount,
      notificationEventsCount,
      contractsCount,
      receivablesTotal,
      receivablesOpen,
    ] = await Promise.all([
      db
        .select({ count: count() })
        .from(users)
        .where(excludeMockCondition(users.phone, excludeMock)),
      db
        .select({ count: count() })
        .from(sessions)
        .leftJoin(users, eq(sessions.userId, users.id))
        .where(excludeMockCondition(users.phone, excludeMock)),
      db
        .select({ count: count() })
        .from(messages)
        .where(excludeMockCondition(messages.phone, excludeMock)),
      db
        .select({ count: count() })
        .from(clients)
        .leftJoin(users, eq(clients.userId, users.id))
        .where(excludeMockCondition(users.phone, excludeMock)),
      db
        .select({ count: count() })
        .from(receivables)
        .leftJoin(users, eq(receivables.userId, users.id))
        .where(excludeMockCondition(users.phone, excludeMock)),
      db
        .select({ count: count() })
        .from(payables)
        .leftJoin(users, eq(payables.userId, users.id))
        .where(excludeMockCondition(users.phone, excludeMock)),
      db
        .select({ count: count() })
        .from(notifications)
        .leftJoin(users, eq(notifications.userId, users.id))
        .where(excludeMockCondition(users.phone, excludeMock)),
      contractsCountPromise,
      db
        .select({
          amount: sql<string>`coalesce(sum(${receivables.amount}), 0)`,
        })
        .from(receivables)
        .leftJoin(users, eq(receivables.userId, users.id))
        .where(excludeMockCondition(users.phone, excludeMock)),
      db
        .select({
          amount: sql<string>`coalesce(sum(case when ${receivables.status} in ('pending', 'overdue') then ${receivables.amount} else 0 end), 0)`,
        })
        .from(receivables)
        .leftJoin(users, eq(receivables.userId, users.id))
        .where(excludeMockCondition(users.phone, excludeMock)),
    ]);

    res.json({
      success: true,
      data: {
        users: usersCount[0]?.count ?? 0,
        sessions: sessionsCount[0]?.count ?? 0,
        messages: messagesCount[0]?.count ?? 0,
        clients: clientsCount[0]?.count ?? 0,
        receivables: receivablesCount[0]?.count ?? 0,
        payables: payablesCount[0]?.count ?? 0,
        cobrancas: notificationEventsCount[0]?.count ?? 0,
        contracts: contractsCount[0]?.count ?? 0,
        receivablesAmountTotal: receivablesTotal[0]?.amount ?? '0',
        receivablesAmountOpen: receivablesOpen[0]?.amount ?? '0',
      },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Admin overview error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminListUsers(req: Request, res: Response) {
  try {
    const { limit, search, excludeMock } = listQuerySchema.parse(req.query);
    const data = await db
      .select()
      .from(users)
      .where(
        and(
          excludeMockCondition(users.phone, excludeMock),
          search
            ? or(ilike(users.phone, `%${search}%`), ilike(users.name, `%${search}%`))
            : undefined
        )
      )
      .orderBy(desc(users.updatedAt))
      .limit(limit);

    res.json({ success: true, data });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Admin list users error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminUpdateUser(req: Request, res: Response) {
  try {
    const userId = z.string().uuid().parse(req.params.id);
    const body = updateUserSchema.parse(req.body);

    const existing = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!existing[0]) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    const updates: Record<string, unknown> = {
      updatedAt: new Date(),
    };
    if (body.phone !== undefined) updates.phone = body.phone;
    if (body.name !== undefined) updates.name = body.name;
    if (body.pixKey !== undefined) updates.pixKey = body.pixKey;
    if (body.profession !== undefined) updates.profession = body.profession;
    if (body.selfieToken !== undefined) updates.selfieToken = body.selfieToken;
    if (body.selfieConfirmed !== undefined) updates.selfieConfirmed = body.selfieConfirmed;
    if (body.onboardingState !== undefined) updates.onboardingState = body.onboardingState;
    if (body.flowState !== undefined) updates.flowState = body.flowState;

    const [updated] = await db.update(users).set(updates).where(eq(users.id, userId)).returning();
    res.json({ success: true, data: updated });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Admin update user error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminDeleteUser(req: Request, res: Response) {
  try {
    const userId = z.string().uuid().parse(req.params.id);

    const userRows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    const user = userRows[0];
    if (!user) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    const sessionRows = await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, userId));
    const sessionIds = sessionRows.map((row) => row.id);

    const receivableRows = await db
      .select({ id: receivables.id })
      .from(receivables)
      .where(eq(receivables.userId, userId));
    const receivableIds = receivableRows.map((row) => row.id);

    let deletedMessages = 0;
    let deletedNotifications = 0;
    let deletedSessions = 0;
    let deletedCobrancas = 0;
    let deletedReceivables = 0;
    let deletedPayables = 0;
    let deletedClients = 0;
    let deletedContracts = 0;

    if (sessionIds.length > 0) {
      const removedMessages = await db
        .delete(messages)
        .where(inArray(messages.sessionId, sessionIds))
        .returning({ id: messages.id });
      deletedMessages += removedMessages.length;
    }

    const orphanMessages = await db
      .delete(messages)
      .where(eq(messages.phone, user.phone))
      .returning({ id: messages.id });
    deletedMessages += orphanMessages.length;

    const removedNotifications = await db
      .delete(notifications)
      .where(eq(notifications.userId, userId))
      .returning({ id: notifications.id });
    deletedNotifications += removedNotifications.length;

    if (receivableIds.length > 0) {
      const removedCobrancas = await db
        .delete(cobrancas)
        .where(inArray(cobrancas.receivableId, receivableIds))
        .returning({ id: cobrancas.id });
      deletedCobrancas += removedCobrancas.length;
    }

    const userCobrancas = await db
      .delete(cobrancas)
      .where(eq(cobrancas.userId, userId))
      .returning({ id: cobrancas.id });
    deletedCobrancas += userCobrancas.length;

    const removedReceivables = await db
      .delete(receivables)
      .where(eq(receivables.userId, userId))
      .returning({ id: receivables.id });
    deletedReceivables += removedReceivables.length;

    const removedPayables = await db
      .delete(payables)
      .where(eq(payables.userId, userId))
      .returning({ id: payables.id });
    deletedPayables += removedPayables.length;

    try {
      const removedContracts = await db
        .delete(contracts)
        .where(eq(contracts.userId, userId))
        .returning({ id: contracts.id });
      deletedContracts += removedContracts.length;
    } catch (error) {
      if (!isContractsTableMissingError(error)) {
        throw error;
      }
    }

    const removedClients = await db
      .delete(clients)
      .where(eq(clients.userId, userId))
      .returning({ id: clients.id });
    deletedClients += removedClients.length;

    const removedSessions = await db
      .delete(sessions)
      .where(eq(sessions.userId, userId))
      .returning({ id: sessions.id });
    deletedSessions += removedSessions.length;

    await db.delete(users).where(eq(users.id, userId));

    res.json({
      success: true,
      data: {
        deletedMessages,
        deletedNotifications,
        deletedSessions,
        deletedCobrancas,
        deletedReceivables,
        deletedPayables,
        deletedClients,
        deletedContracts,
      },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Admin delete user error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminListSessions(req: Request, res: Response) {
  try {
    const { limit, userId, status, search, excludeMock } = listQuerySchema.parse(req.query);

    const data = await db
      .select({
        id: sessions.id,
        userId: sessions.userId,
        status: sessions.status,
        startedAt: sessions.startedAt,
        lastMessageAt: sessions.lastMessageAt,
        endedAt: sessions.endedAt,
        userPhone: users.phone,
        userName: users.name,
      })
      .from(sessions)
      .leftJoin(users, eq(sessions.userId, users.id))
      .where(
        and(
          userId ? eq(sessions.userId, userId) : undefined,
          status === 'active' || status === 'closed'
            ? eq(sessions.status, status)
            : undefined,
          excludeMockCondition(users.phone, excludeMock),
          search
            ? or(ilike(users.phone, `%${search}%`), ilike(users.name, `%${search}%`))
            : undefined
        )
      )
      .orderBy(desc(sessions.lastMessageAt))
      .limit(limit);

    res.json({ success: true, data });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Admin list sessions error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminUpdateSession(req: Request, res: Response) {
  try {
    const sessionId = z.string().uuid().parse(req.params.id);
    const body = updateSessionSchema.parse(req.body);

    const existing = await db.select().from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    if (!existing[0]) {
      return res.status(404).json({ success: false, error: 'Session not found' });
    }

    const updates: Record<string, unknown> = {};
    if (body.status !== undefined) updates.status = body.status;
    if (body.endedAt !== undefined) updates.endedAt = body.endedAt ? new Date(body.endedAt) : null;
    if (body.lastMessageAt !== undefined) updates.lastMessageAt = new Date(body.lastMessageAt);
    if (body.status === 'closed' && body.endedAt === undefined) {
      updates.endedAt = new Date();
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ success: false, error: 'No session fields to update' });
    }

    const [updated] = await db
      .update(sessions)
      .set(updates)
      .where(eq(sessions.id, sessionId))
      .returning();
    res.json({ success: true, data: updated });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Admin update session error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminDeleteSession(req: Request, res: Response) {
  try {
    const sessionId = z.string().uuid().parse(req.params.id);

    const existing = await db.select().from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    if (!existing[0]) {
      return res.status(404).json({ success: false, error: 'Session not found' });
    }

    const removedMessages = await db
      .delete(messages)
      .where(eq(messages.sessionId, sessionId))
      .returning({ id: messages.id });
    await db.delete(sessions).where(eq(sessions.id, sessionId));

    res.json({ success: true, data: { deletedMessages: removedMessages.length } });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Admin delete session error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminListMessages(req: Request, res: Response) {
  try {
    const { limit, sessionId, role, search, excludeMock } = listQuerySchema.parse(req.query);

    const data = await db
      .select({
        id: messages.id,
        sessionId: messages.sessionId,
        phone: messages.phone,
        role: messages.role,
        flowState: messages.flowState,
        content: messages.content,
        createdAt: messages.createdAt,
        userId: sessions.userId,
        userName: users.name,
      })
      .from(messages)
      .leftJoin(sessions, eq(messages.sessionId, sessions.id))
      .leftJoin(users, eq(sessions.userId, users.id))
      .where(
        and(
          sessionId ? eq(messages.sessionId, sessionId) : undefined,
          role ? eq(messages.role, role) : undefined,
          excludeMockCondition(messages.phone, excludeMock),
          search
            ? or(ilike(messages.phone, `%${search}%`), ilike(messages.content, `%${search}%`))
            : undefined
        )
      )
      .orderBy(asc(messages.createdAt))
      .limit(limit);

    res.json({ success: true, data });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Admin list messages error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminUpdateMessage(req: Request, res: Response) {
  try {
    const messageId = z.string().uuid().parse(req.params.id);
    const body = updateMessageSchema.parse(req.body);

    const existing = await db.select().from(messages).where(eq(messages.id, messageId)).limit(1);
    if (!existing[0]) {
      return res.status(404).json({ success: false, error: 'Message not found' });
    }

    const updates: Record<string, unknown> = {};
    if (body.role !== undefined) updates.role = body.role;
    if (body.flowState !== undefined) updates.flowState = body.flowState;
    if (body.content !== undefined) updates.content = body.content;
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ success: false, error: 'No message fields to update' });
    }

    const [updated] = await db
      .update(messages)
      .set(updates)
      .where(eq(messages.id, messageId))
      .returning();
    res.json({ success: true, data: updated });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Admin update message error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminDeleteMessage(req: Request, res: Response) {
  try {
    const messageId = z.string().uuid().parse(req.params.id);
    const existing = await db.select().from(messages).where(eq(messages.id, messageId)).limit(1);
    if (!existing[0]) {
      return res.status(404).json({ success: false, error: 'Message not found' });
    }

    await db.delete(messages).where(eq(messages.id, messageId));
    res.json({ success: true });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Admin delete message error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminCreateClient(req: Request, res: Response) {
  try {
    const body = createClientSchema.parse(req.body);
    const user = await db.select().from(users).where(eq(users.id, body.userId)).limit(1);
    if (!user[0]) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    const [created] = await db
      .insert(clients)
      .values({
        userId: body.userId,
        name: body.name,
        phone: body.phone ?? null,
        email: body.email ?? null,
        cpfCnpj: body.cpfCnpj ?? null,
        notes: body.notes ?? null,
        cobrancaOptOut: body.cobrancaOptOut ?? false,
      })
      .returning();

    res.json({ success: true, data: created });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Admin create client error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminListClients(req: Request, res: Response) {
  try {
    const { limit, userId, search, excludeMock } = listQuerySchema.parse(req.query);

    const data = await db
      .select({
        id: clients.id,
        userId: clients.userId,
        name: clients.name,
        phone: clients.phone,
        email: clients.email,
        cpfCnpj: clients.cpfCnpj,
        notes: clients.notes,
        cobrancaOptOut: clients.cobrancaOptOut,
        createdAt: clients.createdAt,
        updatedAt: clients.updatedAt,
        userPhone: users.phone,
        userName: users.name,
      })
      .from(clients)
      .leftJoin(users, eq(clients.userId, users.id))
      .where(
        and(
          userId ? eq(clients.userId, userId) : undefined,
          excludeMockCondition(users.phone, excludeMock),
          search
            ? or(ilike(clients.name, `%${search}%`), ilike(users.phone, `%${search}%`))
            : undefined
        )
      )
      .orderBy(asc(clients.name))
      .limit(limit);

    res.json({ success: true, data });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Admin list clients error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminUpdateClient(req: Request, res: Response) {
  try {
    const clientId = z.string().uuid().parse(req.params.id);
    const body = updateClientSchema.parse(req.body);

    const existing = await db.select().from(clients).where(eq(clients.id, clientId)).limit(1);
    if (!existing[0]) {
      return res.status(404).json({ success: false, error: 'Client not found' });
    }

    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (body.name !== undefined) updates.name = body.name;
    if (body.phone !== undefined) updates.phone = body.phone;
    if (body.email !== undefined) updates.email = body.email;
    if (body.cpfCnpj !== undefined) updates.cpfCnpj = body.cpfCnpj;
    if (body.notes !== undefined) updates.notes = body.notes;
    if (body.cobrancaOptOut !== undefined) updates.cobrancaOptOut = body.cobrancaOptOut;

    const [updated] = await db
      .update(clients)
      .set(updates)
      .where(eq(clients.id, clientId))
      .returning();
    res.json({ success: true, data: updated });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Admin update client error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminDeleteClient(req: Request, res: Response) {
  try {
    const clientId = z.string().uuid().parse(req.params.id);
    const existing = await db.select().from(clients).where(eq(clients.id, clientId)).limit(1);
    if (!existing[0]) {
      return res.status(404).json({ success: false, error: 'Client not found' });
    }

    const receivableRows = await db
      .select({ id: receivables.id })
      .from(receivables)
      .where(eq(receivables.clientId, clientId));
    const receivableIds = receivableRows.map((row) => row.id);

    let deletedCobrancas = 0;
    let deletedNotifications = 0;
    if (receivableIds.length > 0) {
      const removedNotifications = await db
        .delete(notifications)
        .where(inArray(notifications.receivableId, receivableIds))
        .returning({ id: notifications.id });
      deletedNotifications = removedNotifications.length;

      const removedCobrancas = await db
        .delete(cobrancas)
        .where(inArray(cobrancas.receivableId, receivableIds))
        .returning({ id: cobrancas.id });
      deletedCobrancas = removedCobrancas.length;
    }

    const removedReceivables = await db
      .delete(receivables)
      .where(eq(receivables.clientId, clientId))
      .returning({ id: receivables.id });

    let detachedContracts = 0;
    try {
      const detached = await db
        .update(contracts)
        .set({
          clientId: null,
          updatedAt: new Date(),
        })
        .where(eq(contracts.clientId, clientId))
        .returning({ id: contracts.id });
      detachedContracts = detached.length;
    } catch (error) {
      if (!isContractsTableMissingError(error)) {
        throw error;
      }
    }

    await db.delete(clients).where(eq(clients.id, clientId));

    res.json({
      success: true,
      data: {
        deletedReceivables: removedReceivables.length,
        deletedCobrancas,
        deletedNotifications,
        detachedContracts,
      },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Admin delete client error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminCreateReceivable(req: Request, res: Response) {
  try {
    const body = createReceivableSchema.parse(req.body);
    const user = await db.select().from(users).where(eq(users.id, body.userId)).limit(1);
    if (!user[0]) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    const client = await db
      .select()
      .from(clients)
      .where(and(eq(clients.id, body.clientId), eq(clients.userId, body.userId)))
      .limit(1);
    if (!client[0]) {
      return res.status(400).json({ success: false, error: 'Client does not belong to user' });
    }

    const [created] = await db
      .insert(receivables)
      .values({
        userId: body.userId,
        clientId: body.clientId,
        description: body.description,
        amount: String(body.amount),
        dueDate: body.dueDate,
        status: body.status ?? 'pending',
        notificationPreference: body.notificationPreference ?? 'manual_only',
        notes: body.notes ?? null,
        paidAt: body.paidAt ? new Date(body.paidAt) : null,
      })
      .returning();

    res.json({ success: true, data: created });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Admin create receivable error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminListReceivables(req: Request, res: Response) {
  try {
    const { limit, userId, status, search, excludeMock } = listQuerySchema.parse(req.query);

    const data = await db
      .select({
        id: receivables.id,
        userId: receivables.userId,
        clientId: receivables.clientId,
        description: receivables.description,
        amount: receivables.amount,
        dueDate: receivables.dueDate,
        status: receivables.status,
        notificationPreference: receivables.notificationPreference,
        paidAt: receivables.paidAt,
        notes: receivables.notes,
        createdAt: receivables.createdAt,
        updatedAt: receivables.updatedAt,
        clientName: clients.name,
        userPhone: users.phone,
      })
      .from(receivables)
      .leftJoin(clients, eq(receivables.clientId, clients.id))
      .leftJoin(users, eq(receivables.userId, users.id))
      .where(
        and(
          userId ? eq(receivables.userId, userId) : undefined,
          excludeMockCondition(users.phone, excludeMock),
          status === 'pending' || status === 'overdue' || status === 'paid' || status === 'cancelled'
            ? eq(receivables.status, status)
            : undefined,
          search
            ? or(
                ilike(receivables.description, `%${search}%`),
                ilike(clients.name, `%${search}%`),
                ilike(users.phone, `%${search}%`)
              )
            : undefined
        )
      )
      .orderBy(desc(receivables.createdAt))
      .limit(limit);

    res.json({ success: true, data });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Admin list receivables error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminUpdateReceivable(req: Request, res: Response) {
  try {
    const receivableId = z.string().uuid().parse(req.params.id);
    const body = updateReceivableSchema.parse(req.body);

    const existing = await db.select().from(receivables).where(eq(receivables.id, receivableId)).limit(1);
    if (!existing[0]) {
      return res.status(404).json({ success: false, error: 'Receivable not found' });
    }

    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (body.description !== undefined) updates.description = body.description;
    if (body.amount !== undefined) updates.amount = String(body.amount);
    if (body.dueDate !== undefined) updates.dueDate = body.dueDate;
    if (body.status !== undefined) updates.status = body.status;
    if (body.notificationPreference !== undefined) updates.notificationPreference = body.notificationPreference;
    if (body.notes !== undefined) updates.notes = body.notes;
    if (body.paidAt !== undefined) updates.paidAt = body.paidAt ? new Date(body.paidAt) : null;
    if (body.status === 'paid' && body.paidAt === undefined) {
      updates.paidAt = new Date();
    }

    const [updated] = await db
      .update(receivables)
      .set(updates)
      .where(eq(receivables.id, receivableId))
      .returning();
    res.json({ success: true, data: updated });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Admin update receivable error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminDeleteReceivable(req: Request, res: Response) {
  try {
    const receivableId = z.string().uuid().parse(req.params.id);
    const existing = await db.select().from(receivables).where(eq(receivables.id, receivableId)).limit(1);
    if (!existing[0]) {
      return res.status(404).json({ success: false, error: 'Receivable not found' });
    }

    const removedNotifications = await db
      .delete(notifications)
      .where(eq(notifications.receivableId, receivableId))
      .returning({ id: notifications.id });
    const removedCobrancas = await db
      .delete(cobrancas)
      .where(eq(cobrancas.receivableId, receivableId))
      .returning({ id: cobrancas.id });
    await db.delete(receivables).where(eq(receivables.id, receivableId));

    res.json({
      success: true,
      data: {
        deletedCobrancas: removedCobrancas.length,
        deletedNotifications: removedNotifications.length,
      },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Admin delete receivable error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminListCobrancas(req: Request, res: Response) {
  try {
    const { limit, userId, status, search, excludeMock } = listQuerySchema.parse(req.query);
    const normalizedStatus = normalizeCommunicationStatusInput(status);
    if (status && !normalizedStatus) {
      return res.status(400).json({ success: false, error: 'Invalid status for communication event' });
    }

    const rows = await db
      .select({
        id: notifications.id,
        userId: notifications.userId,
        receivableId: notifications.receivableId,
        kind: notifications.kind,
        status: notifications.status,
        channel: notifications.channel,
        sentAt: notifications.sentAt,
        recipient: notifications.recipient,
        payload: notifications.payload,
        error: notifications.error,
        createdAt: notifications.createdAt,
        updatedAt: notifications.updatedAt,
        receivableDescription: receivables.description,
        receivableAmount: receivables.amount,
        clientName: clients.name,
        userPhone: users.phone,
      })
      .from(notifications)
      .leftJoin(receivables, eq(notifications.receivableId, receivables.id))
      .leftJoin(clients, eq(receivables.clientId, clients.id))
      .leftJoin(users, eq(notifications.userId, users.id))
      .where(
        and(
          userId ? eq(notifications.userId, userId) : undefined,
          excludeMockCondition(users.phone, excludeMock),
          normalizedStatus ? eq(notifications.status, normalizedStatus) : undefined,
          search
            ? or(
                ilike(receivables.description, `%${search}%`),
                ilike(clients.name, `%${search}%`),
                ilike(users.phone, `%${search}%`)
              )
            : undefined
        )
      )
      .orderBy(desc(notifications.createdAt))
      .limit(limit);

    res.json({ success: true, data: rows.map(mapNotificationEventToCobranca) });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Admin list communication events error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminUpdateCobranca(req: Request, res: Response) {
  try {
    const notificationId = z.string().uuid().parse(req.params.id);
    const body = updateCobrancaSchema.parse(req.body);

    const existingRows = await db
      .select({
        id: notifications.id,
        userId: notifications.userId,
        receivableId: notifications.receivableId,
        kind: notifications.kind,
        status: notifications.status,
        channel: notifications.channel,
        sentAt: notifications.sentAt,
        recipient: notifications.recipient,
        payload: notifications.payload,
        error: notifications.error,
        createdAt: notifications.createdAt,
        updatedAt: notifications.updatedAt,
        receivableDescription: receivables.description,
        receivableAmount: receivables.amount,
        clientName: clients.name,
        userPhone: users.phone,
      })
      .from(notifications)
      .leftJoin(receivables, eq(notifications.receivableId, receivables.id))
      .leftJoin(clients, eq(receivables.clientId, clients.id))
      .leftJoin(users, eq(notifications.userId, users.id))
      .where(eq(notifications.id, notificationId))
      .limit(1);
    const existing = existingRows[0];
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Communication event not found' });
    }

    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (body.type !== undefined) updates.kind = body.type === 'pix_link' ? 'pix_charge' : 'reminder';
    if (body.channel !== undefined) updates.channel = body.channel;
    if (body.status !== undefined) {
      const normalizedStatus = normalizeCommunicationStatusInput(body.status);
      if (!normalizedStatus) {
        return res.status(400).json({ success: false, error: 'Invalid status value' });
      }
      updates.status = normalizedStatus;
    }
    if (body.sentAt !== undefined) updates.sentAt = body.sentAt ? new Date(body.sentAt) : null;
    if (body.recipient !== undefined) updates.recipient = body.recipient;
    if (body.error !== undefined) updates.error = body.error;

    if (body.pixPayload !== undefined || body.notes !== undefined) {
      const payload = parseNotificationPayload(existing.payload);
      if (body.pixPayload !== undefined) payload.pixPayload = body.pixPayload;
      if (body.notes !== undefined) payload.notes = body.notes;
      updates.payload = JSON.stringify(payload);
    }

    await db
      .update(notifications)
      .set(updates)
      .where(eq(notifications.id, notificationId));

    const refreshedRows = await db
      .select({
        id: notifications.id,
        userId: notifications.userId,
        receivableId: notifications.receivableId,
        kind: notifications.kind,
        status: notifications.status,
        channel: notifications.channel,
        sentAt: notifications.sentAt,
        recipient: notifications.recipient,
        payload: notifications.payload,
        error: notifications.error,
        createdAt: notifications.createdAt,
        updatedAt: notifications.updatedAt,
        receivableDescription: receivables.description,
        receivableAmount: receivables.amount,
        clientName: clients.name,
        userPhone: users.phone,
      })
      .from(notifications)
      .leftJoin(receivables, eq(notifications.receivableId, receivables.id))
      .leftJoin(clients, eq(receivables.clientId, clients.id))
      .leftJoin(users, eq(notifications.userId, users.id))
      .where(eq(notifications.id, notificationId))
      .limit(1);

    if (!refreshedRows[0]) {
      return res.status(404).json({ success: false, error: 'Communication event not found after update' });
    }

    res.json({ success: true, data: mapNotificationEventToCobranca(refreshedRows[0]) });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Admin update communication event error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminDeleteCobranca(req: Request, res: Response) {
  try {
    const notificationId = z.string().uuid().parse(req.params.id);
    const existing = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(eq(notifications.id, notificationId))
      .limit(1);
    if (!existing[0]) {
      return res.status(404).json({ success: false, error: 'Communication event not found' });
    }

    await db.delete(notifications).where(eq(notifications.id, notificationId));
    res.json({ success: true });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Admin delete communication event error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminListContracts(req: Request, res: Response) {
  try {
    const { limit, userId, status, search, excludeMock } = listQuerySchema.parse(req.query);

    const data = await db
      .select({
        id: contracts.id,
        userId: contracts.userId,
        clientId: contracts.clientId,
        title: contracts.title,
        description: contracts.description,
        amount: contracts.amount,
        startDate: contracts.startDate,
        endDate: contracts.endDate,
        status: contracts.status,
        notes: contracts.notes,
        createdAt: contracts.createdAt,
        updatedAt: contracts.updatedAt,
        userPhone: users.phone,
        userName: users.name,
        clientName: clients.name,
      })
      .from(contracts)
      .leftJoin(users, eq(contracts.userId, users.id))
      .leftJoin(clients, eq(contracts.clientId, clients.id))
      .where(
        and(
          userId ? eq(contracts.userId, userId) : undefined,
          excludeMockCondition(users.phone, excludeMock),
          status === 'draft' || status === 'active' || status === 'paused' || status === 'completed' || status === 'cancelled'
            ? eq(contracts.status, status)
            : undefined,
          search
            ? or(
                ilike(contracts.title, `%${search}%`),
                ilike(users.phone, `%${search}%`),
                ilike(clients.name, `%${search}%`)
              )
            : undefined
        )
      )
      .orderBy(desc(contracts.updatedAt))
      .limit(limit);

    res.json({ success: true, data });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    if (isContractsTableMissingError(error)) {
      return res.json({ success: true, data: [] });
    }
    console.error('Admin list contracts error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminCreateContract(req: Request, res: Response) {
  try {
    const body = createContractSchema.parse(req.body);

    const userRow = await db.select().from(users).where(eq(users.id, body.userId)).limit(1);
    if (!userRow[0]) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    if (body.clientId) {
      const clientRow = await db
        .select()
        .from(clients)
        .where(and(eq(clients.id, body.clientId), eq(clients.userId, body.userId)))
        .limit(1);
      if (!clientRow[0]) {
        return res.status(400).json({ success: false, error: 'Client does not belong to user' });
      }
    }

    const [created] = await db
      .insert(contracts)
      .values({
        userId: body.userId,
        clientId: body.clientId ?? null,
        title: body.title,
        description: body.description ?? null,
        amount: String(body.amount),
        startDate: body.startDate,
        endDate: body.endDate ?? null,
        status: body.status ?? 'draft',
        notes: body.notes ?? null,
      })
      .returning();

    res.json({ success: true, data: created });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    if (isContractsTableMissingError(error)) {
      return contractsTableUnavailableResponse(res);
    }
    console.error('Admin create contract error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminUpdateContract(req: Request, res: Response) {
  try {
    const contractId = z.string().uuid().parse(req.params.id);
    const body = updateContractSchema.parse(req.body);

    const existing = await db.select().from(contracts).where(eq(contracts.id, contractId)).limit(1);
    const contract = existing[0];
    if (!contract) {
      return res.status(404).json({ success: false, error: 'Contract not found' });
    }

    if (body.clientId) {
      const clientRow = await db
        .select()
        .from(clients)
        .where(and(eq(clients.id, body.clientId), eq(clients.userId, contract.userId)))
        .limit(1);
      if (!clientRow[0]) {
        return res.status(400).json({ success: false, error: 'Client does not belong to contract user' });
      }
    }

    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (body.clientId !== undefined) updates.clientId = body.clientId;
    if (body.title !== undefined) updates.title = body.title;
    if (body.description !== undefined) updates.description = body.description;
    if (body.amount !== undefined) updates.amount = String(body.amount);
    if (body.startDate !== undefined) updates.startDate = body.startDate;
    if (body.endDate !== undefined) updates.endDate = body.endDate;
    if (body.status !== undefined) updates.status = body.status;
    if (body.notes !== undefined) updates.notes = body.notes;

    if (Object.keys(updates).length === 1) {
      return res.status(400).json({ success: false, error: 'No contract fields to update' });
    }

    const [updated] = await db
      .update(contracts)
      .set(updates)
      .where(eq(contracts.id, contractId))
      .returning();

    res.json({ success: true, data: updated });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    if (isContractsTableMissingError(error)) {
      return contractsTableUnavailableResponse(res);
    }
    console.error('Admin update contract error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminDeleteContract(req: Request, res: Response) {
  try {
    const contractId = z.string().uuid().parse(req.params.id);
    const existing = await db.select().from(contracts).where(eq(contracts.id, contractId)).limit(1);
    if (!existing[0]) {
      return res.status(404).json({ success: false, error: 'Contract not found' });
    }

    await db.delete(contracts).where(eq(contracts.id, contractId));
    res.json({ success: true });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    if (isContractsTableMissingError(error)) {
      return contractsTableUnavailableResponse(res);
    }
    console.error('Admin delete contract error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminUserDashboard(req: Request, res: Response) {
  try {
    const userId = z.string().uuid().parse(req.params.id);
    const { sessionsLimit, messagesLimit, excludeMock } = userDashboardQuerySchema.parse(req.query);

    const userRows = await db
      .select()
      .from(users)
      .where(
        and(
          eq(users.id, userId),
          excludeMockCondition(users.phone, excludeMock)
        )
      )
      .limit(1);

    const user = userRows[0];
    if (!user) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    const userSessions = await db
      .select()
      .from(sessions)
      .where(eq(sessions.userId, user.id))
      .orderBy(desc(sessions.lastMessageAt))
      .limit(sessionsLimit);

    const recentMessages = await db
      .select({
        id: messages.id,
        sessionId: messages.sessionId,
        phone: messages.phone,
        role: messages.role,
        flowState: messages.flowState,
        content: messages.content,
        createdAt: messages.createdAt,
      })
      .from(messages)
      .where(eq(messages.phone, user.phone))
      .orderBy(desc(messages.createdAt))
      .limit(messagesLimit);

    const userClients = await db
      .select()
      .from(clients)
      .where(eq(clients.userId, user.id))
      .orderBy(asc(clients.name));

    const userReceivables = await db
      .select({
        id: receivables.id,
        userId: receivables.userId,
        clientId: receivables.clientId,
        description: receivables.description,
        amount: receivables.amount,
        dueDate: receivables.dueDate,
        status: receivables.status,
        notificationPreference: receivables.notificationPreference,
        paidAt: receivables.paidAt,
        notes: receivables.notes,
        createdAt: receivables.createdAt,
        updatedAt: receivables.updatedAt,
        clientName: clients.name,
      })
      .from(receivables)
      .leftJoin(clients, eq(receivables.clientId, clients.id))
      .where(eq(receivables.userId, user.id))
      .orderBy(desc(receivables.createdAt));

    let userContracts: Array<{
      id: string;
      userId: string;
      clientId: string | null;
      title: string;
      description: string | null;
      amount: string;
      startDate: string;
      endDate: string | null;
      status: 'draft' | 'active' | 'paused' | 'completed' | 'cancelled';
      notes: string | null;
      createdAt: Date;
      updatedAt: Date;
      clientName: string | null;
    }> = [];
    try {
      userContracts = await db
        .select({
          id: contracts.id,
          userId: contracts.userId,
          clientId: contracts.clientId,
          title: contracts.title,
          description: contracts.description,
          amount: contracts.amount,
          startDate: contracts.startDate,
          endDate: contracts.endDate,
          status: contracts.status,
          notes: contracts.notes,
          createdAt: contracts.createdAt,
          updatedAt: contracts.updatedAt,
          clientName: clients.name,
        })
        .from(contracts)
        .leftJoin(clients, eq(contracts.clientId, clients.id))
        .where(eq(contracts.userId, user.id))
        .orderBy(desc(contracts.updatedAt));
    } catch (error) {
      if (!isContractsTableMissingError(error)) {
        throw error;
      }
    }

    const userCobrancaEvents = await db
      .select({
        id: notifications.id,
        userId: notifications.userId,
        receivableId: notifications.receivableId,
        kind: notifications.kind,
        status: notifications.status,
        channel: notifications.channel,
        sentAt: notifications.sentAt,
        recipient: notifications.recipient,
        payload: notifications.payload,
        error: notifications.error,
        createdAt: notifications.createdAt,
        updatedAt: notifications.updatedAt,
        receivableDescription: receivables.description,
        receivableAmount: receivables.amount,
        clientName: clients.name,
        userPhone: users.phone,
      })
      .from(notifications)
      .leftJoin(receivables, eq(notifications.receivableId, receivables.id))
      .leftJoin(clients, eq(receivables.clientId, clients.id))
      .leftJoin(users, eq(notifications.userId, users.id))
      .where(eq(notifications.userId, user.id))
      .orderBy(desc(notifications.createdAt));

    const userCobrancas = userCobrancaEvents.map(mapNotificationEventToCobranca);

    const receivablesAmountTotal = userReceivables
      .reduce((sum, item) => sum + Number(item.amount), 0)
      .toFixed(2);
    const receivablesAmountOpen = userReceivables
      .filter((item) => item.status === 'pending' || item.status === 'overdue')
      .reduce((sum, item) => sum + Number(item.amount), 0)
      .toFixed(2);

    res.json({
      success: true,
      data: {
        user,
        metrics: {
          sessions: userSessions.length,
          messages: recentMessages.length,
          clients: userClients.length,
          receivables: userReceivables.length,
          contracts: userContracts.length,
          cobrancas: userCobrancas.length,
          receivablesAmountTotal,
          receivablesAmountOpen,
        },
        sessions: userSessions,
        recentMessages,
        clients: userClients,
        receivables: userReceivables,
        contracts: userContracts,
        cobrancas: userCobrancas,
      },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Admin user dashboard error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}
