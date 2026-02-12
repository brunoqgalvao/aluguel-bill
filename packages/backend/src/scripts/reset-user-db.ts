import 'dotenv/config';
import { eq, inArray, or } from 'drizzle-orm';
import { db } from '../db/index.js';
import { clients, cobrancas, contracts, messages, notifications, payables, receivables, sessions, users } from '../db/schema.js';

interface ResetSummary {
  phoneInput: string;
  matchedUsers: number;
  deletedUsers: number;
  deletedSessions: number;
  deletedMessages: number;
  deletedClients: number;
  deletedReceivables: number;
  deletedPayables: number;
  deletedCobrancas: number;
  deletedNotifications: number;
  deletedContracts: number;
}

async function main() {
  const phoneArg = readPhoneArg(process.argv.slice(2));
  if (!phoneArg) {
    printHelpAndExit(1);
  }

  const normalized = normalizeDigits(phoneArg);
  const candidates = buildPhoneCandidates(phoneArg, normalized);

  let matchedUsers = await db
    .select({ id: users.id, phone: users.phone })
    .from(users)
    .where(inArray(users.phone, candidates));

  if (matchedUsers.length === 0 && normalized.length >= 8) {
    const allUsers = await db.select({ id: users.id, phone: users.phone }).from(users);
    matchedUsers = allUsers.filter((u) => normalizeDigits(u.phone).endsWith(normalized));
  }

  if (matchedUsers.length === 0) {
    console.log(`[Reset] Nenhum usuario encontrado para: ${phoneArg}`);
    console.log(`[Reset] Candidatos testados: ${candidates.join(', ')}`);
    process.exit(0);
  }

  const userIds = matchedUsers.map((u) => u.id);
  const matchedPhones = matchedUsers.map((u) => u.phone);

  console.log(`[Reset] Usuarios encontrados: ${matchedUsers.map((u) => `${u.phone} (${u.id})`).join(', ')}`);

  const sessionRows = await db
    .select({ id: sessions.id })
    .from(sessions)
    .where(inArray(sessions.userId, userIds));
  const sessionIds = sessionRows.map((s) => s.id);

  const receivableRows = await db
    .select({ id: receivables.id })
    .from(receivables)
    .where(inArray(receivables.userId, userIds));
  const receivableIds = receivableRows.map((r) => r.id);

  let deletedMessages = 0;
  if (sessionIds.length > 0 || matchedPhones.length > 0) {
    const conditions = [];
    if (sessionIds.length > 0) {
      conditions.push(inArray(messages.sessionId, sessionIds));
    }
    if (matchedPhones.length > 0) {
      conditions.push(inArray(messages.phone, matchedPhones));
    }

    const deleted = await db
      .delete(messages)
      .where(conditions.length === 1 ? conditions[0] : or(...conditions))
      .returning({ id: messages.id });
    deletedMessages = deleted.length;
  }

  let deletedNotifications = 0;
  if (receivableIds.length > 0 || userIds.length > 0) {
    const conditions = [];
    if (receivableIds.length > 0) {
      conditions.push(inArray(notifications.receivableId, receivableIds));
    }
    if (userIds.length > 0) {
      conditions.push(inArray(notifications.userId, userIds));
    }

    const deleted = await db
      .delete(notifications)
      .where(conditions.length === 1 ? conditions[0] : or(...conditions))
      .returning({ id: notifications.id });
    deletedNotifications = deleted.length;
  }

  let deletedCobrancas = 0;
  if (receivableIds.length > 0 || userIds.length > 0) {
    const conditions = [];
    if (receivableIds.length > 0) {
      conditions.push(inArray(cobrancas.receivableId, receivableIds));
    }
    if (userIds.length > 0) {
      conditions.push(inArray(cobrancas.userId, userIds));
    }

    const deleted = await db
      .delete(cobrancas)
      .where(conditions.length === 1 ? conditions[0] : or(...conditions))
      .returning({ id: cobrancas.id });
    deletedCobrancas = deleted.length;
  }

  const deletedReceivables = await db
    .delete(receivables)
    .where(inArray(receivables.userId, userIds))
    .returning({ id: receivables.id });

  const deletedPayables = await db
    .delete(payables)
    .where(inArray(payables.userId, userIds))
    .returning({ id: payables.id });

  const deletedContracts = await db
    .delete(contracts)
    .where(inArray(contracts.userId, userIds))
    .returning({ id: contracts.id });

  const deletedClients = await db
    .delete(clients)
    .where(inArray(clients.userId, userIds))
    .returning({ id: clients.id });

  const deletedSessions = await db
    .delete(sessions)
    .where(inArray(sessions.userId, userIds))
    .returning({ id: sessions.id });

  const deletedUsers = await db
    .delete(users)
    .where(inArray(users.id, userIds))
    .returning({ id: users.id });

  const summary: ResetSummary = {
    phoneInput: phoneArg,
    matchedUsers: matchedUsers.length,
    deletedUsers: deletedUsers.length,
    deletedSessions: deletedSessions.length,
    deletedMessages,
    deletedClients: deletedClients.length,
    deletedReceivables: deletedReceivables.length,
    deletedPayables: deletedPayables.length,
    deletedCobrancas,
    deletedNotifications,
    deletedContracts: deletedContracts.length,
  };

  console.log('[Reset] Concluido com sucesso');
  console.log(JSON.stringify(summary, null, 2));
}

function normalizeDigits(value: string): string {
  return value.replace(/\D/g, '');
}

function buildPhoneCandidates(raw: string, digits: string): string[] {
  const set = new Set<string>();
  const trimmed = raw.trim();
  if (trimmed) {
    set.add(trimmed);
  }
  if (digits) {
    set.add(digits);
    set.add(`+${digits}`);
  }

  // Common BR fallback: input with country code but without leading 9 in mobile number.
  if (digits.startsWith('55') && digits.length === 12) {
    const ddd = digits.slice(2, 4);
    const local = digits.slice(4);
    const withNine = `55${ddd}9${local}`;
    set.add(withNine);
    set.add(`+${withNine}`);
  }

  return Array.from(set);
}

function printHelpAndExit(code: number): never {
  console.error('Usage: pnpm --filter backend db:reset-user -- <phone>');
  process.exit(code);
}

function readPhoneArg(argv: string[]): string | null {
  for (const token of argv) {
    const trimmed = token.trim();
    if (!trimmed || trimmed === '--') {
      continue;
    }
    return trimmed;
  }
  return null;
}

main().catch((error) => {
  console.error('[Reset] Falha:', error instanceof Error ? error.message : String(error));
  process.exit(1);
});
