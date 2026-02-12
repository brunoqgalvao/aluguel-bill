import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { readFileSync } from 'node:fs';
import { constants, createCipheriv, createDecipheriv, privateDecrypt } from 'node:crypto';
import { handleChat } from './routes/chat.js';
import {
  handleGetUserState,
  handleResetUserOnboarding,
  handleSendOnboardingFlowPreview,
} from './routes/debug.js';
import { handleWhatsAppWebhook, handleWhatsAppVerification } from './routes/whatsapp.js';
import { handleCreateClient, handleListClients, handleGetClient, handleUpdateClient, handleDeleteClient } from './routes/clients.js';
import { handleCreateReceivable, handleListReceivables, handleGetReceivable, handleUpdateReceivable, handleDeleteReceivable } from './routes/receivables.js';
import { handleCreatePayable, handleDeletePayable, handleGetPayable, handleListPayables, handleSendPayableReminder, handleUpdatePayable } from './routes/payables.js';
import { handleCreateCobranca, handleListCobrancas, handleGetCobranca, handleUpdateCobranca } from './routes/cobrancas.js';
import {
  handleNfseUploadCertificate,
  handleNfseCertificateStatus,
  handleNfseIssueInvoice,
  handleNfseListInvoices,
  handleNfseGetInvoice,
  handleNfseCancelInvoice,
  handleNfseStartCertificateFlow,
  handleNfseStartIssueFlow,
} from './modules/nfse/routes.js';
import {
  handleAdminCreateClient,
  handleAdminCreateReceivable,
  handleAdminCreateContract,
  handleAdminDeleteClient,
  handleAdminDeleteContract,
  handleAdminDeleteCobranca,
  handleAdminDeleteMessage,
  handleAdminDeleteReceivable,
  handleAdminDeleteSession,
  handleAdminDeleteUser,
  handleAdminListClients,
  handleAdminListContracts,
  handleAdminListCobrancas,
  handleAdminListMessages,
  handleAdminListReceivables,
  handleAdminListSessions,
  handleAdminListUsers,
  handleAdminOverview,
  handleAdminUpdateContract,
  handleAdminUpdateClient,
  handleAdminUpdateCobranca,
  handleAdminUpdateMessage,
  handleAdminUpdateReceivable,
  handleAdminUpdateSession,
  handleAdminUpdateUser,
  handleAdminUserDashboard,
} from './routes/admin.js';
import {
  handleMockConversationEvents,
  handleMockConversationTranscript,
  handleMockConversationTurn,
} from './routes/mock-conversation.js';
import { wsManager } from './ws.js';

const app = express();
const PORT = Number(process.env.PORT || 3015);
const WHATSAPP_FLOWS_PRIVATE_KEY_PATH =
  process.env.WHATSAPP_FLOWS_PRIVATE_KEY_PATH || '/tmp/carcap-flows-private.pem';
const WHATSAPP_FLOWS_PRIVATE_KEY_INLINE = process.env.WHATSAPP_FLOWS_PRIVATE_KEY;

// Middleware
const CORS_ORIGINS = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',').map(s => s.trim())
  : ['http://localhost:5173', 'http://localhost:5174', 'http://localhost:5175'];

app.use(cors({
  origin: CORS_ORIGINS,
  credentials: true,
}));
app.use(express.json());

// Routes
app.post('/api/chat', handleChat);
app.post('/api/mock/turn', handleMockConversationTurn);
app.get('/api/mock/events', handleMockConversationEvents);
app.get('/api/mock/transcript', handleMockConversationTranscript);
app.get('/api/debug/users/:phone/state', handleGetUserState);
app.post('/api/debug/users/:phone/reset-onboarding', handleResetUserOnboarding);
app.post('/api/debug/users/:phone/send-onboarding-flow', handleSendOnboardingFlowPreview);
app.post('/webhook/whatsapp', handleWhatsAppWebhook);
app.get('/webhook/whatsapp', handleWhatsAppVerification);

// Clients CRUD
app.post('/api/clients', handleCreateClient);
app.get('/api/clients', handleListClients);
app.get('/api/clients/:id', handleGetClient);
app.put('/api/clients/:id', handleUpdateClient);
app.delete('/api/clients/:id', handleDeleteClient);

