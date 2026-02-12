import { and, desc, eq } from 'drizzle-orm';
import { db } from '../../db/index.js';
import { nfseCertificates, nfseInvoices, type User } from '../../db/schema.js';
import { decryptSecret, encryptSecret, computeCertificateFingerprint } from './crypto.js';
import {
  cancelInvoiceInNfseBackend,
  getInvoiceFromNfseBackend,
  issueInvoiceInNfseBackend,
  listInvoicesFromNfseBackend,
  uploadCertificateToNfseBackend,
} from './client.js';
import { assertNfseModuleEnabled } from './config.js';
import type { NfseIssueInvoiceInput } from './types.js';

export interface SaveCertificateInput {
  pfxBase64: string;
  password: string;
  alias?: string | null;
  cpfCnpj?: string | null;
  syncWithProvider?: boolean;
}

export interface SaveCertificateResult {
  certificateId: string;
  externalCertificateId: string | null;
  status: 'active' | 'invalid' | 'revoked';
  certAlias: string | null;
  fingerprint: string;
  lastValidatedAt: Date | null;
}

export interface IssueInvoiceForUserInput extends NfseIssueInvoiceInput {
  syncCertificateInPayload?: boolean;
}

function toMoneyString(value: number): string {
  return value.toFixed(2);
}

function normalizeStatus(value: unknown): 'processing' | 'issued' | 'cancelled' | 'failed' {
  const normalized = String(value || '').trim().toLowerCase();
  if (normalized === 'issued') return 'issued';
  if (normalized === 'cancelled') return 'cancelled';
  if (normalized === 'failed') return 'failed';
  return 'processing';
}

function isValidIsoDate(value: string | undefined): boolean {
  return Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value));
}

export async function getCertificateByUserId(userId: string) {
  const rows = await db.select().from(nfseCertificates).where(eq(nfseCertificates.userId, userId)).limit(1);
  return rows[0] ?? null;
}

export async function saveCertificateForUser(user: User, input: SaveCertificateInput): Promise<SaveCertificateResult> {
  assertNfseModuleEnabled();

  const pfx = input.pfxBase64.trim();
  const password = input.password.trim();

  if (!pfx) {
    throw new Error('certificate_base64 is required');
  }

  if (!password) {
    throw new Error('certificate_password is required');
  }

  const now = new Date();
  const encryptedPfxBase64 = encryptSecret(pfx);
  const encryptedPassword = encryptSecret(password);
  const localFingerprint = computeCertificateFingerprint(pfx);

  let externalCertificateId: string | null = null;
  let status: 'active' | 'invalid' | 'revoked' = 'active';
  let providerError: string | null = null;
  let lastValidatedAt: Date | null = null;

  if (input.syncWithProvider !== false) {
    try {
      const providerResult = await uploadCertificateToNfseBackend({
        userId: user.id,
        pfxBase64: pfx,
        password,
        alias: input.alias || null,
        cpfCnpj: input.cpfCnpj || null,
      });
      externalCertificateId = providerResult.externalCertificateId ?? null;
      status = providerResult.status ?? 'active';
      lastValidatedAt = now;
    } catch (error) {
      providerError = error instanceof Error ? error.message : String(error);
      status = 'invalid';
    }
  }

  const current = await getCertificateByUserId(user.id);

  const values = {
    provider: 'external_nfse_backend',
    certificateType: 'A1',
    certAlias: input.alias || null,
    encryptedPfxBase64,
    encryptedPassword,
    certificateFingerprint: localFingerprint,
    externalCertificateId,
    status,
    lastValidatedAt,
    error: providerError,
    updatedAt: now,
  };

  let saved;
  if (current) {
    const [updated] = await db
      .update(nfseCertificates)
      .set(values)
      .where(and(eq(nfseCertificates.id, current.id), eq(nfseCertificates.userId, user.id)))
      .returning();
    saved = updated;
  } else {
    const [created] = await db
      .insert(nfseCertificates)
      .values({
        ...values,
        userId: user.id,
      })
      .returning();
    saved = created;
  }

  return {
    certificateId: saved.id,
    externalCertificateId: saved.externalCertificateId,
    status: saved.status,
    certAlias: saved.certAlias,
    fingerprint: saved.certificateFingerprint || localFingerprint,
    lastValidatedAt: saved.lastValidatedAt,
  };
}

