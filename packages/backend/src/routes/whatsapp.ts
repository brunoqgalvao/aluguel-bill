import { Request, Response } from 'express';
import {
  applyOnboardingFlowSubmission,
  processChatMessage,
  type ChatResult,
  type OnboardingFlowSubmission,
} from '../services/chat.js';
import { downloadWhatsAppMedia, transcribeAudio } from '../services/media.js';
import { messageBatcher, type BatchEntry, type MessagePart, type ReadyBatch } from '../services/message-batcher.js';
import {
  sendWhatsAppListMessage,
  sendWhatsAppReaction,
  sendWhatsAppText,
  sendWhatsAppMessage,
  sendWhatsAppReplyButtons,
  sendWhatsAppFlowMessage,
} from '../services/zap-gateway.js';

type ParsedInboundKind = 'text' | 'button_reply' | 'list_reply' | 'flow_reply' | 'audio' | 'image';

interface ParsedInboundMessage {
  kind: ParsedInboundKind;
  phone: string;
  messageId: string;
  text: string;
  interactiveId?: string;
  /** For media messages */
  mediaId?: string;
  mimeType?: string;
  caption?: string;
  /** For flow replies */
  flowSubmission?: OnboardingFlowSubmission;
}

const ACTION_IDS = {
  ONBOARDING_START_SIGNUP: 'onboarding:start_signup',
  ONBOARDING_LEARN_MORE: 'onboarding:learn_more',
  ONBOARDING_CONTINUE: 'onboarding:continue',
  PROFESSION_AUTONOMO: 'profession:autonomo',
  PROFESSION_CLT: 'profession:clt',
  PROFESSION_MEI: 'profession:mei',
  PROFESSION_LIBERAL: 'profession:profissional_liberal',
  PROFESSION_EMPREENDEDOR: 'profession:empreendedor',
  PROFESSION_OUTRO: 'profession:outro',
} as const;

const INTERACTIVE_ID_TEXT_MAP: Record<string, string> = {
  [ACTION_IDS.ONBOARDING_START_SIGNUP]: 'Quero me cadastrar',
  [ACTION_IDS.ONBOARDING_LEARN_MORE]: 'Quero saber mais',
  [ACTION_IDS.ONBOARDING_CONTINUE]: 'Quero continuar o cadastro',
  [ACTION_IDS.PROFESSION_AUTONOMO]: 'Sou autonomo',
  [ACTION_IDS.PROFESSION_CLT]: 'Sou CLT',
  [ACTION_IDS.PROFESSION_MEI]: 'Sou MEI',
  [ACTION_IDS.PROFESSION_LIBERAL]: 'Sou profissional liberal',
  [ACTION_IDS.PROFESSION_EMPREENDEDOR]: 'Sou empreendedor',
  [ACTION_IDS.PROFESSION_OUTRO]: 'Minha profissao nao esta na lista',
};

const ONBOARDING_WHATSAPP_FLOW_ID = process.env.ONBOARDING_WHATSAPP_FLOW_ID || '';
const ONBOARDING_WHATSAPP_FLOW_MODE = process.env.ONBOARDING_WHATSAPP_FLOW_MODE === 'draft'
  ? 'draft'
  : 'published';

// --- Batch processor: wired up once, called by the batcher when debounce fires ---

messageBatcher.onBatchReady(async (batch: ReadyBatch) => {
  const { phone, entries } = batch;
  const messageIds = entries.map((e) => e.messageId);

  try {
    console.log(`[WhatsApp] Processing batch for ${phone} (${entries.length} entr${entries.length > 1 ? 'ies' : 'y'})`);

    const parts = entries.map((e) => e.part);
    const result = await processChatMessage(phone, parts);

    // Clear all 👀 reactions
    for (const msgId of messageIds) {
      await sendWhatsAppReaction(phone, msgId, '');
    }

    await sendWhatsAppMessage(phone, result.assistantMessage);

    // Interactive prompts use the last entry's interactive info (most relevant)
    const lastEntry = entries[entries.length - 1];
    await sendOnboardingInteractivePrompts(
      { phone, messageId: lastEntry.messageId, interactiveId: lastEntry.interactiveId },
      result
    );

    console.log(
      `[WhatsApp] Reply sent to ${phone} | session=${result.meta.sessionId} flow=${result.meta.replyFlowState} onboarding=${result.meta.onboardingState}`
    );
  } catch (err) {
    console.error(`[WhatsApp] Error processing batch for ${phone}:`, err);
    // Clear reactions on error too
    for (const msgId of messageIds) {
      await sendWhatsAppReaction(phone, msgId, '');
    }
    await sendWhatsAppText(phone, 'Desculpe, tive um problema processando sua mensagem. Tente novamente em instantes.');
  }
});