// Receivables CRUD
app.post('/api/receivables', handleCreateReceivable);
app.get('/api/receivables', handleListReceivables);
app.get('/api/receivables/:id', handleGetReceivable);
app.put('/api/receivables/:id', handleUpdateReceivable);
app.delete('/api/receivables/:id', handleDeleteReceivable);

// Payables CRUD
app.post('/api/payables', handleCreatePayable);
app.get('/api/payables', handleListPayables);
app.get('/api/payables/:id', handleGetPayable);
app.put('/api/payables/:id', handleUpdatePayable);
app.delete('/api/payables/:id', handleDeletePayable);
app.post('/api/payables/:id/remind', handleSendPayableReminder);

// Communication events for receivables (legacy route name kept as /cobrancas)
app.post('/api/cobrancas', handleCreateCobranca);
app.get('/api/cobrancas', handleListCobrancas);
app.get('/api/cobrancas/:id', handleGetCobranca);
app.put('/api/cobrancas/:id', handleUpdateCobranca);

// NFSe module (isolated from financial core)
app.post('/api/nfse/certificates', handleNfseUploadCertificate);
app.get('/api/nfse/certificates/status', handleNfseCertificateStatus);
app.post('/api/nfse/invoices', handleNfseIssueInvoice);
app.get('/api/nfse/invoices', handleNfseListInvoices);
app.get('/api/nfse/invoices/:id', handleNfseGetInvoice);
app.post('/api/nfse/invoices/:id/cancel', handleNfseCancelInvoice);
app.post('/api/nfse/flows/certificate/start', handleNfseStartCertificateFlow);
app.post('/api/nfse/flows/issue/start', handleNfseStartIssueFlow);

// Backoffice admin routes
app.get('/api/admin/overview', handleAdminOverview);

app.get('/api/admin/users', handleAdminListUsers);
app.get('/api/admin/users/:id/dashboard', handleAdminUserDashboard);
app.put('/api/admin/users/:id', handleAdminUpdateUser);
app.delete('/api/admin/users/:id', handleAdminDeleteUser);

app.get('/api/admin/sessions', handleAdminListSessions);
app.put('/api/admin/sessions/:id', handleAdminUpdateSession);
app.delete('/api/admin/sessions/:id', handleAdminDeleteSession);

app.get('/api/admin/messages', handleAdminListMessages);
app.put('/api/admin/messages/:id', handleAdminUpdateMessage);
app.delete('/api/admin/messages/:id', handleAdminDeleteMessage);

app.get('/api/admin/clients', handleAdminListClients);
app.post('/api/admin/clients', handleAdminCreateClient);
app.put('/api/admin/clients/:id', handleAdminUpdateClient);
app.delete('/api/admin/clients/:id', handleAdminDeleteClient);

app.get('/api/admin/receivables', handleAdminListReceivables);
app.post('/api/admin/receivables', handleAdminCreateReceivable);
app.put('/api/admin/receivables/:id', handleAdminUpdateReceivable);
app.delete('/api/admin/receivables/:id', handleAdminDeleteReceivable);

app.get('/api/admin/cobrancas', handleAdminListCobrancas);
app.put('/api/admin/cobrancas/:id', handleAdminUpdateCobranca);
app.delete('/api/admin/cobrancas/:id', handleAdminDeleteCobranca);

app.post('/api/admin/contracts', handleAdminCreateContract);
app.get('/api/admin/contracts', handleAdminListContracts);
app.put('/api/admin/contracts/:id', handleAdminUpdateContract);
app.delete('/api/admin/contracts/:id', handleAdminDeleteContract);

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.post('/health', (req, res) => {
  try {
    if (!isEncryptedFlowHealthPayload(req.body)) {
      res.json({
        version: '3.0',
        data: {
          status: 'active',
        },
      });
      return;
    }

    const privateKey = getWhatsAppFlowsPrivateKey();
    if (!privateKey) {
      res.status(500).json({ error: 'Missing WhatsApp Flows private key' });
      return;
    }

    const decrypted = decryptFlowHealthRequest(req.body, privateKey);
    const responseData =
      decrypted.decryptedPayload.action === 'ping'
        ? { version: '3.0', data: { status: 'active' } }
        : { version: '3.0', data: { status: 'active' } };

    const encryptedResponse = encryptFlowHealthResponse(
      responseData,
      decrypted.aesKey,
      decrypted.initialVector
    );

    res.type('text/plain').send(encryptedResponse);
  } catch (error) {
    console.error('[Flows health] endpoint error:', error);
    res.status(500).json({ error: 'Flow health endpoint failed' });
  }
});

