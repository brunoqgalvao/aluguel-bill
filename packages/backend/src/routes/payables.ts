import { Request, Response } from 'express';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.js';
import { payables, users } from '../db/schema.js';
import { sendWhatsAppText } from '../services/zap-gateway.js';

async function resolveUser(phone: string) {
  const result = await db.select().from(users).where(eq(users.phone, phone)).limit(1);
  return result[0] ?? null;
}

const createPayableSchema = z.object({
  phone: z.string().min(1),
  description: z.string().min(1),
  amount: z.number().positive(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notificationPreference: z.enum(['manual_only', 'whatsapp_reminder']).optional(),
  notes: z.string().optional(),
});

export async function handleCreatePayable(req: Request, res: Response) {
  try {
    const body = createPayableSchema.parse(req.body);
    const user = await resolveUser(body.phone);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    const [created] = await db.insert(payables).values({
      userId: user.id,
      description: body.description,
      amount: String(body.amount),
      dueDate: body.dueDate,
      notificationPreference: body.notificationPreference ?? 'manual_only',
      notes: body.notes ?? null,
    }).returning();

    res.json({ success: true, data: created });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Create payable error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleListPayables(req: Request, res: Response) {
  try {
    const phone = req.query.phone as string;
    if (!phone) return res.status(400).json({ success: false, error: 'phone query param required' });

    const user = await resolveUser(phone);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    const conditions = [eq(payables.userId, user.id)];
    if (req.query.status) {
      conditions.push(eq(payables.status, req.query.status as any));
    }

    const result = await db
      .select()
      .from(payables)
      .where(and(...conditions))
      .orderBy(payables.dueDate);

    res.json({ success: true, data: result });
  } catch (error) {
    console.error('List payables error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleGetPayable(req: Request, res: Response) {
  try {
    const id = req.params.id as string;
    const phone = req.query.phone as string;
    if (!phone) return res.status(400).json({ success: false, error: 'phone query param required' });

    const user = await resolveUser(phone);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    const result = await db
      .select()
      .from(payables)
      .where(and(eq(payables.id, id), eq(payables.userId, user.id)))
      .limit(1);

    if (!result[0]) return res.status(404).json({ success: false, error: 'Payable not found' });
    res.json({ success: true, data: result[0] });
  } catch (error) {
    console.error('Get payable error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

const updatePayableSchema = z.object({
  phone: z.string().min(1),
  status: z.enum(['pending', 'overdue', 'paid', 'cancelled']).optional(),
  description: z.string().min(1).optional(),
  amount: z.number().positive().optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  notificationPreference: z.enum(['manual_only', 'whatsapp_reminder']).optional(),
  notes: z.string().nullable().optional(),
});

export async function handleUpdatePayable(req: Request, res: Response) {
  try {
    const id = req.params.id as string;
    const body = updatePayableSchema.parse(req.body);
    const user = await resolveUser(body.phone);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    const existing = await db.select().from(payables)
      .where(and(eq(payables.id, id), eq(payables.userId, user.id)))
      .limit(1);
    if (!existing[0]) return res.status(404).json({ success: false, error: 'Payable not found' });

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
    if (body.status && body.status !== 'paid') {
      updates.paidAt = null;
    }

    const [updated] = await db.update(payables).set(updates).where(eq(payables.id, id)).returning();
    res.json({ success: true, data: updated });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Update payable error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleDeletePayable(req: Request, res: Response) {
  try {
    const id = req.params.id as string;
    const phone = req.query.phone as string;
    if (!phone) return res.status(400).json({ success: false, error: 'phone query param required' });

    const user = await resolveUser(phone);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    const existing = await db.select().from(payables)
      .where(and(eq(payables.id, id), eq(payables.userId, user.id)))
      .limit(1);
    if (!existing[0]) return res.status(404).json({ success: false, error: 'Payable not found' });

    await db.delete(payables).where(eq(payables.id, id));
    res.json({ success: true });
  } catch (error) {
    console.error('Delete payable error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

const sendPayableReminderSchema = z.object({
  phone: z.string().min(1),
  force: z.boolean().optional(),
});

export async function handleSendPayableReminder(req: Request, res: Response) {
  try {
    const id = req.params.id as string;
    const body = sendPayableReminderSchema.parse(req.body);
    const user = await resolveUser(body.phone);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    const existing = await db.select().from(payables)
      .where(and(eq(payables.id, id), eq(payables.userId, user.id)))
      .limit(1);
    const payable = existing[0];
    if (!payable) return res.status(404).json({ success: false, error: 'Payable not found' });

    if (payable.status === 'paid' || payable.status === 'cancelled') {
      return res.status(400).json({ success: false, error: `Payable com status "${payable.status}" nao pode receber lembrete.` });
    }

    if (payable.notificationPreference !== 'whatsapp_reminder' && !body.force) {
      return res.status(400).json({ success: false, error: 'notificationPreference esta manual_only. Use force=true para enviar mesmo assim.' });
    }

    if (payable.lastReminderAt && isSameUtcDate(payable.lastReminderAt, new Date()) && !body.force) {
      return res.json({
        success: true,
        data: {
          skipped: true,
          reason: 'Já existe lembrete enviado hoje para este payable.',
          payableId: payable.id,
          lastReminderAt: payable.lastReminderAt,
        },
      });
    }

    const text = buildPayableReminderText(payable.description, payable.amount, payable.dueDate, payable.status);
    const sent = await sendWhatsAppText(user.phone, text);
    if (!sent) {
      return res.status(502).json({ success: false, error: 'Falha ao enviar lembrete via WhatsApp.' });
    }

    const [updated] = await db
      .update(payables)
      .set({
        lastReminderAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(payables.id, payable.id))
      .returning();

    res.json({ success: true, data: { payable: updated, sent: true } });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Send payable reminder error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

function buildPayableReminderText(description: string, amountRaw: string, dueDateIso: string, status: string): string {
  const amount = Number(amountRaw);
  const formattedAmount = Number.isFinite(amount)
    ? amount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
    : amountRaw;

  const [y, m, d] = dueDateIso.split('-');
  const dueDateBr = `${d}/${m}/${y}`;

  return [
    '🔔 Lembrete de conta a pagar',
    `• Descricao: ${description}`,
    `• Valor: ${formattedAmount}`,
    `• Vencimento: ${dueDateBr}`,
    `• Status: ${status}`,
  ].join('\n');
}

function isSameUtcDate(a: Date, b: Date): boolean {
  return a.getUTCFullYear() === b.getUTCFullYear() &&
    a.getUTCMonth() === b.getUTCMonth() &&
    a.getUTCDate() === b.getUTCDate();
}