// --- Webhook handler ---

export async function handleWhatsAppWebhook(req: Request, res: Response) {
  try {
    const gatewayNumber = req.headers['x-zap-gateway-number'] as string | undefined;
    const sender = req.headers['x-zap-gateway-sender'] as string | undefined;
    const requestId = req.headers['x-zap-gateway-request-id'] as string | undefined;

    console.log(`[WhatsApp] Webhook received | requestId=${requestId} sender=${sender} number=${gatewayNumber}`);

    const body: any = req.body;
    const entry = body?.entry?.[0];
    const changes = entry?.changes?.[0];
    const value = changes?.value;

    if (value?.statuses) {
      for (const status of value.statuses) {
        console.log(`[WhatsApp] Status: ${status.id} -> ${status.status} (recipient: ${status.recipient_id})`);
      }
      return res.status(200).json({ success: true, type: 'status' });
    }

    const incomingMessages: any[] = value?.messages;
    if (!incomingMessages || incomingMessages.length === 0) {
      console.log('[WhatsApp] No messages or statuses in payload, ignoring');
      return res.status(200).json({ success: true, type: 'ignored' });
    }

    // Respond 200 immediately — don't keep the webhook waiting
    res.status(200).json({ success: true, type: 'message_received' });

    // Process messages asynchronously (after responding to webhook)
    for (const msg of incomingMessages) {
      const inbound = parseInboundMessage(msg);
      if (!inbound) {
        console.log(`[WhatsApp] Skipping unsupported message type: ${String(msg?.type)}`);
        continue;
      }

      try {
        if (inbound.kind === 'flow_reply' && inbound.flowSubmission) {
          await handleFlowReply(inbound);
          continue;
        }

        // React with 👀 immediately to acknowledge receipt
        await sendWhatsAppReaction(inbound.phone, inbound.messageId, '👀');

        // Build the message part (download + transcribe media if needed)
        const batchEntry = await buildBatchEntry(inbound);
        if (!batchEntry) continue;

        // Feed into batcher — it will debounce and process when quiet
        messageBatcher.add(inbound.phone, batchEntry);
      } catch (err) {
        console.error(`[WhatsApp] Error preparing message from ${inbound.phone}:`, err);
        await sendWhatsAppReaction(inbound.phone, inbound.messageId, '');
        await sendWhatsAppText(inbound.phone, 'Desculpe, tive um problema processando sua mensagem. Tente novamente em instantes.');
      }
    }
  } catch (error) {
    console.error('[WhatsApp] Webhook handler error:', error);
    if (!res.headersSent) {
      res.status(200).json({ success: false, error: 'Internal error' });
    }
  }
}

/**
 * GET handler for Meta webhook verification challenge.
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

// --- Parsing ---

function parseInboundMessage(message: any): ParsedInboundMessage | null {
  const phone = message?.from;
  const messageId = message?.id;
  if (!phone || !messageId) {
    return null;
  }

  if (message.type === 'text' && typeof message.text?.body === 'string') {
    return {
      kind: 'text',
      phone,
      messageId,
      text: message.text.body.trim(),
    };
  }

  if (message.type === 'interactive') {
    const buttonReply = message.interactive?.button_reply;
    if (buttonReply?.id && typeof buttonReply?.title === 'string') {
      return {
        kind: 'button_reply',
        phone,
        messageId,
        text: buttonReply.title.trim(),
        interactiveId: String(buttonReply.id),
      };
    }

    const listReply = message.interactive?.list_reply;
    if (listReply?.id && typeof listReply?.title === 'string') {
      return {
        kind: 'list_reply',
        phone,
        messageId,
        text: listReply.title.trim(),
        interactiveId: String(listReply.id),
      };
    }

    const nfmReply = message.interactive?.nfm_reply;
    const flowSubmission = parseFlowSubmission(nfmReply?.response_json);
    if (flowSubmission) {
      return {
        kind: 'flow_reply',
        phone,
        messageId,
        text: '[flow_reply]',
        interactiveId: 'flow:reply',
        flowSubmission,
      };
    }
  }

  if (message.type === 'audio' && message.audio?.id) {
    return {
      kind: 'audio',
      phone,
      messageId,
      text: '',
      mediaId: message.audio.id,
      mimeType: message.audio.mime_type,
    };
  }

  if (message.type === 'image' && message.image?.id) {
    return {
      kind: 'image',
      phone,
      messageId,
      text: '',
      mediaId: message.image.id,
      mimeType: message.image.mime_type,
      caption: message.image.caption,
    };
  }

  return null;
}

/**
 * Build a BatchEntry from a parsed inbound message.
 * For media messages, downloads and processes the media before batching.
 */
