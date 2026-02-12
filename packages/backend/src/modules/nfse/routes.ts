import { Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.js';
import { users } from '../../db/schema.js';
import { nfseConfig } from './config.js';
import {
  cancelInvoiceForUser,
  getCertificateByUserId,
  getInvoiceByIdForUser,
  issueInvoiceForUser,
  listInvoicesForUser,
  saveCertificateForUser,
} from './service.js';
import { sendNfseCertificateFlow, sendNfseIssueFlow } from './whatsapp-flow.js';

async function resolveUser(phone: string) {
  const result = await db.select().from(users).where(eq(users.phone, phone)).limit(1);
  return result[0] ?? null;
}

function ensureEnabled(res: Response): boolean {
  if (!nfseConfig.enabled) {
    res.status(404).json({ success: false, error: 'NFSe module is disabled' });
    return false;
  }
  return true;
}

const uploadCertificateSchema = z.object({
  phone: z.string().min(1),
  certificateBase64: z.string().min(1),
  certificatePassword: z.string().min(1),
  certificateAlias: z.string().optional(),
  cpfCnpj: z.string().optional(),
  syncWithProvider: z.boolean().optional(),
});

export async function handleNfseUploadCertificate(req: Request, res: Response) {
  if (!ensureEnabled(res)) return;

  try {
    const body = uploadCertificateSchema.parse(req.body);
    const user = await resolveUser(body.phone);
    if (!user) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    const result = await saveCertificateForUser(user, {
      pfxBase64: body.certificateBase64,
      password: body.certificatePassword,
      alias: body.certificateAlias,
      cpfCnpj: body.cpfCnpj,
      syncWithProvider: body.syncWithProvider,
    });

    return res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }

    console.error('NFSe upload certificate error:', error);
    return res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleNfseCertificateStatus(req: Request, res: Response) {
  if (!ensureEnabled(res)) return;

  try {
    const phone = req.query.phone as string;
    if (!phone) {
      return res.status(400).json({ success: false, error: 'phone query param required' });
    }

    const user = await resolveUser(phone);
    if (!user) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    const certificate = await getCertificateByUserId(user.id);
    if (!certificate) {
      return res.json({ success: true, data: { configured: false } });
    }

    return res.json({
      success: true,
      data: {
        configured: true,
        id: certificate.id,
        status: certificate.status,
        certAlias: certificate.certAlias,
        certificateFingerprint: certificate.certificateFingerprint,
        externalCertificateId: certificate.externalCertificateId,
        lastValidatedAt: certificate.lastValidatedAt,
        error: certificate.error,
        updatedAt: certificate.updatedAt,
      },
    });
  } catch (error) {
    console.error('NFSe certificate status error:', error);
    return res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

const issueInvoiceSchema = z.object({
  phone: z.string().min(1),
  serviceDescription: z.string().min(1),
  serviceAmount: z.number().positive(),
  issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  customerName: z.string().min(1),
  customerCpfCnpj: z.string().min(1),
  customerEmail: z.string().email().optional(),
  serviceCode: z.string().optional(),
  municipalServiceCode: z.string().optional(),
  cityCode: z.string().optional(),
  reference: z.string().optional(),
  notes: z.string().optional(),
  syncCertificateInPayload: z.boolean().optional(),
});

export async function handleNfseIssueInvoice(req: Request, res: Response) {
  if (!ensureEnabled(res)) return;

  try {
    const body = issueInvoiceSchema.parse(req.body);
    const user = await resolveUser(body.phone);
    if (!user) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    const invoice = await issueInvoiceForUser(user, {
      serviceDescription: body.serviceDescription,
      serviceAmount: body.serviceAmount,
      issueDate: body.issueDate,
      customerName: body.customerName,
      customerCpfCnpj: body.customerCpfCnpj,
      customerEmail: body.customerEmail,
      serviceCode: body.serviceCode,
      municipalServiceCode: body.municipalServiceCode,
      cityCode: body.cityCode,
      reference: body.reference,
      notes: body.notes,
      syncCertificateInPayload: body.syncCertificateInPayload,
    });

    return res.json({ success: true, data: invoice });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }

    console.error('NFSe issue invoice error:', error);
    return res.status(500).json({ success: false, error: error instanceof Error ? error.message : 'Internal server error' });
  }
}

export async function handleNfseListInvoices(req: Request, res: Response) {
  if (!ensureEnabled(res)) return;

  try {
    const phone = req.query.phone as string;
    if (!phone) {
      return res.status(400).json({ success: false, error: 'phone query param required' });
    }

    const user = await resolveUser(phone);
    if (!user) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
    const syncFromProvider = req.query.syncFromProvider === 'true';

    const invoices = await listInvoicesForUser({
      userId: user.id,
      status,
      limit: Number.isFinite(limit) ? limit : undefined,
      syncFromProvider,
    });

    return res.json({ success: true, data: invoices });
  } catch (error) {
    console.error('NFSe list invoices error:', error);
    return res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleNfseGetInvoice(req: Request, res: Response) {
  if (!ensureEnabled(res)) return;

  try {
    const invoiceId = req.params.id as string;
    const phone = req.query.phone as string;
    if (!phone) {
      return res.status(400).json({ success: false, error: 'phone query param required' });
    }

    const user = await resolveUser(phone);
    if (!user) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    const syncFromProvider = req.query.syncFromProvider === 'true';
    const invoice = await getInvoiceByIdForUser({
      userId: user.id,
      invoiceId,
      syncFromProvider,
    });

    return res.json({ success: true, data: invoice });
  } catch (error) {
    console.error('NFSe get invoice error:', error);
    return res.status(404).json({ success: false, error: error instanceof Error ? error.message : 'Invoice not found' });
  }
}

const cancelInvoiceSchema = z.object({
  phone: z.string().min(1),
  reason: z.string().optional(),
  externalInvoiceId: z.string().optional(),
});

export async function handleNfseCancelInvoice(req: Request, res: Response) {
  if (!ensureEnabled(res)) return;

  try {
    const invoiceId = req.params.id as string;
    const body = cancelInvoiceSchema.parse(req.body);
    const user = await resolveUser(body.phone);
    if (!user) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    const invoice = await cancelInvoiceForUser({
      userId: user.id,
      invoiceId,
      externalInvoiceId: body.externalInvoiceId,
      reason: body.reason,
    });

    return res.json({ success: true, data: invoice });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }

    console.error('NFSe cancel invoice error:', error);
    return res.status(500).json({ success: false, error: error instanceof Error ? error.message : 'Internal server error' });
  }
}

const startFlowSchema = z.object({
  phone: z.string().min(1),
});

export async function handleNfseStartCertificateFlow(req: Request, res: Response) {
  if (!ensureEnabled(res)) return;

  try {
    const body = startFlowSchema.parse(req.body);
    const sent = await sendNfseCertificateFlow(body.phone);
    if (!sent) {
      return res.status(400).json({ success: false, error: 'Certificate flow not configured or failed to send' });
    }

    return res.json({ success: true });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }

    console.error('NFSe start certificate flow error:', error);
    return res.status(500).json({ success: false, error: 'Internal server error' });
  }
}

export async function handleNfseStartIssueFlow(req: Request, res: Response) {
  if (!ensureEnabled(res)) return;

  try {
    const body = startFlowSchema.parse(req.body);
    const sent = await sendNfseIssueFlow(body.phone);
    if (!sent) {
      return res.status(400).json({ success: false, error: 'Issue flow not configured or failed to send' });
    }

    return res.json({ success: true });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Invalid request', details: error.errors });
    }

    console.error('NFSe start issue flow error:', error);
    return res.status(500).json({ success: false, error: 'Internal server error' });
  }
}
