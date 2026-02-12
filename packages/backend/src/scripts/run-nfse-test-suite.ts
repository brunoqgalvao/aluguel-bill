import 'dotenv/config';
import { strict as assert } from 'node:assert';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import { eq } from 'drizzle-orm';

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not set');
}

process.env.NFSE_MODULE_ENABLED = 'true';
process.env.NFSE_API_KEY = process.env.NFSE_API_KEY || 'test-nfse-key';
process.env.NFSE_CERT_ENCRYPTION_KEY = process.env.NFSE_CERT_ENCRYPTION_KEY || Buffer.alloc(32, 7).toString('base64');

const MOCK_PORT = Number(process.env.NFSE_TEST_MOCK_PORT || 3915);
process.env.NFSE_API_BASE_URL = process.env.NFSE_API_BASE_URL || `http://127.0.0.1:${MOCK_PORT}`;

const sql = neon(process.env.DATABASE_URL);

async function ensureNfseTablesExist(): Promise<void> {
  await sql(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'nfse_certificate_status') THEN
        CREATE TYPE nfse_certificate_status AS ENUM ('active', 'invalid', 'revoked');
      END IF;

      IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'nfse_invoice_status') THEN
        CREATE TYPE nfse_invoice_status AS ENUM ('processing', 'issued', 'cancelled', 'failed');
      END IF;
    END
    $$;
  `);

  await sql(`
    CREATE TABLE IF NOT EXISTS nfse_certificates (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id) UNIQUE,
      provider varchar(100) NOT NULL DEFAULT 'external_nfse_backend',
      certificate_type varchar(20) NOT NULL DEFAULT 'A1',
      cert_alias varchar(255),
      encrypted_pfx_base64 text NOT NULL,
      encrypted_password text NOT NULL,
      certificate_fingerprint varchar(128),
      external_certificate_id varchar(255),
      status nfse_certificate_status NOT NULL DEFAULT 'active',
      last_validated_at timestamp,
      error text,
      created_at timestamp NOT NULL DEFAULT now(),
      updated_at timestamp NOT NULL DEFAULT now()
    );
  `);

  await sql(`
    CREATE TABLE IF NOT EXISTS nfse_invoices (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id),
      certificate_id uuid REFERENCES nfse_certificates(id),
      external_invoice_id varchar(255),
      number varchar(100),
      verification_code varchar(100),
      status nfse_invoice_status NOT NULL DEFAULT 'processing',
      service_description varchar(500),
      service_amount numeric(12,2),
      customer_name varchar(255),
      customer_cpf_cnpj varchar(18),
      issue_date date,
      cancelled_at timestamp,
      cancel_reason text,
      pdf_url text,
      xml_url text,
      payload text,
      provider_response text,
      error text,
      created_at timestamp NOT NULL DEFAULT now(),
      updated_at timestamp NOT NULL DEFAULT now()
    );
  `);

  await sql(`ALTER TABLE nfse_certificates ADD COLUMN IF NOT EXISTS cert_alias varchar(255)`);
  await sql(`ALTER TABLE nfse_certificates ADD COLUMN IF NOT EXISTS encrypted_pfx_base64 text`);
  await sql(`ALTER TABLE nfse_certificates ADD COLUMN IF NOT EXISTS encrypted_password text`);
  await sql(`ALTER TABLE nfse_certificates ADD COLUMN IF NOT EXISTS certificate_fingerprint varchar(128)`);
  await sql(`ALTER TABLE nfse_certificates ADD COLUMN IF NOT EXISTS external_certificate_id varchar(255)`);
  await sql(`ALTER TABLE nfse_certificates ADD COLUMN IF NOT EXISTS status nfse_certificate_status NOT NULL DEFAULT 'active'`);
  await sql(`ALTER TABLE nfse_certificates ADD COLUMN IF NOT EXISTS last_validated_at timestamp`);
  await sql(`ALTER TABLE nfse_certificates ADD COLUMN IF NOT EXISTS error text`);

  await sql(`ALTER TABLE nfse_invoices ADD COLUMN IF NOT EXISTS certificate_id uuid REFERENCES nfse_certificates(id)`);
  await sql(`ALTER TABLE nfse_invoices ADD COLUMN IF NOT EXISTS external_invoice_id varchar(255)`);
  await sql(`ALTER TABLE nfse_invoices ADD COLUMN IF NOT EXISTS number varchar(100)`);
  await sql(`ALTER TABLE nfse_invoices ADD COLUMN IF NOT EXISTS verification_code varchar(100)`);
  await sql(`ALTER TABLE nfse_invoices ADD COLUMN IF NOT EXISTS status nfse_invoice_status NOT NULL DEFAULT 'processing'`);
  await sql(`ALTER TABLE nfse_invoices ADD COLUMN IF NOT EXISTS service_description varchar(500)`);
  await sql(`ALTER TABLE nfse_invoices ADD COLUMN IF NOT EXISTS service_amount numeric(12,2)`);
  await sql(`ALTER TABLE nfse_invoices ADD COLUMN IF NOT EXISTS customer_name varchar(255)`);
  await sql(`ALTER TABLE nfse_invoices ADD COLUMN IF NOT EXISTS customer_cpf_cnpj varchar(18)`);
  await sql(`ALTER TABLE nfse_invoices ADD COLUMN IF NOT EXISTS issue_date date`);
  await sql(`ALTER TABLE nfse_invoices ADD COLUMN IF NOT EXISTS cancelled_at timestamp`);
  await sql(`ALTER TABLE nfse_invoices ADD COLUMN IF NOT EXISTS cancel_reason text`);
  await sql(`ALTER TABLE nfse_invoices ADD COLUMN IF NOT EXISTS pdf_url text`);
  await sql(`ALTER TABLE nfse_invoices ADD COLUMN IF NOT EXISTS xml_url text`);
  await sql(`ALTER TABLE nfse_invoices ADD COLUMN IF NOT EXISTS payload text`);
  await sql(`ALTER TABLE nfse_invoices ADD COLUMN IF NOT EXISTS provider_response text`);
  await sql(`ALTER TABLE nfse_invoices ADD COLUMN IF NOT EXISTS error text`);

  await sql(`CREATE INDEX IF NOT EXISTS nfse_certificates_user_id_idx ON nfse_certificates(user_id)`);
  await sql(`CREATE INDEX IF NOT EXISTS nfse_invoices_user_id_idx ON nfse_invoices(user_id)`);
  await sql(`CREATE INDEX IF NOT EXISTS nfse_invoices_external_id_idx ON nfse_invoices(external_invoice_id)`);

  const rows = await sql(`
    SELECT
      to_regclass('public.nfse_certificates') AS nfse_certificates,
      to_regclass('public.nfse_invoices') AS nfse_invoices
  `);

  const row = rows[0] as Record<string, unknown> | undefined;
  if (!row?.nfse_certificates || !row?.nfse_invoices) {
    throw new Error('NFSe tables not found. Run: pnpm --filter backend db:push');
  }
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  if (chunks.length === 0) {
    return {};
  }

  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) {
    return {};
  }

  return JSON.parse(raw) as Record<string, unknown>;
}

function sendJson(res: ServerResponse, statusCode: number, payload: Record<string, unknown>): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(payload));
}

async function createMockNfseBackend(port: number): Promise<() => Promise<void>> {
  const issuedInvoices = new Map<string, Record<string, unknown>>();
  let invoiceSequence = 0;

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);
      const method = req.method || 'GET';

      if (req.headers['x-api-key'] !== process.env.NFSE_API_KEY) {
        sendJson(res, 401, { success: false, error: 'invalid api key' });
        return;
      }

      if (method === 'POST' && url.pathname === '/certificates') {
        const body = await readJsonBody(req);
        const certificateBase64 = String(body.certificateBase64 || '');
        const certificatePassword = String(body.certificatePassword || '');

        if (!certificateBase64 || !certificatePassword) {
          sendJson(res, 400, { success: false, error: 'missing certificate data' });
          return;
        }

        sendJson(res, 200, {
          success: true,
          data: {
            certificateId: `cert-${randomUUID()}`,
            status: 'active',
            fingerprint: 'mock-fingerprint',
          },
        });
        return;
      }

      if (method === 'POST' && url.pathname === '/invoices') {
        const body = await readJsonBody(req);
        const invoice = (body.invoice && typeof body.invoice === 'object')
          ? (body.invoice as Record<string, unknown>)
          : null;

        if (!invoice) {
          sendJson(res, 400, { success: false, error: 'invoice payload required' });
          return;
        }

        invoiceSequence += 1;
        const invoiceId = `ext-nfse-${invoiceSequence}`;
        const created = {
          invoiceId,
          status: 'issued',
          number: `NF-${invoiceSequence}`,
          verificationCode: `VER-${invoiceSequence}`,
          pdfUrl: `https://mock-nfse.local/${invoiceId}.pdf`,
          xmlUrl: `https://mock-nfse.local/${invoiceId}.xml`,
          issueDate: typeof invoice.issueDate === 'string' ? invoice.issueDate : '2026-02-12',
          serviceDescription: invoice.serviceDescription,
          serviceAmount: invoice.serviceAmount,
          customerName: invoice.customerName,
          customerCpfCnpj: invoice.customerCpfCnpj,
        };

        issuedInvoices.set(invoiceId, created);
        sendJson(res, 200, { success: true, data: created });
        return;
      }

      if (method === 'GET' && url.pathname === '/invoices') {
        const userId = url.searchParams.get('userId');
        if (!userId) {
          sendJson(res, 400, { success: false, error: 'userId required' });
          return;
        }

        const status = url.searchParams.get('status');
        const items = Array.from(issuedInvoices.values())
          .filter((row) => !status || String(row.status) === status);

        sendJson(res, 200, { success: true, data: { items } });
        return;
      }

      const getInvoiceMatch = /^\/invoices\/([^/]+)$/.exec(url.pathname);
      if (method === 'GET' && getInvoiceMatch) {
        const invoiceId = decodeURIComponent(getInvoiceMatch[1]);
        const invoice = issuedInvoices.get(invoiceId);
        if (!invoice) {
          sendJson(res, 404, { success: false, error: 'invoice not found' });
          return;
        }

        sendJson(res, 200, { success: true, data: invoice });
        return;
      }

      const cancelInvoiceMatch = /^\/invoices\/([^/]+)\/cancel$/.exec(url.pathname);
      if (method === 'POST' && cancelInvoiceMatch) {
        const invoiceId = decodeURIComponent(cancelInvoiceMatch[1]);
        const invoice = issuedInvoices.get(invoiceId);
        if (!invoice) {
          sendJson(res, 404, { success: false, error: 'invoice not found' });
          return;
        }

        const body = await readJsonBody(req);
        const reason = typeof body.reason === 'string' ? body.reason : null;
        const cancelled = {
          ...invoice,
          status: 'cancelled',
          reason,
        };

        issuedInvoices.set(invoiceId, cancelled);
        sendJson(res, 200, {
          success: true,
          data: {
            invoiceId,
            status: 'cancelled',
            reason,
          },
        });
        return;
      }

      sendJson(res, 404, { success: false, error: 'not found' });
    } catch (error) {
      sendJson(res, 500, { success: false, error: String(error) });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.listen(port, '127.0.0.1', () => resolve());
    server.on('error', reject);
  });

  return async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve();
      });
    });
  };
}

