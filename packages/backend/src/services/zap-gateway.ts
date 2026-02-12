import { wsManager } from '../ws.js';

const ZAP_GATEWAY_URL = process.env.ZAP_GATEWAY_URL || 'https://zap-gateway-421768392012.us-central1.run.app';
const ZAP_GATEWAY_API_KEY = process.env.ZAP_GATEWAY_API_KEY || '';
const WHATSAPP_BUSINESS_NUMBER = process.env.WHATSAPP_BUSINESS_NUMBER || '';
const MOCK_WHATSAPP_PHONE_PREFIX = process.env.MOCK_WHATSAPP_PHONE_PREFIX || 'mock:';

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

function isMockPhone(phone: string): boolean {
  return phone.startsWith(MOCK_WHATSAPP_PHONE_PREFIX);
}

/**
 * Mark a message as read and optionally show a typing indicator.
 * Typing indicator lasts up to 25 seconds or until a reply is sent.
 */
export async function sendWhatsAppTypingIndicator(messageId: string, to?: string): Promise<void> {
  if (to && isMockPhone(to)) {
    wsManager.broadcast(to, {
      type: 'typing',
      active: true,
      messageId,
      source: 'mock',
      timestamp: new Date().toISOString(),
    });
    return;
  }

  await sendViaZapGateway({
    from: WHATSAPP_BUSINESS_NUMBER,
    status: 'read',
    message_id: messageId,
    typing_indicator: { type: 'text' },
  });
}

/**
 * Mark a message as read (without typing indicator).
 */
export async function sendWhatsAppMarkRead(messageId: string): Promise<void> {
  await sendViaZapGateway({
    from: WHATSAPP_BUSINESS_NUMBER,
    status: 'read',
    message_id: messageId,
  });
}

/**
 * Send a reaction emoji to a specific message.
 * Pass empty emoji to remove the reaction.
 */
export async function sendWhatsAppReaction(to: string, messageId: string, emoji: string): Promise<void> {
  if (isMockPhone(to)) {
    wsManager.broadcast(to, {
      type: 'reaction',
      messageId,
      emoji,
      timestamp: new Date().toISOString(),
    });
    return;
  }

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
  if (isMockPhone(to)) {
    wsManager.broadcast(to, {
      role: 'assistant',
      content: text,
      source: 'mock',
      timestamp: new Date().toISOString(),
    });
    wsManager.broadcast(to, {
      type: 'typing',
      active: false,
      source: 'mock',
      timestamp: new Date().toISOString(),
    });
    return true;
  }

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
  if (isMockPhone(to)) {
    // processChatMessage already broadcasts the primary assistant reply via WebSocket.
    // Keep webhook and /api/chat behavior aligned by avoiding duplicate assistant bubbles.
    wsManager.broadcast(to, {
      type: 'typing',
      active: false,
      source: 'mock',
      timestamp: new Date().toISOString(),
    });
    return true;
  }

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
  if (isMockPhone(to)) {
    wsManager.broadcast(to, {
      type: 'interactive',
      interactiveType: 'button',
      bodyText,
      footerText,
      buttons: buttons.slice(0, 3),
      source: 'mock',
      timestamp: new Date().toISOString(),
    });
    wsManager.broadcast(to, {
      type: 'typing',
      active: false,
      source: 'mock',
      timestamp: new Date().toISOString(),
    });
    return true;
  }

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
  if (isMockPhone(to)) {
    wsManager.broadcast(to, {
      type: 'interactive',
      interactiveType: 'list',
      bodyText,
      buttonText,
      footerText,
      sections: sections.slice(0, 10).map((section) => ({
        title: section.title,
        rows: section.rows.slice(0, 10),
      })),
      source: 'mock',
      timestamp: new Date().toISOString(),
    });
    wsManager.broadcast(to, {
      type: 'typing',
      active: false,
      source: 'mock',
      timestamp: new Date().toISOString(),
    });
    return true;
  }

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

// --- Templates ---

const COBRANCA_TEMPLATE_NAME = process.env.COBRANCA_TEMPLATE_NAME || 'cobranca_lembrete';
const COBRANCA_PIX_TEMPLATE_NAME = process.env.COBRANCA_PIX_TEMPLATE_NAME || 'cobranca_pix';

interface TemplateParameter {
  type: 'text';
  text: string;
}

interface TemplateComponent {
  type: 'body';
  parameters: TemplateParameter[];
}

/**
 * Send a template message (works outside the 24h window).
 * Used for utility templates like billing reminders.
 */
export async function sendWhatsAppTemplate(
  to: string,
  templateName: string,
  languageCode: string,
  components: TemplateComponent[],
): Promise<boolean> {
  if (isMockPhone(to)) {
    const previewText = `[template:${templateName}] ${components
      .flatMap((component) => component.parameters)
      .map((parameter) => parameter.text)
      .join(' | ')}`;
    wsManager.broadcast(to, {
      role: 'assistant',
      content: previewText,
      source: 'mock',
      timestamp: new Date().toISOString(),
    });
    return true;
  }

  return sendViaZapGateway({
    to,
    from: WHATSAPP_BUSINESS_NUMBER,
    type: 'template',
    template: {
      name: templateName,
      language: { code: languageCode },
      components,
    },
  });
}

/**
 * Send the cobranca_lembrete utility template.
 * Params: clientName, userName, formattedAmount, description, dueDate.
 */
export async function sendCobrancaTemplate(
  to: string,
  clientName: string,
  userName: string,
  formattedAmount: string,
  description: string,
  dueDate: string,
): Promise<boolean> {
  return sendWhatsAppTemplate(to, COBRANCA_TEMPLATE_NAME, 'pt_BR', [
    {
      type: 'body',
      parameters: [
        { type: 'text', text: clientName },
        { type: 'text', text: userName },
        { type: 'text', text: formattedAmount },
        { type: 'text', text: description },
        { type: 'text', text: dueDate },
      ],
    },
  ]);
}

/**
 * Send PIX cobranca template with copy-paste code.
 * Params: clientName, userName, formattedAmount, description, dueDate, pixPayload.
 */
export async function sendPixCobrancaTemplate(
  to: string,
  clientName: string,
  userName: string,
  formattedAmount: string,
  description: string,
  dueDate: string,
  pixPayload: string,
): Promise<boolean> {
  return sendWhatsAppTemplate(to, COBRANCA_PIX_TEMPLATE_NAME, 'pt_BR', [
    {
      type: 'body',
      parameters: [
        { type: 'text', text: clientName },
        { type: 'text', text: userName },
        { type: 'text', text: formattedAmount },
        { type: 'text', text: description },
        { type: 'text', text: dueDate },
        { type: 'text', text: pixPayload },
      ],
    },
  ]);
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
  if (isMockPhone(to)) {
    wsManager.broadcast(to, {
      type: 'interactive',
      interactiveType: 'flow',
      flow: {
        flowId: options.flowId,
        flowToken: options.flowToken,
        ctaText: options.ctaText,
        bodyText: options.bodyText,
        footerText: options.footerText,
        headerText: options.headerText,
        mode: options.mode ?? 'published',
      },
      source: 'mock',
      timestamp: new Date().toISOString(),
    });
    wsManager.broadcast(to, {
      type: 'typing',
      active: false,
      source: 'mock',
      timestamp: new Date().toISOString(),
    });
    return true;
  }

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
