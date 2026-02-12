import { Request, Response } from 'express';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.js';
import { clients, notifications, receivables, users } from '../db/schema.js';
import { sendCobrancaTemplate, sendPixCobrancaTemplate } from '../services/zap-gateway.js';

type CommunicationStatus = 'queued' | 'sent' | 'failed' | 'skipped';

type CommunicationRow = {
  notification: typeof notifications.$inferSelect;
  receivableDescription: string | null;
  receivableAmount: string | null;
  clientName: string | null;
};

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

    const rows = await db
      .select({
        receivable: receivables,
        clientName: clients.name,
        clientPhone: clients.phone,
        clientOptOut: clients.cobrancaOptOut,
      })
      .from(receivables)
      .leftJoin(clients, eq(receivables.clientId, clients.id))
      .where(and(eq(receivables.id, body.receivableId), eq(receivables.userId, user.id)))
      .limit(1);

    const row = rows[0];
    if (!row) return res.status(404).json({ success: false, error: 'Receivable not found' });
    if (row.clientOptOut) {
      return res.status(400).json({
        success: false,
        error: `Client "${row.clientName}" opted out of cobranças via WhatsApp`,
      });
    }

    const sendWhatsapp = body.type === 'pix_link'
      ? (body.sendWhatsapp === undefined
        ? row.receivable.notificationPreference === 'whatsapp_pix'
        : body.sendWhatsapp === true)
      : true;

    let pixPayload: string | null = null;
    let sentAt: Date | null = null;
    let notificationStatus: CommunicationStatus = 'queued';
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
        sendError = 'Nao foi possivel enviar a cobranca agora. Tente novamente em instantes.';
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
          sendError = 'Nao foi possivel enviar a cobranca agora. Tente novamente em instantes.';
        }
      } else {
        notificationChannel = 'none';
        notificationStatus = 'skipped';
      }
    }

    if (body.type === 'reminder' || sendWhatsapp) {
      if (sent) {
        sentAt = new Date();
        notificationStatus = 'sent';
      } else {
        notificationStatus = 'failed';
      }
    }

    const [notification] = await db
      .insert(notifications)
      .values({
        userId: user.id,
        receivableId: body.receivableId,
        kind: body.type === 'reminder' ? 'reminder' : 'pix_charge',
        channel: notificationChannel,
        status: notificationStatus,
        recipient: row.clientPhone,
        payload: JSON.stringify({
          type: body.type,
          amount: row.receivable.amount,
          dueDate: row.receivable.dueDate,
          description: row.receivable.description,
          sendWhatsappRequested: sendWhatsapp,
          pixPayload,
        }),
        error: sendError,
        sentAt,
      })
      .returning();

    const responseData = mapCommunicationRow({
      notification,
      receivableDescription: row.receivable.description,
      receivableAmount: row.receivable.amount,
      clientName: row.clientName,
    });

    if (sendError) {
      return res.status(502).json({
        success: false,
        error: sendError,
        data: responseData,
      });
    }

    res.json({
      success: true,
      data: {
        ...responseData,
        whatsappSent: sent,
      },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Create cobranca event error:', error);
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

    const conditions = [eq(notifications.userId, user.id)];
    if (req.query.receivableId) {
      conditions.push(eq(notifications.receivableId, req.query.receivableId as string));
    }

    const statusFilter = normalizeCommunicationStatusInput(req.query.status as string | undefined);
    if (statusFilter === false) {
      return res.status(400).json({ success: false, error: 'Invalid status filter' });
    }
    if (statusFilter) {
      conditions.push(eq(notifications.status, statusFilter));
    }

    const result = await db
      .select({
        notification: notifications,
        receivableDescription: receivables.description,
        receivableAmount: receivables.amount,
        clientName: clients.name,
      })
      .from(notifications)
      .leftJoin(receivables, eq(notifications.receivableId, receivables.id))
      .leftJoin(clients, eq(receivables.clientId, clients.id))
      .where(and(...conditions))
      .orderBy(notifications.createdAt);

    res.json({ success: true, data: result.map(mapCommunicationRow) });
  } catch (error) {
    console.error('List cobranca events error:', error);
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
        notification: notifications,
        receivableDescription: receivables.description,
        receivableAmount: receivables.amount,
        clientName: clients.name,
      })
      .from(notifications)
      .leftJoin(receivables, eq(notifications.receivableId, receivables.id))
      .leftJoin(clients, eq(receivables.clientId, clients.id))
      .where(and(eq(notifications.id, id), eq(notifications.userId, user.id)))
      .limit(1);

    if (!result[0]) return res.status(404).json({ success: false, error: 'Communication event not found' });
    res.json({ success: true, data: mapCommunicationRow(result[0]) });
  } catch (error) {
    console.error('Get cobranca event error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

const updateCobrancaSchema = z.object({
  phone: z.string().min(1),
  status: z.enum(['pending', 'queued', 'sent', 'paid', 'failed', 'skipped']).optional(),
  notes: z.string().optional(),
});

export async function handleUpdateCobranca(req: Request, res: Response) {
  try {
    const id = req.params.id as string;
    const body = updateCobrancaSchema.parse(req.body);
    const user = await resolveUser(body.phone);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    const existingRows = await db
      .select({
        notification: notifications,
        receivableDescription: receivables.description,
        receivableAmount: receivables.amount,
        clientName: clients.name,
      })
      .from(notifications)
      .leftJoin(receivables, eq(notifications.receivableId, receivables.id))
      .leftJoin(clients, eq(receivables.clientId, clients.id))
      .where(and(eq(notifications.id, id), eq(notifications.userId, user.id)))
      .limit(1);

    const existing = existingRows[0];
    if (!existing) return res.status(404).json({ success: false, error: 'Communication event not found' });

    const updates: Record<string, unknown> = { updatedAt: new Date() };

    if (body.status) {
      const normalizedStatus = normalizeCommunicationStatusInput(body.status);
      if (!normalizedStatus) {
        return res.status(400).json({ success: false, error: 'Invalid status value' });
      }
      updates.status = normalizedStatus;
      if (normalizedStatus === 'sent' && !existing.notification.sentAt) {
        updates.sentAt = new Date();
      }
    }

    if (body.notes !== undefined) {
      const payload = parsePayload(existing.notification.payload);
      payload.notes = body.notes;
      updates.payload = JSON.stringify(payload);
    }

    const [updated] = await db
      .update(notifications)
      .set(updates)
      .where(eq(notifications.id, id))
      .returning();

    res.json({
      success: true,
      data: mapCommunicationRow({
        notification: updated,
        receivableDescription: existing.receivableDescription,
        receivableAmount: existing.receivableAmount,
        clientName: existing.clientName,
      }),
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Update cobranca event error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

function normalizeCommunicationStatusInput(value: string | undefined): CommunicationStatus | false | undefined {
  if (!value) {
    return undefined;
  }
  switch (value) {
    case 'queued':
    case 'sent':
    case 'failed':
    case 'skipped':
      return value;
    case 'pending':
      return 'queued';
    case 'paid':
      return 'sent';
    default:
      return false;
  }
}

function mapCommunicationRow(row: CommunicationRow) {
  const payload = parsePayload(row.notification.payload);
  const type = row.notification.kind === 'pix_charge' ? 'pix_link' : 'reminder';

  return {
    id: row.notification.id,
    userId: row.notification.userId,
    receivableId: row.notification.receivableId,
    type,
    status: row.notification.status,
    channel: row.notification.channel,
    sentAt: row.notification.sentAt,
    paidAt: null,
    pixPayload: typeof payload.pixPayload === 'string' ? payload.pixPayload : null,
    notes: typeof payload.notes === 'string' ? payload.notes : null,
    recipient: row.notification.recipient,
    error: row.notification.error,
    createdAt: row.notification.createdAt,
    updatedAt: row.notification.updatedAt,
    receivableDescription: row.receivableDescription,
    receivableAmount: row.receivableAmount,
    clientName: row.clientName,
    notificationId: row.notification.id,
  };
}

function parsePayload(payload: string | null): Record<string, unknown> {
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
