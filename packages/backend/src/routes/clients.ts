import { Request, Response } from 'express';
import { and, eq, ilike } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.js';
import { clients, users } from '../db/schema.js';

async function resolveUser(phone: string) {
  const result = await db.select().from(users).where(eq(users.phone, phone)).limit(1);
  return result[0] ?? null;
}

const createClientSchema = z.object({
  phone: z.string().min(1),
  name: z.string().min(1),
  clientPhone: z.string().optional(),
  email: z.string().email().optional(),
  cpfCnpj: z.string().optional(),
  notes: z.string().optional(),
});

export async function handleCreateClient(req: Request, res: Response) {
  try {
    const body = createClientSchema.parse(req.body);
    const user = await resolveUser(body.phone);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    const [created] = await db.insert(clients).values({
      userId: user.id,
      name: body.name,
      phone: body.clientPhone || null,
      email: body.email || null,
      cpfCnpj: body.cpfCnpj || null,
      notes: body.notes || null,
    }).returning();

    res.json({ success: true, data: created });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Create client error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleListClients(req: Request, res: Response) {
  try {
    const phone = req.query.phone as string;
    if (!phone) return res.status(400).json({ success: false, error: 'phone query param required' });

    const user = await resolveUser(phone);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    const search = req.query.search as string | undefined;
    const conditions = [eq(clients.userId, user.id)];
    if (search) conditions.push(ilike(clients.name, `%${search}%`));

    const result = await db.select().from(clients).where(and(...conditions)).orderBy(clients.name);
    res.json({ success: true, data: result });
  } catch (error) {
    console.error('List clients error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleGetClient(req: Request, res: Response) {
  try {
    const id = req.params.id as string;
    const phone = req.query.phone as string;
    if (!phone) return res.status(400).json({ success: false, error: 'phone query param required' });

    const user = await resolveUser(phone);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    const result = await db.select().from(clients)
      .where(and(eq(clients.id, id), eq(clients.userId, user.id)))
      .limit(1);

    if (!result[0]) return res.status(404).json({ success: false, error: 'Client not found' });
    res.json({ success: true, data: result[0] });
  } catch (error) {
    console.error('Get client error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

const updateClientSchema = z.object({
  phone: z.string().min(1),
  name: z.string().optional(),
  clientPhone: z.string().optional(),
  email: z.string().email().optional(),
  cpfCnpj: z.string().optional(),
  notes: z.string().optional(),
});

export async function handleUpdateClient(req: Request, res: Response) {
  try {
    const id = req.params.id as string;
    const body = updateClientSchema.parse(req.body);
    const user = await resolveUser(body.phone);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    const existing = await db.select().from(clients)
      .where(and(eq(clients.id, id), eq(clients.userId, user.id)))
      .limit(1);
    if (!existing[0]) return res.status(404).json({ success: false, error: 'Client not found' });

    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (body.name) updates.name = body.name;
    if (body.clientPhone !== undefined) updates.phone = body.clientPhone;
    if (body.email !== undefined) updates.email = body.email;
    if (body.cpfCnpj !== undefined) updates.cpfCnpj = body.cpfCnpj;
    if (body.notes !== undefined) updates.notes = body.notes;

    const [updated] = await db.update(clients).set(updates).where(eq(clients.id, id)).returning();
    res.json({ success: true, data: updated });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }
    console.error('Update client error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleDeleteClient(req: Request, res: Response) {
  try {
    const id = req.params.id as string;
    const phone = req.query.phone as string;
    if (!phone) return res.status(400).json({ success: false, error: 'phone query param required' });

    const user = await resolveUser(phone);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    const existing = await db.select().from(clients)
      .where(and(eq(clients.id, id), eq(clients.userId, user.id)))
      .limit(1);
    if (!existing[0]) return res.status(404).json({ success: false, error: 'Client not found' });

    await db.delete(clients).where(eq(clients.id, id));
    res.json({ success: true });
  } catch (error) {
    console.error('Delete client error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
}
