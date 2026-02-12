import 'dotenv/config';
import { and, eq, inArray, lte } from 'drizzle-orm';
import { db } from '../db/index.js';
import { payables, users } from '../db/schema.js';
import { sendWhatsAppText } from '../services/zap-gateway.js';

interface RunSummary {
  scanned: number;
  skippedManual: number;
  skippedAlreadyRemindedToday: number;
  sent: number;
  failed: number;
  markedOverdue: number;
}

async function main() {
  const today = isoDateUtcNow();
  const todayDate = new Date();

  const rows = await db
    .select({
      payable: payables,
      userPhone: users.phone,
      userName: users.name,
    })
    .from(payables)
    .innerJoin(users, eq(payables.userId, users.id))
    .where(and(
      inArray(payables.status, ['pending', 'overdue']),
      eq(payables.notificationPreference, 'whatsapp_reminder'),
      lte(payables.dueDate, today)
    ))
    .orderBy(payables.dueDate);

  const summary: RunSummary = {
    scanned: rows.length,
    skippedManual: 0,
    skippedAlreadyRemindedToday: 0,
    sent: 0,
    failed: 0,
    markedOverdue: 0,
  };

  for (const row of rows) {
    const payable = row.payable;
    const userPhone = row.userPhone;
    const userName = row.userName ?? 'Você';
    const now = new Date();

    const shouldBeOverdue = payable.status === 'pending' && payable.dueDate < today;
    if (shouldBeOverdue) {
      await db
        .update(payables)
        .set({
          status: 'overdue',
          updatedAt: now,
        })
        .where(eq(payables.id, payable.id));
      summary.markedOverdue += 1;
      payable.status = 'overdue';
    }

    if (payable.lastReminderAt && isSameUtcDate(payable.lastReminderAt, todayDate)) {
      summary.skippedAlreadyRemindedToday += 1;
      continue;
    }

    const sent = await sendWhatsAppText(userPhone, buildReminderText(userName, payable.description, payable.amount, payable.dueDate, payable.status));
    if (!sent) {
      summary.failed += 1;
      continue;
    }

    await db
      .update(payables)
      .set({
        lastReminderAt: now,
        updatedAt: now,
      })
      .where(eq(payables.id, payable.id));

    summary.sent += 1;
  }

  console.log('[PayablesReminders] Done');
  console.log(JSON.stringify(summary, null, 2));
}

function buildReminderText(
  userName: string,
  description: string,
  amountRaw: string,
  dueDateIso: string,
  status: 'pending' | 'overdue' | 'paid' | 'cancelled'
): string {
  const amount = Number(amountRaw);
  const formattedAmount = Number.isFinite(amount)
    ? amount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
    : amountRaw;
  const [y, m, d] = dueDateIso.split('-');

  return [
    `🔔 Lembrete financeiro (${userName})`,
    `Conta a pagar: ${description}`,
    `Valor: ${formattedAmount}`,
    `Vencimento: ${d}/${m}/${y}`,
    `Status: ${status}`,
  ].join('\n');
}

function isSameUtcDate(a: Date, b: Date): boolean {
  return a.getUTCFullYear() === b.getUTCFullYear()
    && a.getUTCMonth() === b.getUTCMonth()
    && a.getUTCDate() === b.getUTCDate();
}

function isoDateUtcNow(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth() + 1;
  const d = now.getUTCDate();
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

main().catch((error) => {
  console.error('[PayablesReminders] Failed:', error instanceof Error ? error.message : String(error));
  process.exit(1);
});
