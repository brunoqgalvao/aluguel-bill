import 'dotenv/config';
import { neon } from '@neondatabase/serverless';

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not set');
}

const sql = neon(process.env.DATABASE_URL);

async function main() {
  await sql(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'payable_status') THEN
        CREATE TYPE payable_status AS ENUM ('pending', 'overdue', 'paid', 'cancelled');
      END IF;

      IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'payable_notification_preference') THEN
        CREATE TYPE payable_notification_preference AS ENUM ('manual_only', 'whatsapp_reminder');
      END IF;
    END
    $$;
  `);

  await sql(`
    CREATE TABLE IF NOT EXISTS payables (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id),
      description varchar(500) NOT NULL,
      amount numeric(12,2) NOT NULL,
      due_date date NOT NULL,
      status payable_status NOT NULL DEFAULT 'pending',
      notification_preference payable_notification_preference NOT NULL DEFAULT 'manual_only',
      paid_at timestamp,
      last_reminder_at timestamp,
      notes text,
      created_at timestamp NOT NULL DEFAULT now(),
      updated_at timestamp NOT NULL DEFAULT now()
    );
  `);

  await sql(`ALTER TABLE payables ADD COLUMN IF NOT EXISTS notification_preference payable_notification_preference NOT NULL DEFAULT 'manual_only'`);
  await sql(`ALTER TABLE payables ADD COLUMN IF NOT EXISTS last_reminder_at timestamp`);

  await sql(`CREATE INDEX IF NOT EXISTS payables_user_id_idx ON payables(user_id)`);
  await sql(`CREATE INDEX IF NOT EXISTS payables_due_date_idx ON payables(due_date)`);
  await sql(`CREATE INDEX IF NOT EXISTS payables_status_idx ON payables(status)`);

  const checks = await sql(`
    SELECT
      to_regclass('public.payables') AS payables_table,
      EXISTS (SELECT 1 FROM pg_type WHERE typname = 'payable_status') AS has_payable_status,
      EXISTS (SELECT 1 FROM pg_type WHERE typname = 'payable_notification_preference') AS has_payable_notification_preference
  `);

  console.log('[EnsurePayablesSchema] Done');
  console.log(JSON.stringify(checks[0], null, 2));
}

main().catch((error) => {
  console.error('[EnsurePayablesSchema] Failed:', error instanceof Error ? error.message : String(error));
  process.exit(1);
});
