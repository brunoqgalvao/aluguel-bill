import { and, eq, ilike, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { db } from '../../db/index.js';
import { clients, contracts, payables, receivables, notifications, type User } from '../../db/schema.js';
import { sendCobrancaTemplate, sendPixCobrancaTemplate, sendWhatsAppText } from '../zap-gateway.js';
import { nfseConfig } from '../../modules/nfse/config.js';
import {
  cancelInvoiceForUser,
  getCertificateByUserId,
  getInvoiceByIdForUser,
  issueInvoiceForUser,
  listInvoicesForUser,
  saveCertificateForUser,
} from '../../modules/nfse/service.js';
import { sendNfseCertificateFlow, sendNfseIssueFlow } from '../../modules/nfse/whatsapp-flow.js';

type DueRule = 'day_of_month' | 'last_day' | 'last_business_day';

const DEFAULT_RECURRING_OCCURRENCES = 6;
const DEFAULT_INDEFINITE_SEED_MONTHS = 120;
const MAX_RECURRING_MONTHS = 240;

type ContractRow = typeof contracts.$inferSelect;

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
      case 'create_contract':
        return await handleCreateContract(input, user);
      case 'list_contracts':
        return await handleListContracts(input, user);
      case 'create_contract_installments':
        return await handleCreateContractInstallments(input, user);
      case 'cancel_contract_series':
        return await handleCancelContractSeries(input, user);
      case 'create_receivable':
        return await handleCreateReceivable(input, user);
      case 'create_recurring_receivables':
        return await handleCreateRecurringReceivables(input, user);
      case 'list_receivables':
        return await handleListReceivables(input, user);
      case 'update_receivable':
        return await handleUpdateReceivable(input, user);
      case 'create_payable':
        return await handleCreatePayable(input, user);
      case 'list_payables':
        return await handleListPayables(input, user);
      case 'update_payable':
        return await handleUpdatePayable(input, user);
      case 'send_payable_reminder':
        return await handleSendPayableReminder(input, user);
      case 'create_cobranca':
        return await handleCreateCobranca(input, user);
      case 'list_cobrancas':
        return await handleListCobrancas(input, user);
      case 'nfse_certificate_status':
        return await handleNfseCertificateStatus(input, user);
      case 'nfse_upload_certificate':
        return await handleNfseUploadCertificate(input, user);
      case 'nfse_issue_invoice':
        return await handleNfseIssueInvoice(input, user);
      case 'nfse_cancel_invoice':
        return await handleNfseCancelInvoice(input, user);
      case 'nfse_list_invoices':
        return await handleNfseListInvoices(input, user);
      case 'nfse_get_invoice':
        return await handleNfseGetInvoice(input, user);
      case 'nfse_send_certificate_flow':
        return await handleNfseSendCertificateFlow(user);
      case 'nfse_send_issue_flow':
        return await handleNfseSendIssueFlow(user);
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

  return {
    success: true,
    data: {
      ...created,
      warning: created.phone
        ? null
        : 'Cliente criado sem telefone. Sem WhatsApp/telefone nao sera possivel enviar lembretes e cobrancas automaticamente.',
    },
  };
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

// --- Contract handlers ---

async function handleCreateContract(input: Record<string, unknown>, user: User): Promise<ToolResult> {
  const clientResolution = await resolveClientForContractInput(input, user);
  if (!clientResolution.success) {
    return { success: false, error: clientResolution.error };
  }

  const clientId = clientResolution.clientId;
  const clientName = clientResolution.clientName;
  const contractType = normalizeContractTypeInput(input.contract_type) ?? 'custom';
  const status = normalizeContractStatusInput(input.status) ?? 'active';
  const amount = normalizeNonNegativeNumberInput(input.amount) ?? 0;
  const startDate = normalizeDateInput(input.start_date) ?? todayIsoDate();
  const endDate = normalizeDateInput(input.end_date);
  const title =
    normalizeStringInput(input.title) ??
    (clientName ? `Contrato ${clientName}` : 'Contrato');
  const description = normalizeNullableInput(input.description);
  const notes = normalizeNullableInput(input.notes);

  try {
    const [created] = await db
      .insert(contracts)
      .values({
        userId: user.id,
        clientId,
        title,
        description,
        amount: toMoneyString(amount),
        startDate,
        endDate,
        status,
        notes: appendContractKindTag(notes, contractType),
      })
      .returning();

    return { success: true, data: created };
  } catch (error) {
    if (!isContractsTableMissingError(error)) {
      throw error;
    }

    return {
      success: true,
      data: buildVirtualContract({
        id: randomUUID(),
        userId: user.id,
        clientId,
        title,
        description,
        amount: toMoneyString(amount),
        startDate,
        endDate,
        status,
        notes: appendContractKindTag(notes, contractType),
      }),
    };
  }
}

async function handleListContracts(input: Record<string, unknown>, user: User): Promise<ToolResult> {
  const conditions = [eq(contracts.userId, user.id)];

  if (input.client_id) {
    conditions.push(eq(contracts.clientId, String(input.client_id)));
  }

  const status = normalizeContractStatusInput(input.status);
  if (status) {
    conditions.push(eq(contracts.status, status));
  }

  const search = normalizeStringInput(input.search);
  if (search) {
    conditions.push(ilike(contracts.title, `%${search}%`));
  }

  try {
    const result = await db
      .select({
        id: contracts.id,
        clientId: contracts.clientId,
        clientName: clients.name,
        title: contracts.title,
        description: contracts.description,
        amount: contracts.amount,
        startDate: contracts.startDate,
        endDate: contracts.endDate,
        status: contracts.status,
        notes: contracts.notes,
        createdAt: contracts.createdAt,
        updatedAt: contracts.updatedAt,
      })
      .from(contracts)
      .leftJoin(clients, eq(contracts.clientId, clients.id))
      .where(and(...conditions))
      .orderBy(contracts.updatedAt);

    return { success: true, data: result };
  } catch (error) {
    if (!isContractsTableMissingError(error)) {
      throw error;
    }
    return { success: true, data: await listVirtualContracts(input, user) };
  }
}

async function handleCreateContractInstallments(input: Record<string, unknown>, user: User): Promise<ToolResult> {
  const amount = normalizePositiveNumberInput(input.amount);
  if (amount === null) {
    return { success: false, error: 'Valor de parcela invalido' };
  }

  const rawDueDates = Array.isArray(input.due_dates) ? input.due_dates : [];
  if (rawDueDates.length === 0) {
    return { success: false, error: 'Informe due_dates com pelo menos uma data.' };
  }

  const dueDates = rawDueDates
    .map((value) => normalizeDateInput(value))
    .filter((value): value is string => Boolean(value));
  if (dueDates.length !== rawDueDates.length) {
    return { success: false, error: 'Todas as datas em due_dates devem estar no formato YYYY-MM-DD valido.' };
  }

  const contractResolution = await ensureInstallmentsContract(input, user, amount);
  if (!contractResolution.success) {
    return { success: false, error: contractResolution.error };
  }
  const { contract, clientName } = contractResolution;

  if (!contract.clientId) {
    return { success: false, error: 'Contrato sem cliente associado. Informe um contrato com cliente.' };
  }
  const clientRecord = await db
    .select({ phone: clients.phone })
    .from(clients)
    .where(and(eq(clients.id, contract.clientId), eq(clients.userId, user.id)))
    .limit(1);
  const clientPhone = clientRecord[0]?.phone ?? null;

  const description =
    normalizeStringInput(input.description) ??
    `Parcela - ${contract.title}`;
  const notes = normalizeNullableInput(input.notes);
  const notificationPreference = normalizeNotificationPreferenceInput(input.notification_policy) ?? 'manual_only';
  const amountKey = toMoneyString(amount);

  const existingRows = await db
    .select({
      dueDate: receivables.dueDate,
      amount: receivables.amount,
      description: receivables.description,
    })
    .from(receivables)
    .where(and(
      eq(receivables.userId, user.id),
      ilike(receivables.notes, `%${contractTag(contract.id)}%`)
    ));

  const existingKeys = new Set(
    existingRows.map((row) => `${row.dueDate}|${toMoneyString(parseFloat(row.amount))}|${row.description}`)
  );

  const valuesToInsert = dueDates
    .filter((dueDate) => !existingKeys.has(`${dueDate}|${amountKey}|${description}`))
    .map((dueDate) => ({
      userId: user.id,
      clientId: contract.clientId!,
      description,
      amount: amountKey,
      dueDate,
      notificationPreference,
      notes: attachContractTagToNotes(notes, contract.id),
    }));

  if (valuesToInsert.length > 0) {
    await db.insert(receivables).values(valuesToInsert);
  }

  const skippedExistingCount = dueDates.length - valuesToInsert.length;
  return {
    success: true,
    data: {
      contractId: contract.id,
      contractTitle: contract.title,
      clientId: contract.clientId,
      clientName,
      createdCount: valuesToInsert.length,
      skippedExistingCount,
      amount: amountKey,
      notificationPreference,
      dueDates,
      totalCreatedAmount: toMoneyString(valuesToInsert.length * amount),
      warning: clientPhone
        ? null
        : `Cliente "${clientName ?? 'selecionado'}" esta sem telefone. Sem WhatsApp/telefone nao sera possivel enviar lembretes e cobrancas automaticamente.`,
    },
  };
}

async function handleCancelContractSeries(input: Record<string, unknown>, user: User): Promise<ToolResult> {
  const contractResolution = await resolveContractForSeries(input, user);
  if (!contractResolution.success) {
    return { success: false, error: contractResolution.error };
  }
  const contract = contractResolution.contract;

  const includePaid = normalizeBooleanInput(input.include_paid) === true;
  const cancellableStatuses: Array<typeof receivables.$inferSelect['status']> = includePaid
    ? ['pending', 'overdue', 'paid'] as const
    : ['pending', 'overdue'] as const;

  const rowsToCancel = await db
    .select({
      id: receivables.id,
    })
    .from(receivables)
    .where(and(
      eq(receivables.userId, user.id),
      ilike(receivables.notes, `%${contractTag(contract.id)}%`),
      inArray(receivables.status, cancellableStatuses)
    ));

  if (rowsToCancel.length > 0) {
    const receivableIds = rowsToCancel.map((row) => row.id);
    await db
      .update(receivables)
      .set({
        status: 'cancelled',
        updatedAt: new Date(),
      })
      .where(inArray(receivables.id, receivableIds));
  }

  try {
    await db
      .update(contracts)
      .set({
        status: 'cancelled',
        updatedAt: new Date(),
      })
      .where(eq(contracts.id, contract.id));
  } catch (error) {
    if (!isContractsTableMissingError(error)) {
      throw error;
    }
  }

  return {
    success: true,
    data: {
      contractId: contract.id,
      contractTitle: contract.title,
      cancelledReceivables: rowsToCancel.length,
      includePaid,
    },
  };
}

// --- Receivable handlers ---

async function handleCreateReceivable(input: Record<string, unknown>, user: User): Promise<ToolResult> {
  const clientResolution = await resolveClientForWrite(input, user);
  if (!clientResolution.success) {
    return { success: false, error: clientResolution.error };
  }
  const { clientId, clientName, clientPhone } = clientResolution;

  const description = normalizeStringInput(input.description);
  if (!description) {
    return { success: false, error: 'Descricao e obrigatoria' };
  }

  const amount = normalizePositiveNumberInput(input.amount);
  if (amount === null) {
    return { success: false, error: 'Valor invalido' };
  }

  const dueDate = normalizeDateInput(input.due_date);
  if (!dueDate) {
    return { success: false, error: 'Data de vencimento invalida (use YYYY-MM-DD)' };
  }
  const notificationPreference = normalizeNotificationPreferenceInput(input.notification_policy) ?? 'manual_only';

  const contractResolution = await ensureSingletonContractForReceivable(input, user, {
    clientId,
    clientName,
    description,
    amount,
    dueDate,
  });
  if (!contractResolution.success) {
    return { success: false, error: contractResolution.error };
  }

  const [created] = await db
    .insert(receivables)
    .values({
      userId: user.id,
      clientId,
      description,
      amount: amount.toFixed(2),
      dueDate,
      notificationPreference,
      notes: attachContractTagToNotes(normalizeNullableInput(input.notes), contractResolution.contract.id),
    })
    .returning();

  return {
    success: true,
    data: {
      ...created,
      clientName,
      contractId: contractResolution.contract.id,
      contractTitle: contractResolution.contract.title,
      notificationPreference,
      warning: clientPhone
        ? null
        : `Cliente "${clientName}" esta sem telefone. Sem WhatsApp/telefone nao sera possivel enviar lembretes e cobrancas automaticamente.`,
    },
  };
}

async function handleCreateRecurringReceivables(input: Record<string, unknown>, user: User): Promise<ToolResult> {
  const clientResolution = await resolveClientForWrite(input, user);
  if (!clientResolution.success) {
    return { success: false, error: clientResolution.error };
  }
  const { clientId, clientName, clientPhone } = clientResolution;

  const description = normalizeStringInput(input.description);
  if (!description) {
    return { success: false, error: 'Descricao e obrigatoria para recorrencia' };
  }

  const amount = normalizePositiveNumberInput(input.amount);
  if (amount === null) {
    return { success: false, error: 'Valor invalido para recorrencia' };
  }
  const notificationPreference = normalizeNotificationPreferenceInput(input.notification_policy) ?? 'manual_only';

  const startMonth = parseStartMonth(input.start_month) ?? getCurrentYearMonth();
  const dueRule = normalizeDueRule(input.due_rule, input.due_day);
  const dueDay = dueRule === 'day_of_month' ? normalizeDayOfMonth(input.due_day) : null;

  if (dueRule === 'day_of_month' && dueDay === null) {
    return { success: false, error: 'Para due_rule=day_of_month, informe due_day entre 1 e 31.' };
  }

  const indefinite = normalizeBooleanInput(input.indefinite) === true;
  const requestedOccurrences = normalizePositiveIntegerInput(input.occurrences);
  const requestedSeedMonths = normalizePositiveIntegerInput(input.seed_months);

  const monthsToGenerate = indefinite
    ? clampInteger(requestedSeedMonths ?? DEFAULT_INDEFINITE_SEED_MONTHS, 1, MAX_RECURRING_MONTHS)
    : clampInteger(requestedOccurrences ?? DEFAULT_RECURRING_OCCURRENCES, 1, MAX_RECURRING_MONTHS);

  const contractResolution = await ensureRecurringContract(input, user, {
    clientId,
    clientName,
    description,
    amount,
    startMonth,
    dueRule,
    dueDay,
    indefinite,
    monthsToGenerate,
  });
  if (!contractResolution.success) {
    return { success: false, error: contractResolution.error };
  }
  const contract = contractResolution.contract;

  const dueDates: string[] = [];
  for (let i = 0; i < monthsToGenerate; i += 1) {
    const target = addMonthsToYearMonth(startMonth.year, startMonth.month, i);
    const date = buildMonthlyDueDate(target.year, target.month, dueRule, dueDay);
    dueDates.push(date);
  }

  const existingRows = await db
    .select({
      dueDate: receivables.dueDate,
      amount: receivables.amount,
    })
    .from(receivables)
    .where(and(
      eq(receivables.userId, user.id),
      ilike(receivables.notes, `%${contractTag(contract.id)}%`)
    ));

  const existingKeys = new Set(existingRows.map((row) => `${row.dueDate}|${toMoneyString(parseFloat(row.amount))}`));
  const amountKey = toMoneyString(amount);

  const valuesToInsert = dueDates
    .filter((dueDate) => !existingKeys.has(`${dueDate}|${amountKey}`))
    .map((dueDate) => ({
      userId: user.id,
      clientId,
      description,
      amount: amountKey,
      dueDate,
      notificationPreference,
      notes: attachContractTagToNotes(normalizeNullableInput(input.notes), contract.id),
    }));

  if (valuesToInsert.length > 0) {
    await db.insert(receivables).values(valuesToInsert);
  }

  const skippedExistingCount = dueDates.length - valuesToInsert.length;
  const totalCreatedAmount = valuesToInsert.length * amount;
  const startMonthString = `${String(startMonth.year).padStart(4, '0')}-${String(startMonth.month).padStart(2, '0')}`;

  return {
    success: true,
    data: {
      clientId,
      clientName,
      contractId: contract.id,
      contractTitle: contract.title,
      description,
      amount: amountKey,
      notificationPreference,
      recurrence: {
        frequency: 'monthly',
        dueRule,
        dueDay,
        startMonth: startMonthString,
        indefinite,
        monthsGenerated: monthsToGenerate,
        occurrences: indefinite ? null : monthsToGenerate,
      },
      createdCount: valuesToInsert.length,
      skippedExistingCount,
      totalCreatedAmount: toMoneyString(totalCreatedAmount),
      firstDueDate: dueDates[0] ?? null,
      lastDueDate: dueDates[dueDates.length - 1] ?? null,
      warning: clientPhone
        ? null
        : `Cliente "${clientName}" esta sem telefone. Sem WhatsApp/telefone nao sera possivel enviar lembretes e cobrancas automaticamente.`,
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
  if (input.contract_id) {
    conditions.push(ilike(receivables.notes, `%${contractTag(String(input.contract_id))}%`));
  }

  const result = await db
    .select({
      id: receivables.id,
      description: receivables.description,
      amount: receivables.amount,
      dueDate: receivables.dueDate,
      status: receivables.status,
      notificationPreference: receivables.notificationPreference,
      clientName: clients.name,
      clientId: receivables.clientId,
      notes: receivables.notes,
      createdAt: receivables.createdAt,
    })
    .from(receivables)
    .leftJoin(clients, eq(receivables.clientId, clients.id))
    .where(and(...conditions))
    .orderBy(receivables.dueDate);

  const contractIds = Array.from(
    new Set(
      result
        .map((row) => extractContractIdFromNotes(row.notes))
        .filter((value): value is string => Boolean(value))
    )
  );
  const contractsById = await loadContractsByIds(contractIds, user.id);

  return {
    success: true,
    data: result.map((row) => {
      const contractId = extractContractIdFromNotes(row.notes);
      return {
        id: row.id,
        description: row.description,
        amount: row.amount,
        dueDate: row.dueDate,
        status: row.status,
        notificationPreference: row.notificationPreference,
        clientName: row.clientName,
        clientId: row.clientId,
        contractId,
        contractTitle: contractId ? contractsById.get(contractId)?.title ?? null : null,
        createdAt: row.createdAt,
      };
    }),
  };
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
  if (hasOwnInput(input, 'notification_policy')) {
    const notificationPreference = normalizeNotificationPreferenceInput(input.notification_policy);
    if (!notificationPreference) {
      return { success: false, error: 'notification_policy invalido. Use manual_only, whatsapp_reminder ou whatsapp_pix.' };
    }
    updates.notificationPreference = notificationPreference;
  }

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

// --- Payable handlers ---

async function handleCreatePayable(input: Record<string, unknown>, user: User): Promise<ToolResult> {
  const description = normalizeStringInput(input.description);
  if (!description) {
    return { success: false, error: 'Descricao e obrigatoria' };
  }

  const amount = normalizePositiveNumberInput(input.amount);
  if (amount === null) {
    return { success: false, error: 'Valor invalido' };
  }

  const dueDate = normalizeDateInput(input.due_date);
  if (!dueDate) {
    return { success: false, error: 'Data de vencimento invalida (use YYYY-MM-DD)' };
  }

  const notificationPreference = normalizePayableNotificationPreferenceInput(input.notification_policy) ?? 'manual_only';

  const [created] = await db
    .insert(payables)
    .values({
      userId: user.id,
      description,
      amount: toMoneyString(amount),
      dueDate,
      status: 'pending',
      notificationPreference,
      notes: normalizeNullableInput(input.notes),
    })
    .returning();

  return { success: true, data: created };
}

async function handleListPayables(input: Record<string, unknown>, user: User): Promise<ToolResult> {
  const conditions = [eq(payables.userId, user.id)];

  const status = normalizePayableStatusInput(input.status);
  if (status) {
    conditions.push(eq(payables.status, status));
  }

  const result = await db
    .select({
      id: payables.id,
      description: payables.description,
      amount: payables.amount,
      dueDate: payables.dueDate,
      status: payables.status,
      notificationPreference: payables.notificationPreference,
      paidAt: payables.paidAt,
      lastReminderAt: payables.lastReminderAt,
      notes: payables.notes,
      createdAt: payables.createdAt,
      updatedAt: payables.updatedAt,
    })
    .from(payables)
    .where(and(...conditions))
    .orderBy(payables.dueDate);

  return { success: true, data: result };
}

async function handleUpdatePayable(input: Record<string, unknown>, user: User): Promise<ToolResult> {
  const payableId = normalizeStringInput(input.payable_id);
  if (!payableId) {
    return { success: false, error: 'payable_id e obrigatorio' };
  }

  const existing = await db
    .select()
    .from(payables)
    .where(and(eq(payables.id, payableId), eq(payables.userId, user.id)))
    .limit(1);

  if (!existing[0]) {
    return { success: false, error: 'Conta a pagar nao encontrada' };
  }

  const updates: Record<string, unknown> = { updatedAt: new Date() };
  let hasChanges = false;

  const status = normalizePayableStatusInput(input.status);
  if (status) {
    updates.status = status;
    hasChanges = true;
    if (status === 'paid' && !existing[0].paidAt) {
      updates.paidAt = new Date();
    }
    if (status !== 'paid') {
      updates.paidAt = null;
    }
  }

  if (hasOwnInput(input, 'description')) {
    const description = normalizeStringInput(input.description);
    if (!description) {
      return { success: false, error: 'Descricao nao pode ficar vazia.' };
    }
    updates.description = description;
    hasChanges = true;
  }

  if (hasOwnInput(input, 'amount')) {
    const amount = normalizePositiveNumberInput(input.amount);
    if (amount === null) {
      return { success: false, error: 'Valor invalido.' };
    }
    updates.amount = toMoneyString(amount);
    hasChanges = true;
  }

  if (hasOwnInput(input, 'due_date')) {
    const dueDate = normalizeDateInput(input.due_date);
    if (!dueDate) {
      return { success: false, error: 'Data de vencimento invalida (use YYYY-MM-DD).' };
    }
    updates.dueDate = dueDate;
    hasChanges = true;
  }

  if (hasOwnInput(input, 'notification_policy')) {
    const notificationPreference = normalizePayableNotificationPreferenceInput(input.notification_policy);
    if (!notificationPreference) {
      return { success: false, error: 'notification_policy invalido. Use manual_only ou whatsapp_reminder.' };
    }
    updates.notificationPreference = notificationPreference;
    hasChanges = true;
  }

  if (!hasChanges) {
    return { success: false, error: 'Nenhum campo para atualizar foi informado.' };
  }

  const [updated] = await db
    .update(payables)
    .set(updates)
    .where(eq(payables.id, payableId))
    .returning();

  return { success: true, data: updated };
}

async function handleSendPayableReminder(input: Record<string, unknown>, user: User): Promise<ToolResult> {
  const payableId = normalizeStringInput(input.payable_id);
  if (!payableId) {
    return { success: false, error: 'payable_id e obrigatorio' };
  }

  const force = normalizeBooleanInput(input.force) === true;

  const rows = await db
    .select()
    .from(payables)
    .where(and(eq(payables.id, payableId), eq(payables.userId, user.id)))
    .limit(1);
  const payable = rows[0];
  if (!payable) {
    return { success: false, error: 'Conta a pagar nao encontrada' };
  }

  if (payable.status === 'paid' || payable.status === 'cancelled') {
    return { success: false, error: `Conta a pagar com status "${payable.status}" nao pode receber lembrete.` };
  }

  if (payable.notificationPreference !== 'whatsapp_reminder' && !force) {
    return { success: false, error: 'notification_policy atual e manual_only. Use force=true para enviar mesmo assim.' };
  }

  const now = new Date();
  if (payable.lastReminderAt && isSameUtcDate(payable.lastReminderAt, now) && !force) {
    return {
      success: true,
      data: {
        skipped: true,
        reason: 'Lembrete ja enviado hoje para esta conta a pagar.',
        payableId: payable.id,
        lastReminderAt: payable.lastReminderAt,
      },
    };
  }

  const sent = await sendWhatsAppText(user.phone, buildPayableReminderText(payable));
  if (!sent) {
    return { success: false, error: 'Falha ao enviar lembrete via WhatsApp.' };
  }

  const [updated] = await db
    .update(payables)
    .set({
      lastReminderAt: now,
      updatedAt: now,
    })
    .where(eq(payables.id, payable.id))
    .returning();

  return {
    success: true,
    data: {
      sent: true,
      payable: updated,
    },
  };
}

// --- Cobranca handlers ---

async function handleCreateCobranca(input: Record<string, unknown>, user: User): Promise<ToolResult> {
  const receivableId = normalizeStringInput(input.receivable_id);
  const type = normalizeCobrancaTypeInput(input.type);
  if (!receivableId) {
    return { success: false, error: 'receivable_id e obrigatorio.' };
  }
  if (!type) {
    return { success: false, error: 'type invalido. Use reminder ou pix_link.' };
  }
  const sendWhatsappInput = normalizeBooleanInput(input.send_whatsapp);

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
  let notificationStatus: 'queued' | 'sent' | 'failed' | 'skipped' = 'queued';
  let notificationChannel: 'whatsapp_template' | 'none' = 'none';
  let sendError: string | null = null;
  let sent = false;

  const amount = parseFloat(row.receivable.amount);
  const formattedAmount = amount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const userName = user.name || 'seu credor';
  const formattedDate = formatDueDate(row.receivable.dueDate);
  const clientName = row.clientName ?? 'Cliente';

  const notificationPayload = JSON.stringify({
    type,
    receivableId,
    dueDate: row.receivable.dueDate,
    amount: row.receivable.amount,
    description: row.receivable.description,
  });

  const sendWhatsapp = type === 'pix_link'
    ? (sendWhatsappInput === null
      ? row.receivable.notificationPreference === 'whatsapp_pix'
      : sendWhatsappInput === true)
    : true;

  if (type === 'reminder') {
    if (!row.clientPhone) {
      return { success: false, error: `Cliente "${row.clientName}" nao tem telefone cadastrado. Adicione o telefone primeiro.` };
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

  if (type === 'pix_link') {
    if (!user.pixKey) {
      return { success: false, error: 'Voce nao tem chave PIX cadastrada. Atualize seu perfil primeiro.' };
    }

    pixPayload = `PIX:${user.pixKey}|VALOR:${row.receivable.amount}|DESC:${row.receivable.description}`;

    if (sendWhatsapp) {
      if (!row.clientPhone) {
        return {
          success: false,
          error: `Cliente "${row.clientName}" nao tem telefone cadastrado. Adicione o telefone para enviar cobranca PIX via WhatsApp.`,
        };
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

  if (type === 'reminder' || sendWhatsapp) {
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
      receivableId,
      kind: type === 'reminder' ? 'reminder' : 'pix_charge',
      channel: notificationChannel,
      status: notificationStatus,
      recipient: row.clientPhone,
      payload: JSON.stringify({
        ...safeJsonParseRecord(notificationPayload),
        sendWhatsappRequested: sendWhatsapp,
        pixPayload,
      }),
      error: sendError,
      sentAt,
    })
    .returning();

  const eventData = mapCommunicationNotification(notification, {
    clientName: row.clientName,
    receivableDescription: row.receivable.description,
    receivableAmount: row.receivable.amount,
  });

  if (sendError) {
    return {
      success: false,
      error: sendError,
      data: eventData,
    };
  }

  return {
    success: true,
    data: {
      ...eventData,
      whatsappSent: sent,
      sendWhatsappRequested: sendWhatsapp,
      notificationPreference: row.receivable.notificationPreference,
    },
  };
}

async function handleListCobrancas(input: Record<string, unknown>, user: User): Promise<ToolResult> {
  const conditions = [eq(notifications.userId, user.id)];

  if (input.receivable_id) {
    conditions.push(eq(notifications.receivableId, input.receivable_id as string));
  }
  if (hasOwnInput(input, 'status')) {
    const normalizedStatus = normalizeCommunicationStatusInput(input.status);
    if (!normalizedStatus) {
      return { success: false, error: 'status invalido. Use queued, sent, failed, skipped ou pending.' };
    }
    conditions.push(eq(notifications.status, normalizedStatus));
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

  return {
    success: true,
    data: result.map((row) => mapCommunicationNotification(row.notification, {
      clientName: row.clientName,
      receivableDescription: row.receivableDescription,
      receivableAmount: row.receivableAmount,
    })),
  };
}

function assertNfseEnabled(): string | null {
  return nfseConfig.enabled ? null : 'Modulo NFSe desabilitado no backend.';
}

async function handleNfseCertificateStatus(_input: Record<string, unknown>, user: User): Promise<ToolResult> {
  const disabledMessage = assertNfseEnabled();
  if (disabledMessage) {
    return { success: false, error: disabledMessage };
  }

  const certificate = await getCertificateByUserId(user.id);
  if (!certificate) {
    return {
      success: true,
      data: {
        configured: false,
      },
    };
  }

  return {
    success: true,
    data: {
      configured: true,
      id: certificate.id,
      status: certificate.status,
      certAlias: certificate.certAlias,
      externalCertificateId: certificate.externalCertificateId,
      lastValidatedAt: certificate.lastValidatedAt,
      error: certificate.error,
      updatedAt: certificate.updatedAt,
    },
  };
}

async function handleNfseUploadCertificate(input: Record<string, unknown>, user: User): Promise<ToolResult> {
  const disabledMessage = assertNfseEnabled();
  if (disabledMessage) {
    return { success: false, error: disabledMessage };
  }

  const certificateBase64 = normalizeStringInput(input.certificate_base64);
  const certificatePassword = normalizeStringInput(input.certificate_password);
  const certificateAlias = normalizeStringInput(input.certificate_alias);
  const cpfCnpj = normalizeStringInput(input.cpf_cnpj);

  if (!certificateBase64 || !certificatePassword) {
    return {
      success: false,
      error: 'certificate_base64 e certificate_password sao obrigatorios.',
    };
  }

  const result = await saveCertificateForUser(user, {
    pfxBase64: certificateBase64,
    password: certificatePassword,
    alias: certificateAlias,
    cpfCnpj,
    syncWithProvider: true,
  });

  return { success: true, data: result };
}

async function handleNfseIssueInvoice(input: Record<string, unknown>, user: User): Promise<ToolResult> {
  const disabledMessage = assertNfseEnabled();
  if (disabledMessage) {
    return { success: false, error: disabledMessage };
  }

  const serviceDescription = normalizeStringInput(input.service_description);
  const serviceAmount = normalizeNonNegativeNumberInput(input.service_amount);
  const customerName = normalizeStringInput(input.customer_name);
  const customerCpfCnpj = normalizeStringInput(input.customer_cpf_cnpj);
  const issueDate = normalizeDateInput(input.issue_date);
  const customerEmail = normalizeStringInput(input.customer_email);
  const serviceCode = normalizeStringInput(input.service_code);
  const municipalServiceCode = normalizeStringInput(input.municipal_service_code);
  const cityCode = normalizeStringInput(input.city_code);
  const reference = normalizeStringInput(input.reference);
  const notes = normalizeStringInput(input.notes);

  if (!serviceDescription || serviceAmount === null || serviceAmount <= 0 || !customerName || !customerCpfCnpj) {
    return {
      success: false,
      error: 'Campos obrigatorios: service_description, service_amount (>0), customer_name, customer_cpf_cnpj.',
    };
  }

  const created = await issueInvoiceForUser(user, {
    serviceDescription,
    serviceAmount,
    customerName,
    customerCpfCnpj,
    issueDate: issueDate || undefined,
    customerEmail: customerEmail || undefined,
    serviceCode: serviceCode || undefined,
    municipalServiceCode: municipalServiceCode || undefined,
    cityCode: cityCode || undefined,
    reference: reference || undefined,
    notes: notes || undefined,
  });

  return {
    success: true,
    data: created,
  };
}

async function handleNfseCancelInvoice(input: Record<string, unknown>, user: User): Promise<ToolResult> {
  const disabledMessage = assertNfseEnabled();
  if (disabledMessage) {
    return { success: false, error: disabledMessage };
  }

  const invoiceId = normalizeStringInput(input.invoice_id);
  const externalInvoiceId = normalizeStringInput(input.external_invoice_id);
  const reason = normalizeStringInput(input.reason);

  if (!invoiceId && !externalInvoiceId) {
    return {
      success: false,
      error: 'Informe invoice_id ou external_invoice_id para cancelar.',
    };
  }

  const updated = await cancelInvoiceForUser({
    userId: user.id,
    invoiceId: invoiceId || undefined,
    externalInvoiceId: externalInvoiceId || undefined,
    reason: reason || undefined,
  });

  return {
    success: true,
    data: updated,
  };
}

async function handleNfseListInvoices(input: Record<string, unknown>, user: User): Promise<ToolResult> {
  const disabledMessage = assertNfseEnabled();
  if (disabledMessage) {
    return { success: false, error: disabledMessage };
  }

  const status = normalizeStringInput(input.status);
  const limitRaw = normalizePositiveIntegerInput(input.limit);
  const limit = limitRaw === null ? undefined : clampInteger(limitRaw, 1, 100);

  const result = await listInvoicesForUser({
    userId: user.id,
    status: status || undefined,
    limit,
  });

  return {
    success: true,
    data: result,
  };
}

async function handleNfseGetInvoice(input: Record<string, unknown>, user: User): Promise<ToolResult> {
  const disabledMessage = assertNfseEnabled();
  if (disabledMessage) {
    return { success: false, error: disabledMessage };
  }

  const invoiceId = normalizeStringInput(input.invoice_id);
  const externalInvoiceId = normalizeStringInput(input.external_invoice_id);
  if (!invoiceId && !externalInvoiceId) {
    return { success: false, error: 'Informe invoice_id ou external_invoice_id.' };
  }

  const result = await getInvoiceByIdForUser({
    userId: user.id,
    invoiceId: invoiceId || undefined,
    externalInvoiceId: externalInvoiceId || undefined,
  });

  return {
    success: true,
    data: result,
  };
}

async function handleNfseSendCertificateFlow(user: User): Promise<ToolResult> {
  const disabledMessage = assertNfseEnabled();
  if (disabledMessage) {
    return { success: false, error: disabledMessage };
  }

  const sent = await sendNfseCertificateFlow(user.phone);
  if (!sent) {
    return { success: false, error: 'Flow de certificado NFSe nao configurado ou falha ao enviar.' };
  }

  return { success: true, data: { sent: true } };
}

async function handleNfseSendIssueFlow(user: User): Promise<ToolResult> {
  const disabledMessage = assertNfseEnabled();
  if (disabledMessage) {
    return { success: false, error: disabledMessage };
  }

  const sent = await sendNfseIssueFlow(user.phone);
  if (!sent) {
    return { success: false, error: 'Flow de emissao NFSe nao configurado ou falha ao enviar.' };
  }

  return { success: true, data: { sent: true } };
}

async function resolveClientForWrite(
  input: Record<string, unknown>,
  user: User
): Promise<{ success: true; clientId: string; clientName: string; clientPhone: string | null } | { success: false; error: string }> {
  const clientId = normalizeStringInput(input.client_id);
  const clientNameInput = normalizeStringInput(input.client_name);

  if (clientId) {
    const existing = await db
      .select()
      .from(clients)
      .where(and(eq(clients.id, clientId), eq(clients.userId, user.id)))
      .limit(1);
    if (!existing[0]) {
      return { success: false, error: 'Cliente nao encontrado para o client_id informado.' };
    }
    return { success: true, clientId: existing[0].id, clientName: existing[0].name, clientPhone: existing[0].phone };
  }

  if (clientNameInput) {
    const existing = await db
      .select()
      .from(clients)
      .where(and(eq(clients.userId, user.id), ilike(clients.name, clientNameInput)))
      .limit(1);

    if (existing[0]) {
      return { success: true, clientId: existing[0].id, clientName: existing[0].name, clientPhone: existing[0].phone };
    }

    const [created] = await db
      .insert(clients)
      .values({
        userId: user.id,
        name: clientNameInput,
      })
      .returning();

    return { success: true, clientId: created.id, clientName: created.name, clientPhone: created.phone };
  }

  const userClients = await db
    .select()
    .from(clients)
    .where(eq(clients.userId, user.id))
    .orderBy(clients.name)
    .limit(2);

  if (userClients.length === 1) {
    return {
      success: true,
      clientId: userClients[0].id,
      clientName: userClients[0].name,
      clientPhone: userClients[0].phone,
    };
  }
  if (userClients.length === 0) {
    return { success: false, error: 'client_id ou client_name e obrigatorio (nenhum cliente cadastrado).' };
  }
  return { success: false, error: 'Informe qual cliente deseja usar (client_id ou client_name).' };
}

async function resolveClientForContractInput(
  input: Record<string, unknown>,
  user: User
): Promise<
  | { success: true; clientId: string | null; clientName: string | null }
  | { success: false; error: string }
> {
  const clientId = normalizeStringInput(input.client_id);
  const clientNameInput = normalizeStringInput(input.client_name);

  if (clientId) {
    const existing = await db
      .select()
      .from(clients)
      .where(and(eq(clients.id, clientId), eq(clients.userId, user.id)))
      .limit(1);
    if (!existing[0]) {
      return { success: false, error: 'Cliente nao encontrado para o client_id informado.' };
    }
    return { success: true, clientId: existing[0].id, clientName: existing[0].name };
  }

  if (clientNameInput) {
    const existing = await db
      .select()
      .from(clients)
      .where(and(eq(clients.userId, user.id), ilike(clients.name, `%${clientNameInput}%`)))
      .orderBy(clients.name)
      .limit(2);

    if (existing.length > 1) {
      return {
        success: false,
        error: `Encontrei mais de um cliente para "${clientNameInput}". Informe client_id para evitar ambiguidade.`,
      };
    }

    if (existing[0]) {
      return { success: true, clientId: existing[0].id, clientName: existing[0].name };
    }

    const [created] = await db
      .insert(clients)
      .values({
        userId: user.id,
        name: clientNameInput,
      })
      .returning();

    return { success: true, clientId: created.id, clientName: created.name };
  }

  return { success: true, clientId: null, clientName: null };
}

async function ensureSingletonContractForReceivable(
  input: Record<string, unknown>,
  user: User,
  params: {
    clientId: string;
    clientName: string;
    description: string;
    amount: number;
    dueDate: string;
  }
): Promise<{ success: true; contract: ContractRow } | { success: false; error: string }> {
  const contractId = normalizeStringInput(input.contract_id);
  if (contractId) {
    const existing = await resolveContractByIdAndUser(contractId, user.id);
    if (!existing) {
      return { success: false, error: 'Contrato nao encontrado para o contract_id informado.' };
    }
    if (existing.clientId && existing.clientId !== params.clientId) {
      return { success: false, error: 'O contrato informado pertence a outro cliente.' };
    }
    return { success: true, contract: existing };
  }

  const title = `Avulso - ${params.clientName} - ${params.description}`;
  const notes = appendContractKindTag('Contrato criado automaticamente para recebivel avulso.', 'singleton');

  try {
    const [created] = await db
      .insert(contracts)
      .values({
        userId: user.id,
        clientId: params.clientId,
        title,
        description: params.description,
        amount: toMoneyString(params.amount),
        startDate: params.dueDate,
        endDate: params.dueDate,
        status: 'active',
        notes,
      })
      .returning();

    return { success: true, contract: created };
  } catch (error) {
    if (!isContractsTableMissingError(error)) {
      throw error;
    }
    return {
      success: true,
      contract: buildVirtualContract({
        id: randomUUID(),
        userId: user.id,
        clientId: params.clientId,
        title,
        description: params.description,
        amount: toMoneyString(params.amount),
        startDate: params.dueDate,
        endDate: params.dueDate,
        status: 'active',
        notes,
      }),
    };
  }
}

async function ensureRecurringContract(
  input: Record<string, unknown>,
  user: User,
  params: {
    clientId: string;
    clientName: string;
    description: string;
    amount: number;
    startMonth: { year: number; month: number };
    dueRule: DueRule;
    dueDay: number | null;
    indefinite: boolean;
    monthsToGenerate: number;
  }
): Promise<{ success: true; contract: ContractRow } | { success: false; error: string }> {
  const contractId = normalizeStringInput(input.contract_id);
  if (contractId) {
    const existing = await resolveContractByIdAndUser(contractId, user.id);
    if (!existing) {
      return { success: false, error: 'Contrato recorrente nao encontrado para o contract_id informado.' };
    }
    if (existing.clientId && existing.clientId !== params.clientId) {
      return { success: false, error: 'O contrato recorrente informado pertence a outro cliente.' };
    }
    return { success: true, contract: existing };
  }

  const defaultTitle = `Recorrente - ${params.clientName} - ${params.description}`;
  try {
    const existingContract = await db
      .select()
      .from(contracts)
      .where(and(
        eq(contracts.userId, user.id),
        eq(contracts.clientId, params.clientId),
        eq(contracts.title, defaultTitle),
        eq(contracts.amount, toMoneyString(params.amount)),
        inArray(contracts.status, ['active', 'draft']),
        ilike(contracts.notes, '%[kind:recurring]%')
      ))
      .orderBy(contracts.updatedAt)
      .limit(1);

    if (existingContract[0]) {
      return { success: true, contract: existingContract[0] };
    }
  } catch (error) {
    if (!isContractsTableMissingError(error)) {
      throw error;
    }

    const existingContractId = await findContractIdByReceivableSignature(user.id, params.clientId, params.description, params.amount);
    if (existingContractId) {
      return {
        success: true,
        contract: buildVirtualContract({
          id: existingContractId,
          userId: user.id,
          clientId: params.clientId,
          title: defaultTitle,
          description: params.description,
          amount: toMoneyString(params.amount),
          startDate: todayIsoDate(),
          endDate: null,
          status: 'active',
          notes: appendContractKindTag('Fallback virtual contract (contracts table ausente).', 'recurring'),
        }),
      };
    }

    return {
      success: true,
      contract: buildVirtualContract({
        id: randomUUID(),
        userId: user.id,
        clientId: params.clientId,
        title: defaultTitle,
        description: params.description,
        amount: toMoneyString(params.amount),
        startDate: todayIsoDate(),
        endDate: null,
        status: 'active',
        notes: appendContractKindTag('Fallback virtual contract (contracts table ausente).', 'recurring'),
      }),
    };
  }

  const firstDueDate = buildMonthlyDueDate(
    params.startMonth.year,
    params.startMonth.month,
    params.dueRule,
    params.dueDay
  );
  const lastMonth = addMonthsToYearMonth(
    params.startMonth.year,
    params.startMonth.month,
    Math.max(params.monthsToGenerate - 1, 0)
  );
  const lastDueDate = buildMonthlyDueDate(lastMonth.year, lastMonth.month, params.dueRule, params.dueDay);

  const notesLines = [
    `recurrence=monthly`,
    `due_rule=${params.dueRule}`,
    `due_day=${params.dueDay ?? ''}`,
    `indefinite=${params.indefinite ? 'true' : 'false'}`,
    `seed_months=${params.monthsToGenerate}`,
  ];

  try {
    const [created] = await db
      .insert(contracts)
      .values({
        userId: user.id,
        clientId: params.clientId,
        title: defaultTitle,
        description: params.description,
        amount: toMoneyString(params.amount),
        startDate: firstDueDate,
        endDate: params.indefinite ? null : lastDueDate,
        status: 'active',
        notes: appendContractKindTag(notesLines.join('\n'), 'recurring'),
      })
      .returning();

    return { success: true, contract: created };
  } catch (error) {
    if (!isContractsTableMissingError(error)) {
      throw error;
    }
    return {
      success: true,
      contract: buildVirtualContract({
        id: randomUUID(),
        userId: user.id,
        clientId: params.clientId,
        title: defaultTitle,
        description: params.description,
        amount: toMoneyString(params.amount),
        startDate: firstDueDate,
        endDate: params.indefinite ? null : lastDueDate,
        status: 'active',
        notes: appendContractKindTag(notesLines.join('\n'), 'recurring'),
      }),
    };
  }
}

async function ensureInstallmentsContract(
  input: Record<string, unknown>,
  user: User,
  amount: number
): Promise<{ success: true; contract: ContractRow; clientName: string | null } | { success: false; error: string }> {
  const contractId = normalizeStringInput(input.contract_id);
  if (contractId) {
    const existing = await resolveContractByIdAndUser(contractId, user.id);
    if (!existing) {
      return { success: false, error: 'Contrato nao encontrado para o contract_id informado.' };
    }

    let clientName: string | null = null;
    if (existing.clientId) {
      const clientRows = await db
        .select()
        .from(clients)
        .where(and(eq(clients.id, existing.clientId), eq(clients.userId, user.id)))
        .limit(1);
      clientName = clientRows[0]?.name ?? null;
    }
    return { success: true, contract: existing, clientName };
  }

  const clientResolution = await resolveClientForWrite(input, user);
  if (!clientResolution.success) {
    return { success: false, error: 'Para criar parcelas sem contract_id, informe client_id ou client_name.' };
  }

  const dueDatesInput = Array.isArray(input.due_dates) ? input.due_dates : [];
  const parsedDates = dueDatesInput
    .map((value) => normalizeDateInput(value))
    .filter((value): value is string => Boolean(value))
    .sort();
  const startDate = parsedDates[0] ?? todayIsoDate();
  const endDate = parsedDates.length > 0 ? parsedDates[parsedDates.length - 1] : null;
  const title = normalizeStringInput(input.contract_title) ?? `Parcelado - ${clientResolution.clientName}`;

  const notes = appendContractKindTag('Contrato criado automaticamente para agrupamento de parcelas.', 'installments');

  try {
    const [created] = await db
      .insert(contracts)
      .values({
        userId: user.id,
        clientId: clientResolution.clientId,
        title,
        description: normalizeNullableInput(input.description),
        amount: toMoneyString(amount),
        startDate,
        endDate,
        status: 'active',
        notes,
      })
      .returning();

    return { success: true, contract: created, clientName: clientResolution.clientName };
  } catch (error) {
    if (!isContractsTableMissingError(error)) {
      throw error;
    }
    return {
      success: true,
      contract: buildVirtualContract({
        id: randomUUID(),
        userId: user.id,
        clientId: clientResolution.clientId,
        title,
        description: normalizeNullableInput(input.description),
        amount: toMoneyString(amount),
        startDate,
        endDate,
        status: 'active',
        notes,
      }),
      clientName: clientResolution.clientName,
    };
  }
}

async function resolveContractForSeries(
  input: Record<string, unknown>,
  user: User
): Promise<{ success: true; contract: ContractRow } | { success: false; error: string }> {
  const contractId = normalizeStringInput(input.contract_id);
  if (contractId) {
    const existing = await resolveContractByIdAndUser(contractId, user.id);
    if (!existing) {
      return { success: false, error: 'Contrato nao encontrado para o contract_id informado.' };
    }
    return { success: true, contract: existing };
  }

  const contractTitle = normalizeStringInput(input.contract_title);
  const clientName = normalizeStringInput(input.client_name);

  const conditions = [eq(contracts.userId, user.id)];
  if (contractTitle) {
    conditions.push(ilike(contracts.title, `%${contractTitle}%`));
  }

  if (clientName) {
    const matchingClients = await db
      .select({ id: clients.id })
      .from(clients)
      .where(and(eq(clients.userId, user.id), ilike(clients.name, `%${clientName}%`)))
      .limit(10);
    if (matchingClients.length === 0) {
      return { success: false, error: `Nenhum cliente encontrado para "${clientName}".` };
    }
    const clientIds = matchingClients.map((row) => row.id);
    conditions.push(inArray(contracts.clientId, clientIds));
  }

  let matches: ContractRow[];
  try {
    matches = await db
      .select()
      .from(contracts)
      .where(and(...conditions))
      .orderBy(contracts.updatedAt)
      .limit(5);
  } catch (error) {
    if (!isContractsTableMissingError(error)) {
      throw error;
    }
    return {
      success: false,
      error: 'A tabela de contratos nao esta disponivel neste ambiente. Informe contract_id para cancelar a serie.',
    };
  }

  if (matches.length === 0) {
    return { success: false, error: 'Nao encontrei contrato para cancelar a serie. Informe contract_id.' };
  }
  if (matches.length > 1) {
    return {
      success: false,
      error: `Encontrei mais de um contrato (${matches.map((row) => row.title).join(', ')}). Informe contract_id para evitar ambiguidade.`,
    };
  }

  return { success: true, contract: matches[0] };
}

async function resolveContractByIdAndUser(contractId: string, userId: string): Promise<ContractRow | null> {
  try {
    const rows = await db
      .select()
      .from(contracts)
      .where(and(eq(contracts.id, contractId), eq(contracts.userId, userId)))
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    if (!isContractsTableMissingError(error)) {
      throw error;
    }
    return buildVirtualContract({
      id: contractId,
      userId,
      clientId: null,
      title: `Contrato ${contractId.slice(0, 8)}`,
      description: null,
      amount: '0.00',
      startDate: todayIsoDate(),
      endDate: null,
      status: 'active',
      notes: appendContractKindTag('Fallback virtual contract (contracts table ausente).', 'custom'),
    });
  }
}

async function loadContractsByIds(contractIds: string[], userId: string): Promise<Map<string, ContractRow>> {
  if (contractIds.length === 0) {
    return new Map();
  }

  try {
    const rows = await db
      .select()
      .from(contracts)
      .where(and(eq(contracts.userId, userId), inArray(contracts.id, contractIds)));

    return new Map(rows.map((row) => [row.id, row]));
  } catch (error) {
    if (!isContractsTableMissingError(error)) {
      throw error;
    }
    return new Map(
      contractIds.map((id) => [
        id,
        buildVirtualContract({
          id,
          userId,
          clientId: null,
          title: `Contrato ${id.slice(0, 8)}`,
          description: null,
          amount: '0.00',
          startDate: todayIsoDate(),
          endDate: null,
          status: 'active',
          notes: appendContractKindTag('Fallback virtual contract (contracts table ausente).', 'custom'),
        }),
      ])
    );
  }
}

function contractTag(contractId: string): string {
  return `[contract:${contractId}]`;
}

function isContractsTableMissingError(error: unknown): boolean {
  const record = error as { code?: string; message?: string } | null;
  return Boolean(record?.code === '42P01' && String(record?.message ?? '').toLowerCase().includes('contracts'));
}

function buildVirtualContract(params: {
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
}): ContractRow {
  const now = new Date();
  return {
    id: params.id,
    userId: params.userId,
    clientId: params.clientId,
    title: params.title,
    description: params.description,
    amount: params.amount,
    startDate: params.startDate,
    endDate: params.endDate,
    status: params.status,
    notes: params.notes,
    createdAt: now,
    updatedAt: now,
  };
}

async function listVirtualContracts(input: Record<string, unknown>, user: User): Promise<Array<{
  id: string;
  clientId: string | null;
  clientName: string | null;
  title: string;
  description: string | null;
  amount: string;
  startDate: string;
  endDate: string | null;
  status: 'draft' | 'active' | 'paused' | 'completed' | 'cancelled';
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}>> {
  const search = normalizeStringInput(input.search)?.toLowerCase();
  const requestedClientId = normalizeStringInput(input.client_id);
  const requestedStatus = normalizeContractStatusInput(input.status);

  const rows = await db
    .select({
      id: receivables.id,
      clientId: receivables.clientId,
      clientName: clients.name,
      description: receivables.description,
      amount: receivables.amount,
      dueDate: receivables.dueDate,
      status: receivables.status,
      notes: receivables.notes,
      createdAt: receivables.createdAt,
      updatedAt: receivables.updatedAt,
    })
    .from(receivables)
    .leftJoin(clients, eq(receivables.clientId, clients.id))
    .where(eq(receivables.userId, user.id))
    .orderBy(receivables.updatedAt);

  const byContract = new Map<string, {
    id: string;
    clientId: string | null;
    clientName: string | null;
    title: string;
    description: string | null;
    amount: string;
    startDate: string;
    endDate: string | null;
    status: 'draft' | 'active' | 'paused' | 'completed' | 'cancelled';
    notes: string | null;
    createdAt: Date;
    updatedAt: Date;
  }>();

  for (const row of rows) {
    const contractId = extractContractIdFromNotes(row.notes);
    if (!contractId) {
      continue;
    }
    if (requestedClientId && row.clientId !== requestedClientId) {
      continue;
    }

    const title = `Contrato ${contractId.slice(0, 8)}`;
    if (search && !title.toLowerCase().includes(search) && !String(row.description ?? '').toLowerCase().includes(search)) {
      continue;
    }

    const current = byContract.get(contractId);
    const mappedStatus: 'draft' | 'active' | 'paused' | 'completed' | 'cancelled' = row.status === 'cancelled'
      ? 'cancelled'
      : 'active';
    if (requestedStatus && mappedStatus !== requestedStatus) {
      continue;
    }

    if (!current) {
      byContract.set(contractId, {
        id: contractId,
        clientId: row.clientId ?? null,
        clientName: row.clientName ?? null,
        title,
        description: row.description ?? null,
        amount: row.amount,
        startDate: row.dueDate,
        endDate: row.dueDate,
        status: mappedStatus,
        notes: null,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      });
      continue;
    }

    if (row.dueDate < current.startDate) {
      current.startDate = row.dueDate;
    }
    if (!current.endDate || row.dueDate > current.endDate) {
      current.endDate = row.dueDate;
    }
    if (row.updatedAt > current.updatedAt) {
      current.updatedAt = row.updatedAt;
    }
  }

  return Array.from(byContract.values());
}

async function findContractIdByReceivableSignature(
  userId: string,
  clientId: string,
  description: string,
  amount: number
): Promise<string | null> {
  const rows = await db
    .select({
      notes: receivables.notes,
    })
    .from(receivables)
    .where(and(
      eq(receivables.userId, userId),
      eq(receivables.clientId, clientId),
      eq(receivables.description, description),
      eq(receivables.amount, toMoneyString(amount))
    ))
    .orderBy(receivables.createdAt)
    .limit(50);

  for (const row of rows) {
    const contractId = extractContractIdFromNotes(row.notes);
    if (contractId) {
      return contractId;
    }
  }

  return null;
}

function extractContractIdFromNotes(notes: string | null): string | null {
  if (!notes) {
    return null;
  }
  const match = /\[contract:([0-9a-fA-F-]{36})\]/.exec(notes);
  return match ? match[1] : null;
}

function attachContractTagToNotes(notes: string | null, contractId: string): string {
  const tag = contractTag(contractId);
  const clean = notes?.trim() ?? '';
  if (!clean) {
    return tag;
  }
  if (clean.includes(tag)) {
    return clean;
  }
  return `${tag} ${clean}`.trim();
}

function appendContractKindTag(
  notes: string | null,
  kind: 'custom' | 'singleton' | 'installments' | 'recurring'
): string {
  const tag = `[kind:${kind}]`;
  const clean = notes?.trim() ?? '';
  if (!clean) {
    return tag;
  }
  if (clean.includes(tag)) {
    return clean;
  }
  return `${tag}\n${clean}`;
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

function normalizePositiveNumberInput(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value;
  }

  const normalized = normalizeStringInput(value);
  if (!normalized) {
    return null;
  }

  const parsed = Number(normalized.replace(',', '.'));
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return null;
  }

  return parsed;
}

function normalizePositiveIntegerInput(value: unknown): number | null {
  const n = normalizePositiveNumberInput(value);
  if (n === null) {
    return null;
  }
  if (!Number.isInteger(n)) {
    return null;
  }
  return n;
}

function normalizeBooleanInput(value: unknown): boolean | null {
  if (typeof value === 'boolean') {
    return value;
  }

  const normalized = normalizeStringInput(value)?.toLowerCase();
  if (!normalized) {
    return null;
  }
  if (['true', '1', 'sim', 'yes'].includes(normalized)) {
    return true;
  }
  if (['false', '0', 'nao', 'não', 'no'].includes(normalized)) {
    return false;
  }
  return null;
}

function normalizeContractTypeInput(
  value: unknown
): 'custom' | 'singleton' | 'installments' | 'recurring' | null {
  const normalized = normalizeStringInput(value)?.toLowerCase();
  if (!normalized) {
    return null;
  }
  if (normalized === 'custom') return 'custom';
  if (normalized === 'singleton') return 'singleton';
  if (normalized === 'installments') return 'installments';
  if (normalized === 'recurring') return 'recurring';
  return null;
}

function normalizeContractStatusInput(
  value: unknown
): 'draft' | 'active' | 'paused' | 'completed' | 'cancelled' | null {
  const normalized = normalizeStringInput(value)?.toLowerCase();
  if (!normalized) {
    return null;
  }
  if (normalized === 'draft') return 'draft';
  if (normalized === 'active') return 'active';
  if (normalized === 'paused') return 'paused';
  if (normalized === 'completed') return 'completed';
  if (normalized === 'cancelled') return 'cancelled';
  return null;
}

function normalizeNotificationPreferenceInput(
  value: unknown
): 'manual_only' | 'whatsapp_reminder' | 'whatsapp_pix' | null {
  const normalized = normalizeStringInput(value)?.toLowerCase();
  if (!normalized) {
    return null;
  }
  if (normalized === 'manual_only') return 'manual_only';
  if (normalized === 'whatsapp_reminder') return 'whatsapp_reminder';
  if (normalized === 'whatsapp_pix') return 'whatsapp_pix';
  return null;
}

function normalizePayableNotificationPreferenceInput(
  value: unknown
): 'manual_only' | 'whatsapp_reminder' | null {
  const normalized = normalizeStringInput(value)?.toLowerCase();
  if (!normalized) {
    return null;
  }
  if (normalized === 'manual_only') return 'manual_only';
  if (normalized === 'whatsapp_reminder') return 'whatsapp_reminder';
  return null;
}

function normalizePayableStatusInput(
  value: unknown
): 'pending' | 'overdue' | 'paid' | 'cancelled' | null {
  const normalized = normalizeStringInput(value)?.toLowerCase();
  if (!normalized) {
    return null;
  }
  if (normalized === 'pending') return 'pending';
  if (normalized === 'overdue') return 'overdue';
  if (normalized === 'paid') return 'paid';
  if (normalized === 'cancelled') return 'cancelled';
  return null;
}

function normalizeCobrancaTypeInput(value: unknown): 'reminder' | 'pix_link' | null {
  const normalized = normalizeStringInput(value)?.toLowerCase();
  if (!normalized) {
    return null;
  }
  if (normalized === 'reminder') return 'reminder';
  if (normalized === 'pix_link') return 'pix_link';
  return null;
}

function normalizeCommunicationStatusInput(
  value: unknown
): 'queued' | 'sent' | 'failed' | 'skipped' | null {
  const normalized = normalizeStringInput(value)?.toLowerCase();
  if (!normalized) {
    return null;
  }
  if (normalized === 'queued') return 'queued';
  if (normalized === 'pending') return 'queued';
  if (normalized === 'sent') return 'sent';
  if (normalized === 'failed') return 'failed';
  if (normalized === 'skipped') return 'skipped';
  return null;
}

function mapCommunicationNotification(
  notification: typeof notifications.$inferSelect,
  context: {
    clientName: string | null;
    receivableDescription: string | null;
    receivableAmount: string | null;
  }
) {
  const payload = safeJsonParseRecord(notification.payload);
  return {
    id: notification.id,
    notificationId: notification.id,
    userId: notification.userId,
    receivableId: notification.receivableId,
    type: notification.kind === 'pix_charge' ? 'pix_link' : 'reminder',
    status: notification.status,
    channel: notification.channel,
    sentAt: notification.sentAt,
    paidAt: null,
    pixPayload: typeof payload.pixPayload === 'string' ? payload.pixPayload : null,
    notes: typeof payload.notes === 'string' ? payload.notes : null,
    recipient: notification.recipient,
    error: notification.error,
    createdAt: notification.createdAt,
    updatedAt: notification.updatedAt,
    clientName: context.clientName,
    receivableDescription: context.receivableDescription,
    receivableAmount: context.receivableAmount,
  };
}

function normalizeNonNegativeNumberInput(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return value;
  }

  const normalized = normalizeStringInput(value);
  if (!normalized) {
    return null;
  }

  const parsed = Number(normalized.replace(',', '.'));
  if (!Number.isFinite(parsed) || parsed < 0) {
    return null;
  }

  return parsed;
}

function normalizeDateInput(value: unknown): string | null {
  const raw = normalizeStringInput(value);
  if (!raw) {
    return null;
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return null;
  }

  const [year, month, day] = raw.split('-').map((part) => Number(part));
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return null;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const maxDay = getLastDayOfMonth(year, month);
  if (day > maxDay) {
    return null;
  }

  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function safeJsonParseRecord(value: string | null): Record<string, unknown> {
  if (!value) {
    return {};
  }
  try {
    const parsed = JSON.parse(value) as Record<string, unknown>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function formatDueDate(dateIso: string): string {
  const [year, month, day] = dateIso.split('-');
  return `${day}/${month}/${year}`;
}

function buildPayableReminderText(payable: typeof payables.$inferSelect): string {
  const amount = parseFloat(payable.amount);
  const formattedAmount = Number.isFinite(amount)
    ? amount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
    : payable.amount;

  return [
    '🔔 Lembrete de conta a pagar',
    `• Descricao: ${payable.description}`,
    `• Valor: ${formattedAmount}`,
    `• Vencimento: ${formatDueDate(payable.dueDate)}`,
    `• Status: ${payable.status}`,
  ].join('\n');
}

function isSameUtcDate(a: Date, b: Date): boolean {
  return a.getUTCFullYear() === b.getUTCFullYear()
    && a.getUTCMonth() === b.getUTCMonth()
    && a.getUTCDate() === b.getUTCDate();
}

function normalizeDueRule(value: unknown, dueDay: unknown): DueRule {
  const raw = normalizeStringInput(value)?.toLowerCase();
  if (raw === 'last_business_day') {
    return 'last_business_day';
  }
  if (raw === 'last_day') {
    return 'last_day';
  }
  if (raw === 'day_of_month') {
    return 'day_of_month';
  }

  return normalizeDayOfMonth(dueDay) !== null ? 'day_of_month' : 'last_day';
}

function normalizeDayOfMonth(value: unknown): number | null {
  const day = normalizePositiveIntegerInput(value);
  if (day === null || day < 1 || day > 31) {
    return null;
  }
  return day;
}

function parseStartMonth(value: unknown): { year: number; month: number } | null {
  const raw = normalizeStringInput(value);
  if (!raw) {
    return null;
  }

  const match = /^(\d{4})-(\d{2})$/.exec(raw);
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return null;
  }

  return { year, month };
}

function getCurrentYearMonth(): { year: number; month: number } {
  const now = new Date();
  return {
    year: now.getUTCFullYear(),
    month: now.getUTCMonth() + 1,
  };
}

function addMonthsToYearMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const base = new Date(Date.UTC(year, month - 1 + delta, 1));
  return {
    year: base.getUTCFullYear(),
    month: base.getUTCMonth() + 1,
  };
}

function buildMonthlyDueDate(year: number, month: number, dueRule: DueRule, dueDay: number | null): string {
  const maxDay = getLastDayOfMonth(year, month);
  let day = maxDay;

  if (dueRule === 'day_of_month' && dueDay !== null) {
    day = Math.min(dueDay, maxDay);
  } else if (dueRule === 'last_business_day') {
    day = maxDay;
    const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    if (weekday === 6) {
      day -= 1;
    } else if (weekday === 0) {
      day -= 2;
    }
  }

  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function getLastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function toMoneyString(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return safe.toFixed(2);
}

function todayIsoDate(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth() + 1;
  const d = now.getUTCDate();
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function clampInteger(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
