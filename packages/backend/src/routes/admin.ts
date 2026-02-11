import { Request, Response } from 'express';
import { and, asc, count, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.js';
import {
  clients,
  cobrancas,
  flowStateEnum,
  messages,
  onboardingStateEnum,
  receivables,
  sessions,
  users,
} from '../db/schema.js';

const onboardingStateValues = onboardingStateEnum.enumValues;
const flowStateValues = flowStateEnum.enumValues;

const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).optional().default(200),
  search: z.string().trim().optional(),
  userId: z.string().uuid().optional(),
  sessionId: z.string().uuid().optional(),
  status: z.string().optional(),
  role: z.enum(['user', 'assistant']).optional(),
});

const updateUserSchema = z.object({
  phone: z.string().min(1).optional(),
  name: z.string().min(1).nullable().optional(),
  pixKey: z.string().min(1).nullable().optional(),
  profession: z.string().min(1).nullable().optional(),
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

const updateReceivableSchema = z.object({
  description: z.string().min(1).optional(),
  amount: z.number().positive().optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  status: z.enum(['pending', 'overdue', 'paid', 'cancelled']).optional(),
  notes: z.string().nullable().optional(),
  paidAt: z.string().datetime().nullable().optional(),
});

const updateCobrancaSchema = z.object({
  type: z.enum(['reminder', 'pix_link']).optional(),
  status: z.enum(['pending', 'sent', 'paid', 'failed']).optional(),
  sentAt: z.string().datetime().nullable().optional(),
  paidAt: z.string().datetime().nullable().optional(),
  pixPayload: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
});

export async function handleAdminOverview(req: Request, res: Response) {
  try {
    const [
      usersCount,
      sessionsCount,
      messagesCount,
      clientsCount,
      receivablesCount,
      cobrancasCount,
      receivablesTotal,
      receivablesOpen,
    ] = await Promise.all([
      db.select({ count: count() }).from(users),
      db.select({ count: count() }).from(sessions),
      db.select({ count: count() }).from(messages),
      db.select({ count: count() }).from(clients),
      db.select({ count: count() }).from(receivables),
      db.select({ count: count() }).from(cobrancas),
      db
        .select({
          amount: sql<string>`coalesce(sum(${receivables.amount}), 0)`,
        })
        .from(receivables),
      db
        .select({
          amount: sql<string>`coalesce(sum(case when ${receivables.status} in ('pending', 'overdue') then ${receivables.amount} else 0 end), 0)`,
        })
        .from(receivables),
    ]);

    res.json({
      success: true,
      data: {
        users: usersCount[0]?.count ?? 0,
        sessions: sessionsCount[0]?.count ?? 0,
        messages: messagesCount[0]?.count ?? 0,
        clients: clientsCount[0]?.count ?? 0,
        receivables: receivablesCount[0]?.count ?? 0,
        cobrancas: cobrancasCount[0]?.count ?? 0,
        receivablesAmountTotal: receivablesTotal[0]?.amount ?? '0',
        receivablesAmountOpen: receivablesOpen[0]?.amount ?? '0',
      },
    });
  } catch (error) {
    console.error('Admin overview error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminListUsers(req: Request, res: Response) {
  try {
    const { limit, search } = listQuerySchema.parse(req.query);
    const data = await db
      .select()
      .from(users)
      .where(
        search
          ? or(ilike(users.phone, `%${search}%`), ilike(users.name, `%${search}%`))
          : undefined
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
    let deletedSessions = 0;
    let deletedCobrancas = 0;
    let deletedReceivables = 0;
    let deletedClients = 0;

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
        deletedSessions,
        deletedCobrancas,
        deletedReceivables,
        deletedClients,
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
    const { limit, userId, status, search } = listQuerySchema.parse(req.query);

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
    const { limit, sessionId, role, search } = listQuerySchema.parse(req.query);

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

export async function handleAdminListClients(req: Request, res: Response) {
  try {
    const { limit, userId, search } = listQuerySchema.parse(req.query);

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
    if (receivableIds.length > 0) {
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

    await db.delete(clients).where(eq(clients.id, clientId));

    res.json({
      success: true,
      data: {
        deletedReceivables: removedReceivables.length,
        deletedCobrancas,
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

export async function handleAdminListReceivables(req: Request, res: Response) {
  try {
    const { limit, userId, status, search } = listQuerySchema.parse(req.query);

    const data = await db
      .select({
        id: receivables.id,
        userId: receivables.userId,
        clientId: receivables.clientId,
        description: receivables.description,
        amount: receivables.amount,
        dueDate: receivables.dueDate,
        status: receivables.status,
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

    const removedCobrancas = await db
      .delete(cobrancas)
      .where(eq(cobrancas.receivableId, receivableId))
      .returning({ id: cobrancas.id });
    await db.delete(receivables).where(eq(receivables.id, receivableId));

    res.json({ success: true, data: { deletedCobrancas: removedCobrancas.length } });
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
    const { limit, userId, status, search } = listQuerySchema.parse(req.query);

    const data = await db
      .select({
        id: cobrancas.id,
        userId: cobrancas.userId,
        receivableId: cobrancas.receivableId,
        type: cobrancas.type,
        status: cobrancas.status,
        sentAt: cobrancas.sentAt,
        paidAt: cobrancas.paidAt,
        pixPayload: cobrancas.pixPayload,
        notes: cobrancas.notes,
        createdAt: cobrancas.createdAt,
        updatedAt: cobrancas.updatedAt,
        receivableDescription: receivables.description,
        receivableAmount: receivables.amount,
        clientName: clients.name,
        userPhone: users.phone,
      })
      .from(cobrancas)
      .leftJoin(receivables, eq(cobrancas.receivableId, receivables.id))
      .leftJoin(clients, eq(receivables.clientId, clients.id))
      .leftJoin(users, eq(cobrancas.userId, users.id))
      .where(
        and(
          userId ? eq(cobrancas.userId, userId) : undefined,
          status === 'pending' || status === 'sent' || status === 'paid' || status === 'failed'
            ? eq(cobrancas.status, status)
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
      .orderBy(desc(cobrancas.createdAt))
      .limit(limit);

    res.json({ success: true, data });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Admin list cobrancas error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminUpdateCobranca(req: Request, res: Response) {
  try {
    const cobrancaId = z.string().uuid().parse(req.params.id);
    const body = updateCobrancaSchema.parse(req.body);

    const existing = await db.select().from(cobrancas).where(eq(cobrancas.id, cobrancaId)).limit(1);
    if (!existing[0]) {
      return res.status(404).json({ success: false, error: 'Cobranca not found' });
    }

    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (body.type !== undefined) updates.type = body.type;
    if (body.status !== undefined) updates.status = body.status;
    if (body.sentAt !== undefined) updates.sentAt = body.sentAt ? new Date(body.sentAt) : null;
    if (body.paidAt !== undefined) updates.paidAt = body.paidAt ? new Date(body.paidAt) : null;
    if (body.pixPayload !== undefined) updates.pixPayload = body.pixPayload;
    if (body.notes !== undefined) updates.notes = body.notes;
    if (body.status === 'paid' && body.paidAt === undefined) {
      updates.paidAt = new Date();
    }

    const [updated] = await db
      .update(cobrancas)
      .set(updates)
      .where(eq(cobrancas.id, cobrancaId))
      .returning();
    res.json({ success: true, data: updated });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Admin update cobranca error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleAdminDeleteCobranca(req: Request, res: Response) {
  try {
    const cobrancaId = z.string().uuid().parse(req.params.id);
    const existing = await db.select().from(cobrancas).where(eq(cobrancas.id, cobrancaId)).limit(1);
    if (!existing[0]) {
      return res.status(404).json({ success: false, error: 'Cobranca not found' });
    }

    await db.delete(cobrancas).where(eq(cobrancas.id, cobrancaId));
    res.json({ success: true });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Admin delete cobranca error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}