async function buildBatchEntry(inbound: ParsedInboundMessage): Promise<BatchEntry | null> {
  let part: MessagePart;

  if (
    inbound.kind === 'text' ||
    inbound.kind === 'button_reply' ||
    inbound.kind === 'list_reply'
  ) {
    const text = normalizeInboundText(inbound);
    part = { type: 'text', text };
  } else if (inbound.kind === 'audio' && inbound.mediaId) {
    console.log(`[WhatsApp] Downloading audio from ${inbound.phone}: mediaId=${inbound.mediaId}`);
    const media = await downloadWhatsAppMedia(inbound.mediaId);
    const transcription = await transcribeAudio(media);
    part = { type: 'audio', media, transcription };
  } else if (inbound.kind === 'image' && inbound.mediaId) {
    console.log(`[WhatsApp] Downloading image from ${inbound.phone}: mediaId=${inbound.mediaId}`);
    const media = await downloadWhatsAppMedia(inbound.mediaId);
    part = { type: 'image', media, caption: inbound.caption };
  } else {
    return null;
  }

  return {
    part,
    messageId: inbound.messageId,
    interactiveId: inbound.interactiveId,
  };
}

function normalizeInboundText(inbound: ParsedInboundMessage): string {
  if (!inbound.interactiveId) {
    return inbound.text;
  }

  const mapped = INTERACTIVE_ID_TEXT_MAP[inbound.interactiveId];
  return mapped ?? inbound.text;
}

function parseFlowSubmission(responseJson: unknown): OnboardingFlowSubmission | null {
  let payload: Record<string, unknown> | null = null;

  if (typeof responseJson === 'string') {
    try {
      payload = JSON.parse(responseJson) as Record<string, unknown>;
    } catch {
      return null;
    }
  } else if (responseJson && typeof responseJson === 'object') {
    payload = responseJson as Record<string, unknown>;
  }

  if (!payload) {
    return null;
  }

  const rawName = firstString(payload, ['name', 'full_name']);
  const rawPix = firstString(payload, ['pix_key', 'pix', 'chave_pix']);
  const rawProfession = firstString(payload, ['profession', 'profissao', 'occupation']);
  const rawConfirmOwnership = firstString(payload, [
    'confirm_ownership',
    'confirmOwnership',
    'ownership_confirmation',
  ]);

  if (!rawName && !rawPix && !rawProfession && !rawConfirmOwnership) {
    return null;
  }

  return {
    ...(rawName ? { name: rawName } : {}),
    ...(rawPix ? { pixKey: rawPix } : {}),
    ...(rawProfession ? { profession: rawProfession } : {}),
    ...(rawConfirmOwnership ? { confirmOwnership: rawConfirmOwnership } : {}),
  };
}

function firstString(payload: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = payload[key];
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return null;
}

async function handleFlowReply(inbound: ParsedInboundMessage): Promise<void> {
  if (!inbound.flowSubmission) {
    return;
  }

  await sendWhatsAppReaction(inbound.phone, inbound.messageId, '👀');
  const result = await applyOnboardingFlowSubmission(inbound.phone, inbound.flowSubmission);
  await sendWhatsAppReaction(inbound.phone, inbound.messageId, '');

  if (result.rejectedByOwnership) {
    await sendWhatsAppText(
      inbound.phone,
      'Sem problemas. Vamos corrigir os dados da sua chave PIX. Abra o formulario novamente e preencha os dados certos.'
    );

    if (ONBOARDING_WHATSAPP_FLOW_ID) {
      await sendWhatsAppFlowMessage(inbound.phone, {
        flowId: ONBOARDING_WHATSAPP_FLOW_ID,
        flowToken: `carcap-retry-${inbound.phone}-${Date.now()}`,
        ctaText: 'Corrigir dados PIX',
        bodyText: 'Revise seus dados e confirme novamente.',
        footerText: 'CarCap onboarding',
        headerText: 'Corrigir Cadastro',
        mode: ONBOARDING_WHATSAPP_FLOW_MODE,
      });
    }
    return;
  }

  if (result.completed) {
    await sendWhatsAppText(
      inbound.phone,
      'Cadastro concluido com sucesso. Seu assistente financeiro CarCap ja esta pronto para uso.'
    );
    return;
  }

  if (result.onboardingState === 'needs_pix_key') {
    await sendWhatsAppText(inbound.phone, 'Recebi seu nome. Agora me envie sua chave PIX para receber cobrancas.');
    return;
  }

  if (result.onboardingState === 'needs_profession') {
    await sendWhatsAppText(inbound.phone, 'Perfeito. Falta sua profissao para concluir o cadastro.');
    await sendWhatsAppListMessage(
      inbound.phone,
      'Qual opcao descreve melhor sua profissao?',
      'Escolher profissao',
      [
        {
          title: 'Profissao',
          rows: [
            { id: ACTION_IDS.PROFESSION_AUTONOMO, title: 'Autonomo' },
            { id: ACTION_IDS.PROFESSION_CLT, title: 'CLT' },
            { id: ACTION_IDS.PROFESSION_MEI, title: 'MEI' },
            { id: ACTION_IDS.PROFESSION_LIBERAL, title: 'Profissional liberal' },
            { id: ACTION_IDS.PROFESSION_EMPREENDEDOR, title: 'Empreendedor' },
            { id: ACTION_IDS.PROFESSION_OUTRO, title: 'Outro' },
          ],
        },
      ],
      'CarCap onboarding'
    );
    return;
  }

  await sendWhatsAppText(
    inbound.phone,
    'Nao consegui completar seu cadastro com esses dados. Tente novamente preenchendo todos os campos.'
  );
}

