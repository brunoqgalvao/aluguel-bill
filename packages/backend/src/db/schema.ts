import { boolean, date, numeric, pgEnum, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';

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
  selfieToken: varchar('selfie_token', { length: 1024 }),
  selfieConfirmed: boolean('selfie_confirmed').notNull().default(false),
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

// --- Financial Domain ---

export const receivableStatusEnum = pgEnum('receivable_status', [
  'pending',
  'overdue',
  'paid',
  'cancelled',
]);

export const payableStatusEnum = pgEnum('payable_status', [
  'pending',
  'overdue',
  'paid',
  'cancelled',
]);

export const receivableNotificationPreferenceEnum = pgEnum('receivable_notification_preference', [
  'manual_only',
  'whatsapp_reminder',
  'whatsapp_pix',
]);

export const payableNotificationPreferenceEnum = pgEnum('payable_notification_preference', [
  'manual_only',
  'whatsapp_reminder',
]);

export const cobrancaTypeEnum = pgEnum('cobranca_type', ['reminder', 'pix_link']);

export const cobrancaStatusEnum = pgEnum('cobranca_status', [
  'pending',
  'sent',
  'paid',
  'failed',
]);

export const notificationKindEnum = pgEnum('notification_kind', [
  'reminder',
  'pix_charge',
]);

export const notificationChannelEnum = pgEnum('notification_channel', [
  'whatsapp_template',
  'whatsapp_text',
  'none',
]);

export const notificationStatusEnum = pgEnum('notification_status', [
  'queued',
  'sent',
  'failed',
  'skipped',
]);

export const contractStatusEnum = pgEnum('contract_status', [
  'draft',
  'active',
  'paused',
  'completed',
  'cancelled',
]);

export const nfseCertificateStatusEnum = pgEnum('nfse_certificate_status', [
  'active',
  'invalid',
  'revoked',
]);

export const nfseInvoiceStatusEnum = pgEnum('nfse_invoice_status', [
  'processing',
  'issued',
  'cancelled',
  'failed',
]);

export const clients = pgTable('clients', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull(),
  name: varchar('name', { length: 255 }).notNull(),
  phone: varchar('phone', { length: 50 }),
  email: varchar('email', { length: 255 }),
  cpfCnpj: varchar('cpf_cnpj', { length: 18 }),
  notes: text('notes'),
  cobrancaOptOut: boolean('cobranca_opt_out').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const receivables = pgTable('receivables', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull(),
  clientId: uuid('client_id').references(() => clients.id).notNull(),
  description: varchar('description', { length: 500 }).notNull(),
  amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
  dueDate: date('due_date').notNull(),
  status: receivableStatusEnum('status').notNull().default('pending'),
  notificationPreference: receivableNotificationPreferenceEnum('notification_preference')
    .notNull()
    .default('manual_only'),
  paidAt: timestamp('paid_at'),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const payables = pgTable('payables', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull(),
  description: varchar('description', { length: 500 }).notNull(),
  amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
  dueDate: date('due_date').notNull(),
  status: payableStatusEnum('status').notNull().default('pending'),
  notificationPreference: payableNotificationPreferenceEnum('notification_preference')
    .notNull()
    .default('manual_only'),
  paidAt: timestamp('paid_at'),
  lastReminderAt: timestamp('last_reminder_at'),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const cobrancas = pgTable('cobrancas', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull(),
  receivableId: uuid('receivable_id').references(() => receivables.id).notNull(),
  type: cobrancaTypeEnum('type').notNull(),
  status: cobrancaStatusEnum('status').notNull().default('pending'),
  sentAt: timestamp('sent_at'),
  paidAt: timestamp('paid_at'),
  pixPayload: text('pix_payload'),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const notifications = pgTable('notifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull(),
  receivableId: uuid('receivable_id').references(() => receivables.id).notNull(),
  kind: notificationKindEnum('kind').notNull(),
  channel: notificationChannelEnum('channel').notNull(),
  status: notificationStatusEnum('status').notNull().default('queued'),
  recipient: varchar('recipient', { length: 255 }),
  payload: text('payload'),
  error: text('error'),
  sentAt: timestamp('sent_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const contracts = pgTable('contracts', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull(),
  clientId: uuid('client_id').references(() => clients.id),
  title: varchar('title', { length: 255 }).notNull(),
  description: text('description'),
  amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
  startDate: date('start_date').notNull(),
  endDate: date('end_date'),
  status: contractStatusEnum('status').notNull().default('draft'),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// --- NFSe Module (isolated) ---

export const nfseCertificates = pgTable('nfse_certificates', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull().unique(),
  provider: varchar('provider', { length: 100 }).notNull().default('external_nfse_backend'),
  certificateType: varchar('certificate_type', { length: 20 }).notNull().default('A1'),
  certAlias: varchar('cert_alias', { length: 255 }),
  encryptedPfxBase64: text('encrypted_pfx_base64').notNull(),
  encryptedPassword: text('encrypted_password').notNull(),
  certificateFingerprint: varchar('certificate_fingerprint', { length: 128 }),
  externalCertificateId: varchar('external_certificate_id', { length: 255 }),
  status: nfseCertificateStatusEnum('status').notNull().default('active'),
  lastValidatedAt: timestamp('last_validated_at'),
  error: text('error'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const nfseInvoices = pgTable('nfse_invoices', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull(),
  certificateId: uuid('certificate_id').references(() => nfseCertificates.id),
  externalInvoiceId: varchar('external_invoice_id', { length: 255 }),
  number: varchar('number', { length: 100 }),
  verificationCode: varchar('verification_code', { length: 100 }),
  status: nfseInvoiceStatusEnum('status').notNull().default('processing'),
  serviceDescription: varchar('service_description', { length: 500 }),
  serviceAmount: numeric('service_amount', { precision: 12, scale: 2 }),
  customerName: varchar('customer_name', { length: 255 }),
  customerCpfCnpj: varchar('customer_cpf_cnpj', { length: 18 }),
  issueDate: date('issue_date'),
  cancelledAt: timestamp('cancelled_at'),
  cancelReason: text('cancel_reason'),
  pdfUrl: text('pdf_url'),
  xmlUrl: text('xml_url'),
  payload: text('payload'),
  providerResponse: text('provider_response'),
  error: text('error'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export type Client = typeof clients.$inferSelect;
export type NewClient = typeof clients.$inferInsert;

export type Receivable = typeof receivables.$inferSelect;
export type NewReceivable = typeof receivables.$inferInsert;

export type Payable = typeof payables.$inferSelect;
export type NewPayable = typeof payables.$inferInsert;

export type Cobranca = typeof cobrancas.$inferSelect;
export type NewCobranca = typeof cobrancas.$inferInsert;

export type Contract = typeof contracts.$inferSelect;
export type NewContract = typeof contracts.$inferInsert;

export type Notification = typeof notifications.$inferSelect;
export type NewNotification = typeof notifications.$inferInsert;

export type NfseCertificate = typeof nfseCertificates.$inferSelect;
export type NewNfseCertificate = typeof nfseCertificates.$inferInsert;

export type NfseInvoice = typeof nfseInvoices.$inferSelect;
export type NewNfseInvoice = typeof nfseInvoices.$inferInsert;
