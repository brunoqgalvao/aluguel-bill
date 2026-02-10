import { pgEnum, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';

export const onboardingStateEnum = pgEnum('onboarding_state', [
  'needs_name',
  'needs_pix_key',
  'needs_profession',
  'completed',
]);

export const flowStateEnum = pgEnum('flow_state', ['onboarding', 'financial_assistant']);

export const sessionStatusEnum = pgEnum('session_status', ['active', 'closed']);

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  phone: varchar('phone', { length: 255 }).notNull().unique(),
  name: varchar('name', { length: 255 }),
  pixKey: varchar('pix_key', { length: 255 }),
  profession: varchar('profession', { length: 255 }),
  onboardingState: onboardingStateEnum('onboarding_state').notNull().default('needs_name'),
  flowState: flowStateEnum('flow_state').notNull().default('onboarding'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const sessions = pgTable('sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull(),
  status: sessionStatusEnum('status').notNull().default('active'),
  startedAt: timestamp('started_at').defaultNow().notNull(),
  lastMessageAt: timestamp('last_message_at').defaultNow().notNull(),
  endedAt: timestamp('ended_at'),
});

export const messages = pgTable('messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  sessionId: uuid('session_id').references(() => sessions.id),
  phone: varchar('phone', { length: 255 }).notNull(),
  role: varchar('role', { length: 20 }).notNull().$type<'user' | 'assistant'>(),
  flowState: flowStateEnum('flow_state').notNull().default('onboarding'),
  content: text('content').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;

export type Session = typeof sessions.$inferSelect;
export type NewSession = typeof sessions.$inferInsert;

export type Message = typeof messages.$inferSelect;
export type NewMessage = typeof messages.$inferInsert;
