const ZAP_GATEWAY_URL = process.env.ZAP_GATEWAY_URL || 'https://zap-gateway-421768392012.us-central1.run.app';
const ZAP_GATEWAY_API_KEY = process.env.ZAP_GATEWAY_API_KEY || '';
const WHATSAPP_BUSINESS_NUMBER = process.env.WHATSAPP_BUSINESS_NUMBER || '';

/**
 * Send a text message via Zap Gateway's /api/send endpoint.
 * Fire-and-forget: logs errors but doesn't throw (the reply is already persisted in DB).
 */
export async function sendWhatsAppMessage(to: string, text: string): Promise<void> {
  const url = `${ZAP_GATEWAY_URL}/api/send`;

  const payload = {
    to,
    from: WHATSAPP_BUSINESS_NUMBER,
    type: 'text',
    text: { body: text },
  };

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': ZAP_GATEWAY_API_KEY,
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const body = await response.text();
      console.error(`[ZapGateway] Send failed [${response.status}]: ${body}`);
    } else {
      console.log(`[ZapGateway] Reply sent to ${to}`);
    }
  } catch (error) {
    console.error(`[ZapGateway] Send error:`, error);
  }
}