async function main(): Promise<void> {
  await ensureNfseTablesExist();

  const stopMock = await createMockNfseBackend(MOCK_PORT);

  const { getOrCreateUser } = await import('../services/chat/persistence.js');
  const {
    getCertificateByUserId,
    saveCertificateForUser,
    issueInvoiceForUser,
    listInvoicesForUser,
    getInvoiceByIdForUser,
    cancelInvoiceForUser,
  } = await import('../modules/nfse/service.js');
  const { db } = await import('../db/index.js');
  const { nfseCertificates, nfseInvoices, users } = await import('../db/schema.js');

  const testPhone = `nfse-test:${Date.now()}`;
  const now = new Date();
  const { user } = await getOrCreateUser(testPhone, now);

  let passed = 0;

  try {
    const certificateBase64 = Buffer.from('fake-pfx-content').toString('base64');
    const certificatePassword = '123456';

    const certResult = await saveCertificateForUser(user, {
      pfxBase64: certificateBase64,
      password: certificatePassword,
      alias: 'cert-teste',
      cpfCnpj: '12345678000199',
      syncWithProvider: true,
    });

    assert.equal(certResult.status, 'active');
    assert.ok(certResult.externalCertificateId);
    passed += 1;
    console.log('PASS 1: saveCertificateForUser');

    const certRow = await getCertificateByUserId(user.id);
    assert.ok(certRow);
    assert.notEqual(certRow.encryptedPfxBase64, certificateBase64);
    assert.notEqual(certRow.encryptedPassword, certificatePassword);
    passed += 1;
    console.log('PASS 2: certificate encrypted at rest');

    const issued = await issueInvoiceForUser(user, {
      serviceDescription: 'Consultoria de software',
      serviceAmount: 2500.75,
      issueDate: '2026-02-12',
      customerName: 'Empresa XPTO LTDA',
      customerCpfCnpj: '11222333000144',
      customerEmail: 'financeiro@xpto.com.br',
      reference: 'PED-2026-001',
    });

    assert.equal(issued.status, 'issued');
    assert.ok(issued.externalInvoiceId);
    assert.ok(issued.number);
    passed += 1;
    console.log('PASS 3: issueInvoiceForUser');

    const fetched = await getInvoiceByIdForUser({
      userId: user.id,
      invoiceId: issued.id,
      syncFromProvider: true,
    });

    assert.equal(fetched.id, issued.id);
    assert.equal(fetched.status, 'issued');
    passed += 1;
    console.log('PASS 4: getInvoiceByIdForUser');

    const listed = await listInvoicesForUser({
      userId: user.id,
      limit: 10,
      syncFromProvider: true,
    });

    assert.ok(listed.length >= 1);
    assert.ok(listed.some((item) => item.id === issued.id));
    passed += 1;
    console.log('PASS 5: listInvoicesForUser');

    const cancelled = await cancelInvoiceForUser({
      userId: user.id,
      invoiceId: issued.id,
      reason: 'Cancelamento de teste automatizado',
    });

    assert.equal(cancelled.status, 'cancelled');
    assert.ok(cancelled.cancelledAt);
    passed += 1;
    console.log('PASS 6: cancelInvoiceForUser');

    const listedCancelled = await listInvoicesForUser({
      userId: user.id,
      status: 'cancelled',
      limit: 10,
      syncFromProvider: false,
    });

    assert.ok(listedCancelled.some((item) => item.id === issued.id));
    passed += 1;
    console.log('PASS 7: listInvoicesForUser(status=cancelled)');

    console.log(`\nNFSe test suite passed (${passed}/7)`);
  } finally {
    await db.delete(nfseInvoices).where(eq(nfseInvoices.userId, user.id));
    await db.delete(nfseCertificates).where(eq(nfseCertificates.userId, user.id));
    await db.delete(users).where(eq(users.id, user.id));
    await stopMock();
  }
}

main().catch((error) => {
  console.error('NFSe test suite failed:', error instanceof Error ? error.message : String(error));
  process.exit(1);
});
