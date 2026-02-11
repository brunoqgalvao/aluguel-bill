import { and, eq, ilike } from 'drizzle-orm';
import { db } from '../../db/index.js';
import { clients, receivables, cobrancas, type User } from '../../db/schema.js';
import { sendCobrancaTemplate } from '../zap-gateway.js';

export interface ToolResult {
  success: boolean;
  data?: unknown;
  error?: string;
}

export async function executeTool(
  toolName: string,
  input: Record<string, unknown>,
  user: User
): Promise<ToolResult> {
  try {
    switch (toolName) {
      case 'create_client':
        return await handleCreateClient(input, user);
      case 'list_clients':
        return await handleListClients(input, user);
      case 'get_client':
        return await handleGetClient(input, user);
      case 'update_client':
        return await handleUpdateClient(input, user);
      case 'create_receivable':
        return await handleCreateReceivable(input, user);
      case 'list_receivables':
        return await handleListReceivables(input, user);
      case 'update_receivable':
        return await handleUpdateReceivable(input, user);
      case 'create_cobranca':
        return await handleCreateCobranca(input, user);
      case 'list_cobrancas':
        return await handleListCobrancas(input, user);
      default:
        return { success: false, error: `Unknown tool: ${toolName}` };
    }
  } catch (err) {
    console.error(`[ToolExecutor] Error in ${toolName}:`, err);
    return { success: false, error: `Tool execution failed: ${String(err)}` };
  }
}

// --- Client handlers ---

async function handleCreateClient(input: Record<string, unknown>, user: User): Promise<ToolResult> {
  const [created] = await db
    .insert(clients)
    .values({
      userId: user.id,
      name: input.name as string,
      phone: (input.phone as string) || null,
      email: (input.email as string) || null,
      cpfCnpj: (input.cpf_cnpj as string) || null,
    })
    .returning();

  return { success: true, data: created };
}

async function handleListClients(input: Record<string, unknown>, user: User): Promise<ToolResult> {
  const search = input.search as string | undefined;

  const conditions = [eq(clients.userId, user.id)];
  if (search) {
    conditions.push(ilike(clients.name, `%${search}%`));
  }

  const result = await db
    .select()
    .from(clients)
    .where(and(...conditions))
    .orderBy(clients.name);

  return { success: true, data: result };
}

async function handleGetClient(input: Record<string, unknown>, user: User): Promise<ToolResult> {
  const result = await db
    .select()
    .from(clients)
    .where(and(eq(clients.id, input.client_id as string), eq(clients.userId, user.id)))
    .limit(1);

  if (!result[0]) {
    return { success: false, error: 'Cliente nao encontrado' };
  }

  return { success: true, data: result[0] };
}

async function handleUpdateClient(input: Record<string, unknown>, user: User): Promise<ToolResult> {
  const clientId = normalizeStringInput(input.client_id);
  const clientName = normalizeStringInput(input.client_name);

  let targetClient: typeof clients.$inferSelect | null = null;

  if (clientId) {
    const result = await db
      .select()
      .from(clients)
      .where(and(eq(clients.id, clientId), eq(clients.userId, user.id)))
      .limit(1);
    targetClient = result[0] ?? null;
  } else if (clientName) {
    const matches = await db
      .select()
      .from(clients)
      .where(and(eq(clients.userId, user.id), ilike(clients.name, `%${clientName}%`)))
      .orderBy(clients.name)
      .limit(5);

    if (matches.length === 0) {
      return { success: false, error: `Nenhum cliente encontrado para "${clientName}".` };
    }

    if (matches.length > 1) {
      return {
        success: false,
        error: `Encontrei mais de um cliente com esse nome (${matches.map((c) => c.name).join(', ')}). Informe o nome completo ou client_id.`,
      };
    }

    targetClient = matches[0];
  } else {
    const userClients = await db
      .select()
      .from(clients)
      .where(eq(clients.userId, user.id))
      .orderBy(clients.name)
      .limit(2);

    if (userClients.length === 0) {
      return { success: false, error: 'Voce nao tem clientes cadastrados ainda.' };
    }

    if (userClients.length > 1) {
      return { success: false, error: 'Informe qual cliente deseja atualizar (nome ou client_id).' };
    }

    targetClient = userClients[0];
  }

  if (!targetClient) {
    return { success: false, error: 'Cliente nao encontrado.' };
  }

  const updates: Record<string, unknown> = { updatedAt: new Date() };
  let hasChanges = false;

  if (hasOwnInput(input, 'name')) {
    const normalizedName = normalizeStringInput(input.name);
    if (!normalizedName) {
      return { success: false, error: 'Nome do cliente nao pode ficar vazio.' };
    }
    updates.name = normalizedName;
    hasChanges = true;
  }
  if (hasOwnInput(input, 'phone')) {
    updates.phone = normalizeNullableInput(input.phone);
    hasChanges = true;
  }
  if (hasOwnInput(input, 'email')) {
    updates.email = normalizeNullableInput(input.email);
    hasChanges = true;
  }
  if (hasOwnInput(input, 'cpf_cnpj')) {
    updates.cpfCnpj = normalizeNullableInput(input.cpf_cnpj);
    hasChanges = true;
  }
  if (hasOwnInput(input, 'notes')) {
    updates.notes = normalizeNullableInput(input.notes);
    hasChanges = true;
  }

  if (!hasChanges) {
    return { success: false, error: 'Nenhum campo para atualizar foi informado.' };
  }

  const [updated] = await db
    .update(clients)
    .set(updates)
    .where(and(eq(clients.id, targetClient.id), eq(clients.userId, user.id)))
    .returning();

  return { success: true, data: updated };
}

