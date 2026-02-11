import { Request, Response } from 'express';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.js';
import { clients, receivables, users } from '../db/schema.js';

async function resolveUser(phone: string) {
  const result = await db.select().from(users).where(eq(users.phone, phone)).limit(1);
  return result[0] ?? null;
}

const createReceivableSchema = z.object({
  phone: z.string().min(1),
  clientId: z.string().uuid(),
  description: z.string().min(1),
  amount: z.number().positive(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().optional(),
});

export async function handleCreateReceivable(req: Request, res: Response) {
  try {
    const body = createReceivableSchema.parse(req.body);
    const user = await resolveUser(body.phone);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    // Verify client belongs to user
    const client = await db.select().from(clients)
      .where(and(eq(clients.id, body.clientId), eq(clients.userId, user.id)))
      .limit(1);
    if (!client[0]) return res.status(404).json({ success: false, error: 'Client not found' });

    const [created] = await db.insert(receivables).values({
      userId: user.id,
      clientId: body.clientId,
      description: body.description,
      amount: String(body.amount),
      dueDate: body.dueDate,
      notes: body.notes || null,
    }).returning();

    res.json({ success: true, data: { ...created, clientName: client[0].name } });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Create receivable error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleListReceivables(req: Request, res: Response) {
  try {
    const phone = req.query.phone as string;
    if (!phone) return res.status(400).json({ success: false, error: 'phone query param required' });

    const user = await resolveUser(phone);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    const conditions = [eq(receivables.userId, user.id)];
    if (req.query.status) conditions.push(eq(receivables.status, req.query.status as any));
    if (req.query.clientId) conditions.push(eq(receivables.clientId, req.query.clientId as string));

    const result = await db
      .select({
        id: receivables.id,
        description: receivables.description,
        amount: receivables.amount,
        dueDate: receivables.dueDate,
        status: receivables.status,
        paidAt: receivables.paidAt,
        notes: receivables.notes,
        clientId: receivables.clientId,
        clientName: clients.name,
        createdAt: receivables.createdAt,
      })
      .from(receivables)
      .leftJoin(clients, eq(receivables.clientId, clients.id))
      .where(and(...conditions))
      .orderBy(receivables.dueDate);

    res.json({ success: true, data: result });
  } catch (error) {
    console.error('List receivables error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleGetReceivable(req: Request, res: Response) {
  try {
    const id = req.params.id as string;
    const phone = req.query.phone as string;
    if (!phone) return res.status(400).json({ success: false, error: 'phone query param required' });

    const user = await resolveUser(phone);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    const result = await db
      .select({
        id: receivables.id,
        description: receivables.description,
        amount: receivables.amount,
        dueDate: receivables.dueDate,
        status: receivables.status,
        paidAt: receivables.paidAt,
        notes: receivables.notes,
        clientId: receivables.clientId,
        clientName: clients.name,
        createdAt: receivables.createdAt,
      })
      .from(receivables)
      .leftJoin(clients, eq(receivables.clientId, clients.id))
      .where(and(eq(receivables.id, id), eq(receivables.userId, user.id)))
      .limit(1);

    if (!result[0]) return res.status(404).json({ success: false, error: 'Receivable not found' });
    res.json({ success: true, data: result[0] });
  } catch (error) {
    console.error('Get receivable error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

const updateReceivableSchema = z.object({
  phone: z.string().min(1),
  status: z.enum(['pending', 'overdue', 'paid', 'cancelled']).optional(),
  description: z.string().optional(),
  amount: z.number().positive().optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  notes: z.string().optional(),
});

export async function handleUpdateReceivable(req: Request, res: Response) {
  try {
    const id = req.params.id as string;
    const body = updateReceivableSchema.parse(req.body);
    const user = await resolveUser(body.phone);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    const existing = await db.select().from(receivables)
      .where(and(eq(receivables.id, id), eq(receivables.userId, user.id)))
      .limit(1);
    if (!existing[0]) return res.status(404).json({ success: false, error: 'Receivable not found' });

    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (body.status) updates.status = body.status;
    if (body.description) updates.description = body.description;
    if (body.amount) updates.amount = String(body.amount);
    if (body.dueDate) updates.dueDate = body.dueDate;
    if (body.notes !== undefined) updates.notes = body.notes;

    if (body.status === 'paid' && !existing[0].paidAt) {
      updates.paidAt = new Date();
    }

    const [updated] = await db.update(receivables).set(updates).where(eq(receivables.id, id)).returning();
    res.json({ success: true, data: updated });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Update receivable error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleDeleteReceivable(req: Request, res: Response) {
  try {
    const id = req.params.id as string;
    const phone = req.query.phone as string;
    if (!phone) return res.status(400).json({ success: false, error: 'phone query param required' });

    const user = await resolveUser(phone);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    const existing = await db.select().from(receivables)
      .where(and(eq(receivables.id, id), eq(receivables.userId, user.id)))
      .limit(1);
    if (!existing[0]) return res.status(404).json({ success: false, error: 'Receivable not found' });

    await db.delete(receivables).where(eq(receivables.id, id));
    res.json({ success: true });
  } catch (error) {
    console.error('Delete receivable error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}
