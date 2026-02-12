import { Request, Response } from 'express';
import { and, eq, ilike } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { db } from '../db/index.js';
import { clients, cobrancas, contracts, notifications, receivables, users } from '../db/schema.js';

async function resolveUser(phone: string) {
  const result = await db.select().from(users).where(eq(users.phone, phone)).limit(1);
  return result[0] ?? null;
}

const createReceivableSchema = z.object({
  phone: z.string().min(1),
  clientId: z.string().uuid(),
  contractId: z.string().uuid().optional(),
  description: z.string().min(1),
  amount: z.number().positive(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notificationPreference: z.enum(['manual_only', 'whatsapp_reminder', 'whatsapp_pix']).optional(),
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

    let contractId: string;
    let contractTitle: string;

    if (body.contractId) {
      try {
        const contractRows = await db.select().from(contracts)
          .where(and(eq(contracts.id, body.contractId), eq(contracts.userId, user.id)))
          .limit(1);
        const contract = contractRows[0];
        if (!contract) return res.status(404).json({ success: false, error: 'Contract not found' });
        if (contract.clientId && contract.clientId !== body.clientId) {
          return res.status(400).json({ success: false, error: 'Contract belongs to a different client' });
        }
        contractId = contract.id;
        contractTitle = contract.title;
      } catch (error) {
        if (!isContractsTableMissingError(error)) {
          throw error;
        }
        contractId = body.contractId;
        contractTitle = `Contrato ${body.contractId.slice(0, 8)}`;
      }
    } else {
      try {
        const [createdContract] = await db.insert(contracts).values({
          userId: user.id,
          clientId: body.clientId,
          title: `Avulso - ${client[0].name} - ${body.description}`,
          description: body.description,
          amount: String(body.amount.toFixed(2)),
          startDate: body.dueDate,
          endDate: body.dueDate,
          status: 'active',
          notes: '[kind:singleton]\nContrato criado automaticamente para recebivel avulso.',
        }).returning();
        contractId = createdContract.id;
        contractTitle = createdContract.title;
      } catch (error) {
        if (!isContractsTableMissingError(error)) {
          throw error;
        }
        contractId = randomUUID();
        contractTitle = `Avulso - ${client[0].name} - ${body.description}`;
      }
    }

    const [created] = await db.insert(receivables).values({
      userId: user.id,
      clientId: body.clientId,
      description: body.description,
      amount: String(body.amount),
      dueDate: body.dueDate,
      notificationPreference: body.notificationPreference ?? 'manual_only',
      notes: attachContractTag(body.notes || null, contractId),
    }).returning();

    res.json({
      success: true,
      data: {
        ...created,
        clientName: client[0].name,
        contractId,
        contractTitle,
      },
    });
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
    if (req.query.contractId) conditions.push(ilike(receivables.notes, `%${contractTag(req.query.contractId as string)}%`));

    const result = await db
      .select({
        id: receivables.id,
        description: receivables.description,
        amount: receivables.amount,
        dueDate: receivables.dueDate,
        status: receivables.status,
        notificationPreference: receivables.notificationPreference,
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
    res.json({
      success: true,
      data: result.map((row) => ({
        ...row,
        contractId: extractContractIdFromNotes(row.notes),
      })),
    });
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
        notificationPreference: receivables.notificationPreference,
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
    res.json({
      success: true,
      data: {
        ...result[0],
        contractId: extractContractIdFromNotes(result[0].notes),
      },
    });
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
  notificationPreference: z.enum(['manual_only', 'whatsapp_reminder', 'whatsapp_pix']).optional(),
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
    if (body.notificationPreference) updates.notificationPreference = body.notificationPreference;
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

    await db.delete(notifications).where(eq(notifications.receivableId, id));
    await db.delete(cobrancas).where(eq(cobrancas.receivableId, id));
    await db.delete(receivables).where(eq(receivables.id, id));
    res.json({ success: true });
  } catch (error) {
    console.error('Delete receivable error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

function contractTag(contractId: string): string {
  return `[contract:${contractId}]`;
}

function attachContractTag(notes: string | null, contractId: string): string {
  const tag = contractTag(contractId);
  const clean = notes?.trim() ?? '';
  if (!clean) return tag;
  if (clean.includes(tag)) return clean;
  return `${tag} ${clean}`.trim();
}

function extractContractIdFromNotes(notes: string | null): string | null {
  if (!notes) return null;
  const match = /\[contract:([0-9a-fA-F-]{36})\]/.exec(notes);
  return match ? match[1] : null;
}

function isContractsTableMissingError(error: unknown): boolean {
  const record = error as { code?: string; message?: string } | null;
  return Boolean(record?.code === '42P01' && String(record?.message ?? '').toLowerCase().includes('contracts'));
}
