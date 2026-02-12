import 'dotenv/config';
import { neon } from '@neondatabase/serverless';

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not set');
}

const sql = neon(process.env.DATABASE_URL);

async function nukeDb() {
  console.log('Dropping all tables, types, and Drizzle migration tracking...');

  // Drop tables in dependency order (children first)
  const dropStatements = [
    'DROP TABLE IF EXISTS "__drizzle_migrations" CASCADE',
    'DROP TABLE IF EXISTS "notifications" CASCADE',
    'DROP TABLE IF EXISTS "cobrancas" CASCADE',
    'DROP TABLE IF EXISTS "contracts" CASCADE',
    'DROP TABLE IF EXISTS "payables" CASCADE',
    'DROP TABLE IF EXISTS "receivables" CASCADE',
    'DROP TABLE IF EXISTS "clients" CASCADE',
    'DROP TABLE IF EXISTS "messages" CASCADE',
    'DROP TABLE IF EXISTS "sessions" CASCADE',
    'DROP TABLE IF EXISTS "users" CASCADE',
    // Drop all custom enum types
    'DROP TYPE IF EXISTS "flow_state"',
    'DROP TYPE IF EXISTS "onboarding_state"',
    'DROP TYPE IF EXISTS "session_status"',
    'DROP TYPE IF EXISTS "cobranca_status"',
    'DROP TYPE IF EXISTS "cobranca_type"',
    'DROP TYPE IF EXISTS "contract_status"',
    'DROP TYPE IF EXISTS "payable_status"',
    'DROP TYPE IF EXISTS "payable_notification_preference"',
    'DROP TYPE IF EXISTS "notification_status"',
    'DROP TYPE IF EXISTS "notification_channel"',
    'DROP TYPE IF EXISTS "notification_kind"',
    'DROP TYPE IF EXISTS "receivable_status"',
    'DROP TYPE IF EXISTS "receivable_notification_preference"',
  ];

  for (const stmt of dropStatements) {
    console.log(`  ${stmt}`);
    await sql(stmt);
  }

  console.log('Database nuked. Run db:migrate to recreate everything.');
}

nukeDb().catch((err) => {
  console.error('Failed to nuke DB:', err);
  process.exit(1);
});
