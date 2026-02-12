import { eq } from 'drizzle-orm';
import { db } from '../../db/index.js';
import { users } from '../../db/schema.js';
import { getOrCreateUser } from '../../services/chat/persistence.js';
import { sendWhatsAppFlowMessage, sendWhatsAppText } from '../../services/zap-gateway.js';
import { nfseConfig } from './config.js';
import { issueInvoiceForUser, saveCertificateForUser } from './service.js';

interface FlowLaunchInput {
  phone: string;
  flowId: string;
  mode: 'draft' | 'published';
  tokenPrefix: string;
  headerText: string;
  bodyText: string;
  ctaText: string;
  footerText: string;
}

interface FlowReplyInput {
  phone: string;
  payload: Record<string, unknown>;
}

function normalizeString(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  if (typeof value === 'number' || typeof value === 'bigint') {
    return String(value);
  }

  return null;
}

function normalizeNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }

    // Support both "1234.56" and "1.234,56".
    const normalized = trimmed.includes(',') ? trimmed.replace(/\./g, '').replace(',', '.') : trimmed;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

function extractString(payload: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(payload, key)) {
      const value = normalizeString(payload[key]);
      if (value) {
        return value;
      }
    }
  }

  for (const value of Object.values(payload)) {
    if (value && typeof value === 'object') {
      const nested = extractString(value as Record<string, unknown>, keys);
      if (nested) {
        return nested;
      }
    }
  }

  return null;
}

function extractNumber(payload: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(payload, key)) {
      const value = normalizeNumber(payload[key]);
      if (value !== null) {
        return value;
      }
    }
  }

  for (const value of Object.values(payload)) {
    if (value && typeof value === 'object') {
      const nested = extractNumber(value as Record<string, unknown>, keys);
      if (nested !== null) {
        return nested;
      }
    }
  }

  return null;
}

function resolveFlowToken(payload: Record<string, unknown>): string {
  return (
    extractString(payload, ['flow_token', 'flowToken']) ||
    extractString(payload, ['token']) ||
    ''
  );
}

function isCertificateFlow(payload: Record<string, unknown>): boolean {
  const token = resolveFlowToken(payload).toLowerCase();
  if (token.includes('nfse-cert')) {
    return true;
  }

  return Boolean(
    extractString(payload, ['certificate_base64', 'cert_base64', 'pfx_base64', 'certificado_base64']) ||
    extractString(payload, ['certificate_password', 'cert_password', 'pfx_password', 'senha_certificado'])
  );
}

function isIssueFlow(payload: Record<string, unknown>): boolean {
  const token = resolveFlowToken(payload).toLowerCase();
  if (token.includes('nfse-issue')) {
    return true;
  }

  return Boolean(
    extractString(payload, ['service_description', 'descricao_servico', 'description']) &&
    extractNumber(payload, ['service_amount', 'valor_servico', 'amount'])
  );
}

async function sendFlowWithFallback(input: FlowLaunchInput): Promise<boolean> {
  const flowToken = `${input.tokenPrefix}-${input.phone}-${Date.now()}`;

  const sentPrimary = await sendWhatsAppFlowMessage(input.phone, {
    flowId: input.flowId,
    flowToken,
    mode: input.mode,
    headerText: input.headerText,
    bodyText: input.bodyText,
    ctaText: input.ctaText,
    footerText: input.footerText,
  });

  if (sentPrimary) {
    return true;
  }

  if (input.mode !== 'published') {
    return false;
  }

  return sendWhatsAppFlowMessage(input.phone, {
    flowId: input.flowId,
    flowToken,
    mode: 'draft',
    headerText: input.headerText,
    bodyText: input.bodyText,
    ctaText: input.ctaText,
    footerText: input.footerText,
  });
}

export async function sendNfseCertificateFlow(phone: string): Promise<boolean> {
  if (!nfseConfig.certificateFlowId) {
    return false;
  }

  return sendFlowWithFallback({
    phone,
    flowId: nfseConfig.certificateFlowId,
    mode: nfseConfig.certificateFlowMode,
    tokenPrefix: 'lev-nfse-cert',
    headerText: 'Certificado Digital',
    bodyText: 'Envie os dados do seu certificado A1 para habilitar emissao de NFS-e.',
    ctaText: 'Subir certificado',
    footerText: 'Lev NFSe',
  });
}