type EncryptedFlowHealthPayload = {
  encrypted_flow_data: string;
  encrypted_aes_key: string;
  initial_vector: string;
};

let cachedWhatsAppFlowsPrivateKey: string | null = null;

function getWhatsAppFlowsPrivateKey(): string | null {
  if (cachedWhatsAppFlowsPrivateKey) {
    return cachedWhatsAppFlowsPrivateKey;
  }

  if (WHATSAPP_FLOWS_PRIVATE_KEY_INLINE) {
    cachedWhatsAppFlowsPrivateKey = WHATSAPP_FLOWS_PRIVATE_KEY_INLINE.replace(/\\n/g, '\n');
    return cachedWhatsAppFlowsPrivateKey;
  }

  try {
    cachedWhatsAppFlowsPrivateKey = readFileSync(WHATSAPP_FLOWS_PRIVATE_KEY_PATH, 'utf8');
    return cachedWhatsAppFlowsPrivateKey;
  } catch {
    return null;
  }
}

function isEncryptedFlowHealthPayload(value: unknown): value is EncryptedFlowHealthPayload {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const payload = value as Record<string, unknown>;
  return (
    typeof payload.encrypted_flow_data === 'string' &&
    typeof payload.encrypted_aes_key === 'string' &&
    typeof payload.initial_vector === 'string'
  );
}

function decryptFlowHealthRequest(payload: EncryptedFlowHealthPayload, privateKeyPem: string): {
  decryptedPayload: Record<string, unknown>;
  aesKey: Buffer;
  initialVector: Buffer;
} {
  const aesKey = privateDecrypt(
    {
      key: privateKeyPem,
      padding: constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: 'sha256',
    },
    Buffer.from(payload.encrypted_aes_key, 'base64')
  );

  const initialVector = Buffer.from(payload.initial_vector, 'base64');
  const encryptedFlowData = Buffer.from(payload.encrypted_flow_data, 'base64');
  const authTag = encryptedFlowData.subarray(encryptedFlowData.length - 16);
  const ciphertext = encryptedFlowData.subarray(0, encryptedFlowData.length - 16);

  const decipher = createDecipheriv('aes-128-gcm', aesKey, initialVector);
  decipher.setAuthTag(authTag);
  const decryptedBuffer = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  const decryptedPayload = JSON.parse(decryptedBuffer.toString('utf8')) as Record<string, unknown>;

  return {
    decryptedPayload,
    aesKey,
    initialVector,
  };
}

function encryptFlowHealthResponse(
  responsePayload: Record<string, unknown>,
  aesKey: Buffer,
  requestIv: Buffer
): string {
  const responseIv = Buffer.from(requestIv.map((byte) => byte ^ 0xff));
  const cipher = createCipheriv('aes-128-gcm', aesKey, responseIv);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(responsePayload), 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return Buffer.concat([ciphertext, authTag]).toString('base64');
}

// Create HTTP server
const server = createServer(app);

// Initialize WebSocket
wsManager.initialize(server);

server.listen(PORT, () => {
  const webhookBase = process.env.WEBHOOK_BASE_URL || `http://localhost:${PORT}`;
  console.log(`🚀 Server running on http://localhost:${PORT}`);
  console.log(`🔌 WebSocket server ready`);
  console.log(`📱 WhatsApp webhook: ${webhookBase}/webhook/whatsapp`);
  console.log(`📱 Business number: ${process.env.WHATSAPP_BUSINESS_NUMBER || '(not set)'}`);
});
