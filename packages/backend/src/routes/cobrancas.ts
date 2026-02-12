import { Request, Response } from 'express';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.js';
import { clients, cobrancas, notifications, receivables, users } from '../db/schema.js';
import { sendCobrancaTemplate, sendPixCobrancaTemplate } from '../services/zap-gateway.js';

async function resolveUser(phone: string) {
  const result = await db.select().from(users).where(eq(users.phone, phone)).limit(1);
  return result[0] ?? null;
}

const createCobrancaSchema = z.object({
  phone: z.string().min(1),
  receivableId: z.string().uuid(),
  type: z.enum(['reminder', 'pix_link']),
  sendWhatsapp: z.boolean().optional(),
});

export async function handleCreateCobranca(req: Request, res: Response) {
  try {
    const body = createCobrancaSchema.parse(req.body);
    const user = await resolveUser(body.phone);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    // Fetch receivable + client
    const rows = await db
      .select({ receivable: receivables, clientName: clients.name, clientPhone: clients.phone })
      .from(receivables)
      .leftJoin(clients, eq(receivables.clientId, clients.id))
      .where(and(eq(receivables.id, body.receivableId), eq(receivables.userId, user.id)))
      .limit(1);

    const row = rows[0];
    if (!row) return res.status(404).json({ success: false, error: 'Receivable not found' });

    const sendWhatsapp = body.type === 'pix_link'
      ? (body.sendWhatsapp === undefined
        ? row.receivable.notificationPreference === 'whatsapp_pix'
        : body.sendWhatsapp === true)
      : true;
    let pixPayload: string | null = null;
    let sentAt: Date | null = null;
    let status: 'pending' | 'sent' | 'failed' = 'pending';
    let notificationStatus: 'queued' | 'sent' | 'failed' | 'skipped' = 'queued';
    let notificationChannel: 'whatsapp_template' | 'none' = 'none';
    let sendError: string | null = null;
    let sent = false;

    const amount = parseFloat(row.receivable.amount);
    const formattedAmount = amount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    const userName = user.name || 'seu credor';
    const formattedDate = formatDueDate(row.receivable.dueDate);
    const clientName = row.clientName ?? 'Cliente';

    if (body.type === 'reminder') {
      if (!row.clientPhone) {
        return res.status(400).json({ success: false, error: `Client "${row.clientName}" has no phone number` });
      }
      notificationChannel = 'whatsapp_template';
      sent = await sendCobrancaTemplate(
        row.clientPhone,
        clientName,
        userName,
        formattedAmount,
        row.receivable.description,
        formattedDate,
      );
      if (!sent) {
        sendError = 'Falha ao enviar template de cobranca';
      }
    }

    if (body.type === 'pix_link') {
      if (!user.pixKey) {
        return res.status(400).json({ success: false, error: 'User has no PIX key configured' });
      }
      pixPayload = `PIX:${user.pixKey}|VALOR:${row.receivable.amount}|DESC:${row.receivable.description}`;

      if (sendWhatsapp) {
        if (!row.clientPhone) {
          return res.status(400).json({ success: false, error: `Client "${row.clientName}" has no phone number` });
        }
        notificationChannel = 'whatsapp_template';
        sent = await sendPixCobrancaTemplate(
          row.clientPhone,
          clientName,
          userName,
          formattedAmount,
          row.receivable.description,
          formattedDate,
          pixPayload,
        );
        if (!sent) {
          sendError = 'Falha ao enviar template PIX';
        }
      } else {
        notificationChannel = 'none';
        notificationStatus = 'skipped';
      }
    }

    if (body.type === 'reminder' || sendWhatsapp) {
      if (sent) {
        sentAt = new Date();
        status = 'sent';
        notificationStatus = 'sent';
      } else {
        status = 'failed';
        notificationStatus = 'failed';
      }
    }

    const [created] = await db.insert(cobrancas).values({
      userId: user.id,
      receivableId: body.receivableId,
      type: body.type,
      status,
      sentAt,
      pixPayload,
    }).returning();

    const [notification] = await db
      .insert(notifications)
      .values({
        userId: user.id,
        receivableId: body.receivableId,
        cobrancaId: created.id,
        kind: body.type === 'reminder' ? 'reminder' : 'pix_charge',
        channel: notificationChannel,
        status: notificationStatus,
        recipient: row.clientPhone,
        payload: JSON.stringify({
          type: body.type,
          amount: row.receivable.amount,
          dueDate: row.receivable.dueDate,
          description: row.receivable.description,
        }),
        error: sendError,
        sentAt,
      })
      .returning();

    if (sendError) {
      return res.status(502).json({
        success: false,
        error: sendError,
        data: { ...created, notificationId: notification.id },
      });
    }

    res.json({
      success: true,
      data: {
        ...created,
        clientName: row.clientName,
        notificationId: notification.id,
        whatsappSent: sent,
      },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Create cobranca error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

function formatDueDate(dateIso: string): string {
  const [year, month, day] = dateIso.split('-');
  return `${day}/${month}/${year}`;
}

export async function handleListCobrancas(req: Request, res: Response) {
  try {
    const phone = req.query.phone as string;
    if (!phone) return res.status(400).json({ success: false, error: 'phone query param required' });

    const user = await resolveUser(phone);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    const conditions = [eq(cobrancas.userId, user.id)];
    if (req.query.receivableId) conditions.push(eq(cobrancas.receivableId, req.query.receivableId as string));
    if (req.query.status) conditions.push(eq(cobrancas.status, req.query.status as any));

    const result = await db
      .select({
        id: cobrancas.id,
        type: cobrancas.type,
        status: cobrancas.status,
        sentAt: cobrancas.sentAt,
        pixPayload: cobrancas.pixPayload,
        receivableDescription: receivables.description,
        receivableAmount: receivables.amount,
        clientName: clients.name,
        createdAt: cobrancas.createdAt,
      })
      .from(cobrancas)
      .leftJoin(receivables, eq(cobrancas.receivableId, receivables.id))
      .leftJoin(clients, eq(receivables.clientId, clients.id))
      .where(and(...conditions))
      .orderBy(cobrancas.createdAt);

    res.json({ success: true, data: result });
  } catch (error) {
    console.error('List cobrancas error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleGetCobranca(req: Request, res: Response) {
  try {
    const id = req.params.id as string;
    const phone = req.query.phone as string;
    if (!phone) return res.status(400).json({ success: false, error: 'phone query param required' });

    const user = await resolveUser(phone);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    const result = await db
      .select({
        id: cobrancas.id,
        type: cobrancas.type,
        status: cobrancas.status,
        sentAt: cobrancas.sentAt,
        pixPayload: cobrancas.pixPayload,
        receivableDescription: receivables.description,
        receivableAmount: receivables.amount,
        clientName: clients.name,
        createdAt: cobrancas.createdAt,
      })
      .from(cobrancas)
      .leftJoin(receivables, eq(cobrancas.receivableId, receivables.id))
      .leftJoin(clients, eq(receivables.clientId, clients.id))
      .where(and(eq(cobrancas.id, id), eq(cobrancas.userId, user.id)))
      .limit(1);

    if (!result[0]) return res.status(404).json({ success: false, error: 'Cobranca not found' });
    res.json({ success: true, data: result[0] });
  } catch (error) {
    console.error('Get cobranca error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

const updateCobrancaSchema = z.object({
  phone: z.string().min(1),
  status: z.enum(['pending', 'sent', 'paid', 'failed']).optional(),
  notes: z.string().optional(),
});

export async function handleUpdateCobranca(req: Request, res: Response) {
  try {
    const id = req.params.id as string;
    const body = updateCobrancaSchema.parse(req.body);
    const user = await resolveUser(body.phone);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    const existing = await db.select().from(cobrancas)
      .where(and(eq(cobrancas.id, id), eq(cobrancas.userId, user.id)))
      .limit(1);
    if (!existing[0]) return res.status(404).json({ success: false, error: 'Cobranca not found' });

    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (body.status) updates.status = body.status;
    if (body.notes !== undefined) updates.notes = body.notes;
    if (body.status === 'paid') updates.paidAt = new Date();

    const [updated] = await db.update(cobrancas).set(updates).where(eq(cobrancas.id, id)).returning();
    res.json({ success: true, data: updated });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Update cobranca error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}
