import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { handleChat } from './routes/chat.js';
import {
  handleGetUserState,
  handleResetUserOnboarding,
  handleSendOnboardingFlowPreview,
} from './routes/debug.js';
import { handleWhatsAppWebhook, handleWhatsAppVerification } from './routes/whatsapp.js';
import { wsManager } from './ws.js';

const app = express();
const PORT = 3015;

// Middleware
app.use(cors({
  origin: ['http://localhost:5173', 'http://localhost:5174'],
  credentials: true,
}));
app.use(express.json());

// Routes
app.post('/api/chat', handleChat);
app.get('/api/debug/users/:phone/state', handleGetUserState);
app.post('/api/debug/users/:phone/reset-onboarding', handleResetUserOnboarding);
app.post('/api/debug/users/:phone/send-onboarding-flow', handleSendOnboardingFlowPreview);
app.post('/webhook/whatsapp', handleWhatsAppWebhook);
app.get('/webhook/whatsapp', handleWhatsAppVerification);

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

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