// --- Receivable handlers ---

async function handleCreateReceivable(input: Record<string, unknown>, user: User): Promise<ToolResult> {
  let clientId = input.client_id as string | undefined;

  // Auto-find or auto-create client by name
  if (!clientId && input.client_name) {
    const existing = await db
      .select()
      .from(clients)
      .where(and(eq(clients.userId, user.id), ilike(clients.name, input.client_name as string)))
      .limit(1);

    if (existing[0]) {
      clientId = existing[0].id;
    } else {
      const [created] = await db
        .insert(clients)
        .values({
          userId: user.id,
          name: input.client_name as string,
        })
        .returning();
      clientId = created.id;
    }
  }

  if (!clientId) {
    return { success: false, error: 'client_id ou client_name e obrigatorio' };
  }

  const [created] = await db
    .insert(receivables)
    .values({
      userId: user.id,
      clientId,
      description: input.description as string,
      amount: String(input.amount),
      dueDate: input.due_date as string,
      notes: (input.notes as string) || null,
    })
    .returning();

  // Fetch client name for the response
  const client = await db.select().from(clients).where(eq(clients.id, clientId)).limit(1);

  return {
    success: true,
    data: {
      ...created,
      clientName: client[0]?.name ?? 'Desconhecido',
    },
  };
}

async function handleListReceivables(input: Record<string, unknown>, user: User): Promise<ToolResult> {
  const conditions = [eq(receivables.userId, user.id)];

  if (input.status) {
    conditions.push(eq(receivables.status, input.status as any));
  }
  if (input.client_id) {
    conditions.push(eq(receivables.clientId, input.client_id as string));
  }

  const result = await db
    .select({
      id: receivables.id,
      description: receivables.description,
      amount: receivables.amount,
      dueDate: receivables.dueDate,
      status: receivables.status,
      clientName: clients.name,
      clientId: receivables.clientId,
      createdAt: receivables.createdAt,
    })
    .from(receivables)
    .leftJoin(clients, eq(receivables.clientId, clients.id))
    .where(and(...conditions))
    .orderBy(receivables.dueDate);

  return { success: true, data: result };
}

async function handleUpdateReceivable(input: Record<string, unknown>, user: User): Promise<ToolResult> {
  // Verify ownership
  const existing = await db
    .select()
    .from(receivables)
    .where(and(eq(receivables.id, input.receivable_id as string), eq(receivables.userId, user.id)))
    .limit(1);

  if (!existing[0]) {
    return { success: false, error: 'Recebivel nao encontrado' };
  }

  const updates: Record<string, unknown> = { updatedAt: new Date() };

  if (input.status) updates.status = input.status;
  if (input.description) updates.description = input.description;
  if (input.amount) updates.amount = String(input.amount);
  if (input.due_date) updates.dueDate = input.due_date;

  // Auto-set paidAt when marking as paid
  if (input.status === 'paid' && !existing[0].paidAt) {
    updates.paidAt = new Date();
  }

  const [updated] = await db
    .update(receivables)
    .set(updates)
    .where(eq(receivables.id, input.receivable_id as string))
    .returning();

  return { success: true, data: updated };
}