export async function issueInvoiceForUser(user: User, input: IssueInvoiceForUserInput) {
  assertNfseModuleEnabled();

  if (!input.serviceDescription?.trim()) {
    throw new Error('serviceDescription is required');
  }

  if (!Number.isFinite(input.serviceAmount) || input.serviceAmount <= 0) {
    throw new Error('serviceAmount must be a positive number');
  }

  if (!input.customerName?.trim()) {
    throw new Error('customerName is required');
  }

  if (!input.customerCpfCnpj?.trim()) {
    throw new Error('customerCpfCnpj is required');
  }

  if (input.issueDate && !isValidIsoDate(input.issueDate)) {
    throw new Error('issueDate must be YYYY-MM-DD');
  }

  const certificate = await getCertificateByUserId(user.id);
  if (!certificate) {
    throw new Error('No certificate configured for this user');
  }

  if (certificate.status !== 'active') {
    throw new Error('Certificate is not active. Upload a valid certificate first.');
  }

  const decryptedPfx = decryptSecret(certificate.encryptedPfxBase64);
  const decryptedPassword = decryptSecret(certificate.encryptedPassword);

  const providerResult = await issueInvoiceInNfseBackend({
    userId: user.id,
    certificateExternalId: certificate.externalCertificateId,
    certificateBase64: input.syncCertificateInPayload === false ? null : decryptedPfx,
    certificatePassword: input.syncCertificateInPayload === false ? null : decryptedPassword,
    invoice: {
      serviceDescription: input.serviceDescription,
      serviceAmount: input.serviceAmount,
      issueDate: input.issueDate,
      customerName: input.customerName,
      customerCpfCnpj: input.customerCpfCnpj,
      customerEmail: input.customerEmail,
      serviceCode: input.serviceCode,
      municipalServiceCode: input.municipalServiceCode,
      cityCode: input.cityCode,
      reference: input.reference,
      notes: input.notes,
    },
  });

  if (!providerResult.externalInvoiceId) {
    throw new Error('NFSe backend did not return invoice id');
  }

  const now = new Date();
  const [created] = await db
    .insert(nfseInvoices)
    .values({
      userId: user.id,
      certificateId: certificate.id,
      externalInvoiceId: providerResult.externalInvoiceId,
      number: providerResult.number || null,
      verificationCode: providerResult.verificationCode || null,
      status: normalizeStatus(providerResult.status),
      serviceDescription: input.serviceDescription,
      serviceAmount: toMoneyString(input.serviceAmount),
      customerName: input.customerName,
      customerCpfCnpj: input.customerCpfCnpj,
      issueDate: providerResult.issueDate || input.issueDate || null,
      pdfUrl: providerResult.pdfUrl || null,
      xmlUrl: providerResult.xmlUrl || null,
      payload: JSON.stringify(input),
      providerResponse: providerResult.providerResponse ? JSON.stringify(providerResult.providerResponse) : null,
      error: null,
      updatedAt: now,
    })
    .returning();

  return created;
}

export async function cancelInvoiceForUser(params: {
  userId: string;
  invoiceId?: string;
  externalInvoiceId?: string;
  reason?: string | null;
}) {
  assertNfseModuleEnabled();

  const whereCondition = params.invoiceId
    ? and(eq(nfseInvoices.id, params.invoiceId), eq(nfseInvoices.userId, params.userId))
    : params.externalInvoiceId
      ? and(eq(nfseInvoices.externalInvoiceId, params.externalInvoiceId), eq(nfseInvoices.userId, params.userId))
      : null;

  if (!whereCondition) {
    throw new Error('invoiceId or externalInvoiceId is required');
  }

  const rows = await db.select().from(nfseInvoices).where(whereCondition).limit(1);
  const existing = rows[0];
  if (!existing) {
    throw new Error('Invoice not found');
  }

  if (!existing.externalInvoiceId) {
    throw new Error('Invoice has no external id to cancel');
  }

  const providerResult = await cancelInvoiceInNfseBackend({
    externalInvoiceId: existing.externalInvoiceId,
    reason: params.reason || null,
  });

  const [updated] = await db
    .update(nfseInvoices)
    .set({
      status: normalizeStatus(providerResult.status),
      cancelledAt: new Date(),
      cancelReason: params.reason || providerResult.cancelReason || null,
      providerResponse: providerResult.providerResponse
        ? JSON.stringify(providerResult.providerResponse)
        : existing.providerResponse,
      updatedAt: new Date(),
    })
    .where(and(eq(nfseInvoices.id, existing.id), eq(nfseInvoices.userId, params.userId)))
    .returning();

  return updated;
}