export async function sendNfseIssueFlow(phone: string): Promise<boolean> {
  if (!nfseConfig.issueFlowId) {
    return false;
  }

  return sendFlowWithFallback({
    phone,
    flowId: nfseConfig.issueFlowId,
    mode: nfseConfig.issueFlowMode,
    tokenPrefix: 'lev-nfse-issue',
    headerText: 'Emitir NFS-e',
    bodyText: 'Preencha os dados da nota de servico para emissao.',
    ctaText: 'Emitir nota',
    footerText: 'Lev NFSe',
  });
}

export async function maybeHandleNfseFlowReply(input: FlowReplyInput): Promise<boolean> {
  if (!nfseConfig.enabled) {
    return false;
  }

  const payload = input.payload;
  if (!payload || typeof payload !== 'object') {
    return false;
  }

  if (isCertificateFlow(payload)) {
    const certBase64 = extractString(payload, ['certificate_base64', 'cert_base64', 'pfx_base64', 'certificado_base64']);
    const certPassword = extractString(payload, ['certificate_password', 'cert_password', 'pfx_password', 'senha_certificado']);
    const certAlias = extractString(payload, ['certificate_alias', 'cert_alias', 'apelido']);
    const cpfCnpj = extractString(payload, ['cpf_cnpj', 'cnpj', 'cpfCnpj']);

    if (!certBase64 || !certPassword) {
      await sendWhatsAppText(input.phone, 'Nao consegui ler os dados do certificado. Tente preencher o flow novamente.');
      return true;
    }

    const { user } = await getOrCreateUser(input.phone, new Date());
    const result = await saveCertificateForUser(user, {
      pfxBase64: certBase64,
      password: certPassword,
      alias: certAlias,
      cpfCnpj,
      syncWithProvider: true,
    });

    await sendWhatsAppText(
      input.phone,
      `Certificado salvo com sucesso. Status: ${result.status}. Agora voce ja pode pedir para emitir NFS-e.`
    );
    return true;
  }

  if (isIssueFlow(payload)) {
    const rows = await db.select().from(users).where(eq(users.phone, input.phone)).limit(1);
    const user = rows[0];

    if (!user) {
      await sendWhatsAppText(input.phone, 'Nao encontrei seu cadastro. Envie qualquer mensagem para iniciar seu perfil e tente novamente.');
      return true;
    }

    const serviceDescription = extractString(payload, ['service_description', 'descricao_servico', 'description']);
    const serviceAmount = extractNumber(payload, ['service_amount', 'valor_servico', 'amount']);
    const customerName = extractString(payload, ['customer_name', 'tomador_nome', 'cliente_nome']);
    const customerCpfCnpj = extractString(payload, ['customer_cpf_cnpj', 'tomador_cpf_cnpj', 'cliente_cpf_cnpj']);
    const customerEmail = extractString(payload, ['customer_email', 'tomador_email', 'cliente_email']);
    const issueDate = extractString(payload, ['issue_date', 'data_emissao']);
    const serviceCode = extractString(payload, ['service_code', 'codigo_servico']);
    const municipalServiceCode = extractString(payload, ['municipal_service_code', 'codigo_servico_municipal']);
    const cityCode = extractString(payload, ['city_code', 'codigo_municipio']);
    const reference = extractString(payload, ['reference', 'referencia']);
    const notes = extractString(payload, ['notes', 'observacoes']);

    if (!serviceDescription || !serviceAmount || !customerName || !customerCpfCnpj) {
      await sendWhatsAppText(input.phone, 'Faltaram dados obrigatorios para emitir a nota. Preencha descricao, valor, tomador e CPF/CNPJ.');
      return true;
    }

    const invoice = await issueInvoiceForUser(user, {
      serviceDescription,
      serviceAmount,
      customerName,
      customerCpfCnpj,
      customerEmail: customerEmail || undefined,
      issueDate: issueDate || undefined,
      serviceCode: serviceCode || undefined,
      municipalServiceCode: municipalServiceCode || undefined,
      cityCode: cityCode || undefined,
      reference: reference || undefined,
      notes: notes || undefined,
    });

    const amountBr = Number(invoice.serviceAmount).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    const numberLabel = invoice.number ? `NFS-e ${invoice.number}` : `ID ${invoice.id}`;
    const pdfText = invoice.pdfUrl ? `\nPDF: ${invoice.pdfUrl}` : '';

    await sendWhatsAppText(
      input.phone,
      `Nota emitida com sucesso (${numberLabel}) para ${invoice.customerName} no valor de ${amountBr}.${pdfText}`
    );
    return true;
  }

  return false;
}