// --- Cobranca handlers ---

async function handleCreateCobranca(input: Record<string, unknown>, user: User): Promise<ToolResult> {
  const receivableId = input.receivable_id as string;
  const type = input.type as 'reminder' | 'pix_link';

  // Fetch receivable + client (including opt-out status)
  const receivableRows = await db
    .select({
      receivable: receivables,
      clientName: clients.name,
      clientPhone: clients.phone,
      clientOptOut: clients.cobrancaOptOut,
    })
    .from(receivables)
    .leftJoin(clients, eq(receivables.clientId, clients.id))
    .where(and(eq(receivables.id, receivableId), eq(receivables.userId, user.id)))
    .limit(1);

  const row = receivableRows[0];
  if (!row) {
    return { success: false, error: 'Recebivel nao encontrado' };
  }

  // Check opt-out before sending anything
  if (row.clientOptOut) {
    return { success: false, error: `Cliente "${row.clientName}" optou por nao receber cobrancas (opt-out). Nao e possivel enviar.` };
  }

  let pixPayload: string | null = null;
  let sentAt: Date | null = null;
  let status: 'pending' | 'sent' = 'pending';

  if (type === 'reminder') {
    if (!row.clientPhone) {
      return { success: false, error: `Cliente "${row.clientName}" nao tem telefone cadastrado. Adicione o telefone primeiro.` };
    }

    const amount = parseFloat(row.receivable.amount);
    const formattedAmount = amount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    const userName = user.name || 'seu credor';

    // Format due date as DD/MM/YYYY
    const [year, month, day] = row.receivable.dueDate.split('-');
    const formattedDate = `${day}/${month}/${year}`;

    const sent = await sendCobrancaTemplate(
      row.clientPhone,
      row.clientName ?? 'Cliente',
      userName,
      formattedAmount,
      row.receivable.description,
      formattedDate,
    );

    if (!sent) {
      return { success: false, error: 'Falha ao enviar template de cobranca. Verifique se o template esta aprovado na Meta.' };
    }

    sentAt = new Date();
    status = 'sent';
  }

  if (type === 'pix_link') {
    if (!user.pixKey) {
      return { success: false, error: 'Voce nao tem chave PIX cadastrada. Atualize seu perfil primeiro.' };
    }
    // Generate static PIX payload (simplified — real implementation would use BR Code standard)
    pixPayload = `PIX:${user.pixKey}|VALOR:${row.receivable.amount}|DESC:${row.receivable.description}`;
    status = 'sent';
    sentAt = new Date();
  }

  const [created] = await db
    .insert(cobrancas)
    .values({
      userId: user.id,
      receivableId,
      type,
      status,
      sentAt,
      pixPayload,
    })
    .returning();

  return {
    success: true,
    data: {
      ...created,
      clientName: row.clientName,
      receivableDescription: row.receivable.description,
      receivableAmount: row.receivable.amount,
    },
  };
}

async function handleListCobrancas(input: Record<string, unknown>, user: User): Promise<ToolResult> {
  const conditions = [eq(cobrancas.userId, user.id)];

  if (input.receivable_id) {
    conditions.push(eq(cobrancas.receivableId, input.receivable_id as string));
  }
  if (input.status) {
    conditions.push(eq(cobrancas.status, input.status as any));
  }

  const result = await db
    .select({
      id: cobrancas.id,
      type: cobrancas.type,
      status: cobrancas.status,
      sentAt: cobrancas.sentAt,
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

  return { success: true, data: result };
}

function hasOwnInput(input: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(input, key);
}

function normalizeStringInput(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'bigint') {
    return null;
  }

  const trimmed = String(value).trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeNullableInput(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'bigint') {
    return null;
  }

  const trimmed = String(value).trim();
  return trimmed.length > 0 ? trimmed : null;
}