// --- Onboarding interactive prompts ---

interface BatchContext {
  phone: string;
  messageId: string;
  interactiveId?: string;
}

async function sendOnboardingInteractivePrompts(
  ctx: BatchContext,
  result: ChatResult
): Promise<void> {
  if (result.meta.flowState !== 'onboarding') {
    return;
  }

  const state = result.meta.onboardingState;

  if (state === 'needs_name') {
    if (ctx.interactiveId === ACTION_IDS.ONBOARDING_LEARN_MORE) {
      await sendWhatsAppText(
        ctx.phone,
        'No CarCap voce organiza recebiveis, cobrancas e clientes direto no WhatsApp. Quando quiser, e so continuar seu cadastro.'
      );
      await sendWhatsAppReplyButtons(
        ctx.phone,
        'Quer seguir com o cadastro agora?',
        [
          { id: ACTION_IDS.ONBOARDING_CONTINUE, title: 'Continuar cadastro' },
          { id: ACTION_IDS.ONBOARDING_START_SIGNUP, title: 'Cadastrar gratis' },
        ],
        'CarCap onboarding'
      );
      return;
    }

    if (
      ctx.interactiveId === ACTION_IDS.ONBOARDING_START_SIGNUP ||
      ctx.interactiveId === ACTION_IDS.ONBOARDING_CONTINUE
    ) {
      await sendWhatsAppText(ctx.phone, 'Perfeito. Qual e o seu nome completo?');
      return;
    }

    if (!result.meta.onboardingAdvanced) {
      if (ONBOARDING_WHATSAPP_FLOW_ID) {
        const sent = await sendWhatsAppFlowMessage(ctx.phone, {
          flowId: ONBOARDING_WHATSAPP_FLOW_ID,
          flowToken: `carcap-${ctx.phone}-${Date.now()}`,
          ctaText: 'Iniciar cadastro',
          bodyText: 'Complete seu cadastro em um formulario rapido.',
          footerText: 'CarCap onboarding',
          headerText: 'Iniciar Cadastro Gratis',
          mode: ONBOARDING_WHATSAPP_FLOW_MODE,
        });
        if (sent) {
          return;
        }
      }

      await sendWhatsAppReplyButtons(
        ctx.phone,
        'Por onde quer comecar?',
        [
          { id: ACTION_IDS.ONBOARDING_START_SIGNUP, title: 'Cadastrar gratis' },
          { id: ACTION_IDS.ONBOARDING_LEARN_MORE, title: 'Quero saber mais' },
        ],
        'CarCap onboarding'
      );
    }
    return;
  }

  if (state === 'needs_profession') {
    if (result.meta.onboardingStateBefore !== 'needs_profession') {
      await sendWhatsAppListMessage(
        ctx.phone,
        'Qual opcao descreve melhor sua profissao?',
        'Escolher profissao',
        [
          {
            title: 'Profissao',
            rows: [
              { id: ACTION_IDS.PROFESSION_AUTONOMO, title: 'Autonomo' },
              { id: ACTION_IDS.PROFESSION_CLT, title: 'CLT' },
              { id: ACTION_IDS.PROFESSION_MEI, title: 'MEI' },
              { id: ACTION_IDS.PROFESSION_LIBERAL, title: 'Profissional liberal' },
              { id: ACTION_IDS.PROFESSION_EMPREENDEDOR, title: 'Empreendedor' },
              { id: ACTION_IDS.PROFESSION_OUTRO, title: 'Outro' },
            ],
          },
        ],
        'CarCap onboarding'
      );
    }
  }
}
