const ZAP_GATEWAY_URL = process.env.ZAP_GATEWAY_URL || 'https://zap-gateway-421768392012.us-central1.run.app';
const ZAP_GATEWAY_API_KEY = process.env.ZAP_GATEWAY_API_KEY || '';
const WHATSAPP_BUSINESS_NUMBER = process.env.WHATSAPP_BUSINESS_NUMBER || '';

/**
 * Send any WhatsApp message payload via Zap Gateway's /api/send endpoint.
 * Fire-and-forget: logs errors but doesn't throw.
 */
async function sendViaZapGateway(payload: Record<string, unknown>): Promise<boolean> {
  const url = `${ZAP_GATEWAY_URL}/api/send`;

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
      return false;
    } else {
      console.log(`[ZapGateway] Message sent`);
      return true;
    }
  } catch (error) {
    console.error(`[ZapGateway] Send error:`, error);
    return false;
  }
}

/**
 * Send a reaction emoji to a specific message.
 * Pass empty emoji to remove the reaction.
 */
export async function sendWhatsAppReaction(to: string, messageId: string, emoji: string): Promise<void> {
  await sendViaZapGateway({
    to,
    from: WHATSAPP_BUSINESS_NUMBER,
    type: 'reaction',
    reaction: {
      message_id: messageId,
      emoji,
    },
  });
}

/**
 * Send a plain text message.
 */
export async function sendWhatsAppText(to: string, text: string): Promise<boolean> {
  return sendViaZapGateway({
    to,
    from: WHATSAPP_BUSINESS_NUMBER,
    type: 'text',
    text: { body: text },
  });
}

/**
 * Backward-compatible alias used by existing code paths.
 */
export async function sendWhatsAppMessage(to: string, text: string): Promise<boolean> {
  return sendWhatsAppText(to, text);
}

interface ReplyButton {
  id: string;
  title: string;
}

export async function sendWhatsAppReplyButtons(
  to: string,
  bodyText: string,
  buttons: ReplyButton[],
  footerText?: string
): Promise<boolean> {
  return sendViaZapGateway({
    to,
    from: WHATSAPP_BUSINESS_NUMBER,
    type: 'interactive',
    interactive: {
      type: 'button',
      body: { text: bodyText },
      ...(footerText ? { footer: { text: footerText } } : {}),
      action: {
        buttons: buttons.slice(0, 3).map((button) => ({
          type: 'reply',
          reply: {
            id: button.id,
            title: button.title,
          },
        })),
      },
    },
  });
}

interface ListRow {
  id: string;
  title: string;
  description?: string;
}

interface ListSection {
  title: string;
  rows: ListRow[];
}

export async function sendWhatsAppListMessage(
  to: string,
  bodyText: string,
  buttonText: string,
  sections: ListSection[],
  footerText?: string
): Promise<boolean> {
  return sendViaZapGateway({
    to,
    from: WHATSAPP_BUSINESS_NUMBER,
    type: 'interactive',
    interactive: {
      type: 'list',
      body: { text: bodyText },
      ...(footerText ? { footer: { text: footerText } } : {}),
      action: {
        button: buttonText,
        sections: sections.slice(0, 10).map((section) => ({
          title: section.title,
          rows: section.rows.slice(0, 10),
        })),
      },
    },
  });
}

interface FlowLaunchOptions {
  flowId: string;
  flowToken: string;
  ctaText: string;
  bodyText: string;
  footerText?: string;
  headerText?: string;
  mode?: 'draft' | 'published';
}

export async function sendWhatsAppFlowMessage(
  to: string,
  options: FlowLaunchOptions
): Promise<boolean> {
  return sendViaZapGateway({
    to,
    from: WHATSAPP_BUSINESS_NUMBER,
    type: 'interactive',
    interactive: {
      type: 'flow',
      ...(options.headerText
        ? {
            header: {
              type: 'text',
              text: options.headerText,
            },
          }
        : {}),
      body: {
        text: options.bodyText,
      },
      ...(options.footerText ? { footer: { text: options.footerText } } : {}),
      action: {
        name: 'flow',
        parameters: {
          flow_message_version: '3',
          flow_id: options.flowId,
          flow_token: options.flowToken,
          flow_cta: options.ctaText,
          mode: options.mode ?? 'published',
        },
      },
    },
  });
}
