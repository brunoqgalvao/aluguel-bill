export type NfseExternalInvoiceStatus = 'processing' | 'issued' | 'cancelled' | 'failed';

export interface NfseIssueInvoiceInput {
  serviceDescription: string;
  serviceAmount: number;
  issueDate?: string;
  customerName: string;
  customerCpfCnpj: string;
  customerEmail?: string;
  serviceCode?: string;
  municipalServiceCode?: string;
  cityCode?: string;
  reference?: string;
  notes?: string;
}

export interface NfseIssueInvoiceResult {
  externalInvoiceId: string;
  status: NfseExternalInvoiceStatus;
  number?: string | null;
  verificationCode?: string | null;
  pdfUrl?: string | null;
  xmlUrl?: string | null;
  providerResponse?: unknown;
  issueDate?: string | null;
}

export interface NfseCancelInvoiceResult {
  externalInvoiceId: string;
  status: NfseExternalInvoiceStatus;
  cancelReason?: string | null;
  providerResponse?: unknown;
}

export interface NfseExternalInvoice {
  externalInvoiceId: string;
  status: NfseExternalInvoiceStatus;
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

export interface NfseUploadCertificateResult {
  externalCertificateId?: string | null;
  status?: 'active' | 'invalid' | 'revoked' | null;
  fingerprint?: string | null;
  providerResponse?: unknown;
}
