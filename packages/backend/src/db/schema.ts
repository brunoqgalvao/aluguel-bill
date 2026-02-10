import { pgTable, uuid, varchar, text, timestamp } from 'drizzle-orm/pg-core';

export const messages = pgTable('messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  phone: varchar('phone', { length: 255 }).notNull(),
  role: varchar('role', { length: 20 }).notNull().$type<'user' | 'assistant'>(),
  content: text('content').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export type Message = typeof messages.$inferSelect;
export type NewMessage = typeof messages.$inferInsert;
