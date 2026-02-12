import { assertNfseApiConfigured, nfseConfig } from './config.js';
import type {
  NfseCancelInvoiceResult,
  NfseExternalInvoice,
  NfseIssueInvoiceInput,
  NfseIssueInvoiceResult,
  NfseUploadCertificateResult,
} from './types.js';

interface RequestOptions {
  method: 'GET' | 'POST';
  path: string;
  body?: Record<string, unknown>;
}

interface ExternalResponse {
  success?: boolean;
  data?: Record<string, unknown>;
  error?: string;
  [key: string]: unknown;
}

async function requestExternal(options: RequestOptions): Promise<Record<string, unknown>> {
  assertNfseApiConfigured();
  const url = `${nfseConfig.apiBaseUrl.replace(/\/$/, '')}${options.path}`;

  const response = await fetch(url, {
    method: options.method,
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': nfseConfig.apiKey,
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });

  const rawText = await response.text();
  let parsed: ExternalResponse | null = null;
  try {
    parsed = rawText ? (JSON.parse(rawText) as ExternalResponse) : null;
  } catch {
    parsed = null;
  }

  if (!response.ok) {
    throw new Error(parsed?.error || `NFSe backend request failed (${response.status})`);
  }

  if (parsed?.data && typeof parsed.data === 'object') {
    return parsed.data;
  }

  if (parsed && typeof parsed === 'object') {
    return parsed as Record<string, unknown>;
  }

  return {};
}

function normalizeStatus(value: unknown): 'processing' | 'issued' | 'cancelled' | 'failed' {
  const normalized = String(value || '').trim().toLowerCase();
  if (normalized === 'issued' || normalized === 'emitida' || normalized === 'authorized') {
    return 'issued';
  }
  if (normalized === 'cancelled' || normalized === 'canceled' || normalized === 'cancelada') {
    return 'cancelled';
  }
  if (normalized === 'failed' || normalized === 'error' || normalized === 'erro') {
    return 'failed';
  }
  return 'processing';
}

function asString(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  if (typeof value === 'number' || typeof value === 'bigint') {
    return String(value);
  }

  return null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }

  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

export async function uploadCertificateToNfseBackend(params: {
  userId: string;
  pfxBase64: string;
  password: string;
  alias?: string | null;
  cpfCnpj?: string | null;
}): Promise<NfseUploadCertificateResult> {
  const data = await requestExternal({
    method: 'POST',
    path: '/certificates',
    body: {
      userId: params.userId,
      certificateBase64: params.pfxBase64,
      certificatePassword: params.password,
      alias: params.alias,
      cpfCnpj: params.cpfCnpj,
    },
  });

  const status = asString(data.status)?.toLowerCase();
  return {
    externalCertificateId: asString(data.certificateId) || asString(data.id),
    status: status === 'active' || status === 'invalid' || status === 'revoked' ? status : null,
    fingerprint: asString(data.fingerprint),
    providerResponse: data,
  };
}

export async function issueInvoiceInNfseBackend(params: {
  userId: string;
  certificateExternalId?: string | null;
  certificateBase64?: string | null;
  certificatePassword?: string | null;
  invoice: NfseIssueInvoiceInput;
}): Promise<NfseIssueInvoiceResult> {
  const data = await requestExternal({
    method: 'POST',
    path: '/invoices',
    body: {
      userId: params.userId,
      certificateExternalId: params.certificateExternalId,
      certificateBase64: params.certificateBase64,
      certificatePassword: params.certificatePassword,
      invoice: {
        serviceDescription: params.invoice.serviceDescription,
        serviceAmount: params.invoice.serviceAmount,
        issueDate: params.invoice.issueDate,
        customerName: params.invoice.customerName,
        customerCpfCnpj: params.invoice.customerCpfCnpj,
        customerEmail: params.invoice.customerEmail,
        serviceCode: params.invoice.serviceCode,
        municipalServiceCode: params.invoice.municipalServiceCode,
        cityCode: params.invoice.cityCode,
        reference: params.invoice.reference,
        notes: params.invoice.notes,
      },
    },
  });

  return {
    externalInvoiceId: asString(data.invoiceId) || asString(data.id) || '',
    status: normalizeStatus(data.status),
    number: asString(data.number),
    verificationCode: asString(data.verificationCode),
    pdfUrl: asString(data.pdfUrl),
    xmlUrl: asString(data.xmlUrl),
    issueDate: asString(data.issueDate),
    providerResponse: data,
  };
}

export async function cancelInvoiceInNfseBackend(params: {
  externalInvoiceId: string;
  reason?: string | null;
}): Promise<NfseCancelInvoiceResult> {
  const data = await requestExternal({
    method: 'POST',
    path: `/invoices/${encodeURIComponent(params.externalInvoiceId)}/cancel`,
    body: {
      reason: params.reason || null,
    },
  });

  return {
    externalInvoiceId: asString(data.invoiceId) || params.externalInvoiceId,
    status: normalizeStatus(data.status || 'cancelled'),
    cancelReason: asString(data.reason),
    providerResponse: data,
  };
}

export async function getInvoiceFromNfseBackend(externalInvoiceId: string): Promise<NfseExternalInvoice> {
  const data = await requestExternal({
    method: 'GET',
    path: `/invoices/${encodeURIComponent(externalInvoiceId)}`,
  });

  return {
    externalInvoiceId: asString(data.invoiceId) || externalInvoiceId,
    status: normalizeStatus(data.status),
    number: asString(data.number),
    verificationCode: asString(data.verificationCode),
    serviceDescription: asString(data.serviceDescription),
    serviceAmount: asNumber(data.serviceAmount),
    customerName: asString(data.customerName),
    customerCpfCnpj: asString(data.customerCpfCnpj),
    issueDate: asString(data.issueDate),
    pdfUrl: asString(data.pdfUrl),
    xmlUrl: asString(data.xmlUrl),
    providerResponse: data,
  };
}

export async function listInvoicesFromNfseBackend(params: {
  userId: string;
  limit?: number;
  status?: string;
}): Promise<NfseExternalInvoice[]> {
  const query = new URLSearchParams({ userId: params.userId });
  if (params.limit && params.limit > 0) {
    query.set('limit', String(params.limit));
  }
  if (params.status) {
    query.set('status', params.status);
  }

  const data = await requestExternal({
    method: 'GET',
    path: `/invoices?${query.toString()}`,
  });

  const items = Array.isArray(data.items)
    ? data.items
    : Array.isArray(data.invoices)
      ? data.invoices
      : [];

  return items
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map((item) => ({
      externalInvoiceId: asString(item.invoiceId) || asString(item.id) || '',
      status: normalizeStatus(item.status),
      number: asString(item.number),
      verificationCode: asString(item.verificationCode),
      serviceDescription: asString(item.serviceDescription),
      serviceAmount: asNumber(item.serviceAmount),
      customerName: asString(item.customerName),
      customerCpfCnpj: asString(item.customerCpfCnpj),
      issueDate: asString(item.issueDate),
      pdfUrl: asString(item.pdfUrl),
      xmlUrl: asString(item.xmlUrl),
      providerResponse: item,
    }))
    .filter((item) => item.externalInvoiceId.length > 0);
}
