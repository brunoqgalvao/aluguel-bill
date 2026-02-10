import { Request, Response } from 'express';
import { processChatMessage } from '../services/chat.js';
import { sendWhatsAppMessage } from '../services/zap-gateway.js';

export async function handleWhatsAppWebhook(req: Request, res: Response) {
  try {
    const gatewayNumber = req.headers['x-zap-gateway-number'] as string | undefined;
    const sender = req.headers['x-zap-gateway-sender'] as string | undefined;
    const requestId = req.headers['x-zap-gateway-request-id'] as string | undefined;

    console.log(`[WhatsApp] Webhook received | requestId=${requestId} sender=${sender} number=${gatewayNumber}`);

    const body = req.body;
    const entry = body?.entry?.[0];
    const changes = entry?.changes?.[0];
    const value = changes?.value;

    // Handle status updates (delivery receipts) — just log them
    if (value?.statuses) {
      for (const status of value.statuses) {
        console.log(`[WhatsApp] Status: ${status.id} → ${status.status} (recipient: ${status.recipient_id})`);
      }
      return res.status(200).json({ success: true, type: 'status' });
    }

    // Handle incoming messages
    const incomingMessages = value?.messages;
    if (!incomingMessages || incomingMessages.length === 0) {
      console.log('[WhatsApp] No messages or statuses in payload, ignoring');
      return res.status(200).json({ success: true, type: 'ignored' });
    }

    // Respond 200 immediately — don't keep the webhook waiting
    res.status(200).json({ success: true, type: 'message_received' });

    // Process messages asynchronously (after responding to webhook)
    for (const msg of incomingMessages) {
      if (msg.type !== 'text') {
        console.log(`[WhatsApp] Skipping non-text message type: ${msg.type}`);
        continue;
      }

      const phone = msg.from;
      const text = msg.text?.body;

      if (!phone || !text) {
        console.log('[WhatsApp] Missing phone or text, skipping');
        continue;
      }

      try {
        console.log(`[WhatsApp] Processing from ${phone}: "${text.substring(0, 80)}"`);
        const result = await processChatMessage(phone, text);

        await sendWhatsAppMessage(phone, result.assistantMessage);

        console.log(`[WhatsApp] Reply sent to ${phone} | session=${result.meta.sessionId} flow=${result.meta.replyFlowState}`);
      } catch (err) {
        console.error(`[WhatsApp] Error processing message from ${phone}:`, err);
        await sendWhatsAppMessage(phone, 'Desculpe, tive um problema processando sua mensagem. Tente novamente em instantes.');
      }
    }
  } catch (error) {
    console.error('[WhatsApp] Webhook handler error:', error);
    // Always return 200 to webhooks — no retry storms
    if (!res.headersSent) {
      res.status(200).json({ success: false, error: 'Internal error' });
    }
  }
}

/**
 * GET handler for Meta webhook verification challenge.
 * Zap Gateway may forward these during initial setup.
 */
export function handleWhatsAppVerification(req: Request, res: Response) {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  const VERIFY_TOKEN = process.env.WHATSAPP_VERIFY_TOKEN || 'carcap-verify';

  if (mode === 'subscribe' && token === VERIFY_TOKEN) {
    console.log('[WhatsApp] Webhook verification successful');
    return res.status(200).send(challenge);
  }

  res.status(403).json({ error: 'Verification failed' });
}