export async function getInvoiceByIdForUser(params: {
  userId: string;
  invoiceId?: string;
  externalInvoiceId?: string;
  syncFromProvider?: boolean;
}) {
  const whereCondition = params.invoiceId
    ? and(eq(nfseInvoices.id, params.invoiceId), eq(nfseInvoices.userId, params.userId))
    : params.externalInvoiceId
      ? and(eq(nfseInvoices.externalInvoiceId, params.externalInvoiceId), eq(nfseInvoices.userId, params.userId))
      : null;

  if (!whereCondition) {
    throw new Error('invoiceId or externalInvoiceId is required');
  }

  const rows = await db.select().from(nfseInvoices).where(whereCondition).limit(1);
  const existing = rows[0] ?? null;

  if (!existing) {
    throw new Error('Invoice not found');
  }

  if (!params.syncFromProvider || !existing.externalInvoiceId) {
    return existing;
  }

  const providerInvoice = await getInvoiceFromNfseBackend(existing.externalInvoiceId);

  const [updated] = await db
    .update(nfseInvoices)
    .set({
      status: normalizeStatus(providerInvoice.status),
      number: providerInvoice.number || existing.number,
      verificationCode: providerInvoice.verificationCode || existing.verificationCode,
      serviceDescription: providerInvoice.serviceDescription || existing.serviceDescription,
      serviceAmount: providerInvoice.serviceAmount != null
        ? toMoneyString(providerInvoice.serviceAmount)
        : existing.serviceAmount,
      customerName: providerInvoice.customerName || existing.customerName,
      customerCpfCnpj: providerInvoice.customerCpfCnpj || existing.customerCpfCnpj,
      issueDate: providerInvoice.issueDate || existing.issueDate,
      pdfUrl: providerInvoice.pdfUrl || existing.pdfUrl,
      xmlUrl: providerInvoice.xmlUrl || existing.xmlUrl,
      providerResponse: providerInvoice.providerResponse
        ? JSON.stringify(providerInvoice.providerResponse)
        : existing.providerResponse,
      updatedAt: new Date(),
    })
    .where(and(eq(nfseInvoices.id, existing.id), eq(nfseInvoices.userId, params.userId)))
    .returning();

  return updated;
}

export async function listInvoicesForUser(params: {
  userId: string;
  status?: string;
  limit?: number;
  syncFromProvider?: boolean;
}) {
  const maxLimit = params.limit && params.limit > 0 ? Math.min(params.limit, 100) : 50;

  if (params.syncFromProvider) {
    const externalInvoices = await listInvoicesFromNfseBackend({
      userId: params.userId,
      status: params.status,
      limit: maxLimit,
    });

    for (const invoice of externalInvoices) {
      await upsertExternalInvoice(params.userId, invoice);
    }
  }

  const conditions = [eq(nfseInvoices.userId, params.userId)];
  if (params.status) {
    conditions.push(eq(nfseInvoices.status, normalizeStatus(params.status)));
  }

  return db
    .select()
    .from(nfseInvoices)
    .where(and(...conditions))
    .orderBy(desc(nfseInvoices.createdAt))
    .limit(maxLimit);
}

async function upsertExternalInvoice(
  userId: string,
  invoice: {
    externalInvoiceId: string;
    status: string;
    number?: string | null;
    verificationCode?: string | null;
    serviceDescription?: string | null;
    serviceAmount?: number | null;
    customerName?: string | null;
    customerCpfCnpj?: string | null;
    issueDate?: string | null;
    pdfUrl?: string | null;
    xmlUrl?: string | null;
    providerResponse?: unknown;
  }
): Promise<void> {
  const existing = await db
    .select()
    .from(nfseInvoices)
    .where(and(eq(nfseInvoices.userId, userId), eq(nfseInvoices.externalInvoiceId, invoice.externalInvoiceId)))
    .limit(1);

  const values = {
    userId,
    externalInvoiceId: invoice.externalInvoiceId,
    status: normalizeStatus(invoice.status),
    number: invoice.number || null,
    verificationCode: invoice.verificationCode || null,
    serviceDescription: invoice.serviceDescription || null,
    serviceAmount: invoice.serviceAmount != null ? toMoneyString(invoice.serviceAmount) : null,
    customerName: invoice.customerName || null,
    customerCpfCnpj: invoice.customerCpfCnpj || null,
    issueDate: invoice.issueDate || null,
    pdfUrl: invoice.pdfUrl || null,
    xmlUrl: invoice.xmlUrl || null,
    providerResponse: invoice.providerResponse ? JSON.stringify(invoice.providerResponse) : null,
    updatedAt: new Date(),
  };

  if (existing[0]) {
    await db
      .update(nfseInvoices)
      .set(values)
      .where(and(eq(nfseInvoices.id, existing[0].id), eq(nfseInvoices.userId, userId)));
    return;
  }

  await db.insert(nfseInvoices).values(values);
}
