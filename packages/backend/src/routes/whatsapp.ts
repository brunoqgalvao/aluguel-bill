import { Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { clients } from '../db/schema.js';
import {
  applyOnboardingFlowSubmission,
  processChatMessage,
  type ChatResult,
  type OnboardingFlowSubmission,
} from '../services/chat.js';
import {
  hasOnboardingFlowPayload,
} from '../services/chat/onboarding-flow.js';
import {
  ONBOARDING_COPY,
  buildOnboardingFlowLaunchPayload,
  buildOnboardingRetryFlowLaunchPayload,
  getOnboardingInstruction,
} from '../content/onboarding-copy.js';
import {
  downloadWhatsAppMedia,
  transcribeAudio,
  isParseableDocument,
  parseDocument,
  type DownloadedMedia,
} from '../services/media.js';
import { messageBatcher, type BatchEntry, type MessagePart, type ReadyBatch } from '../services/message-batcher.js';
import {
  sendWhatsAppReaction,
  sendWhatsAppTypingIndicator,
  sendWhatsAppText,
  sendWhatsAppMessage,
  sendWhatsAppFlowMessage,
} from '../services/zap-gateway.js';
import { maybeHandleNfseFlowReply } from '../modules/nfse/whatsapp-flow.js';

type ParsedInboundKind = 'text' | 'button_reply' | 'list_reply' | 'flow_reply' | 'audio' | 'image' | 'document';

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
  /** For document messages */
  filename?: string;
  /** Inline media payload (mock mode) */
  inlineMedia?: DownloadedMedia;
  /** Optional transcription hint provided by mock clients */
  mockTranscription?: string;
  /** For flow replies */
  flowSubmission?: OnboardingFlowSubmission;
  flowPayload?: Record<string, unknown>;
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
const FINANCIAL_WHATSAPP_FLOW_ID = process.env.FINANCIAL_WHATSAPP_FLOW_ID || ONBOARDING_WHATSAPP_FLOW_ID;
const FINANCIAL_WHATSAPP_FLOW_MODE = process.env.FINANCIAL_WHATSAPP_FLOW_MODE === 'draft'
  ? 'draft'
  : 'published';
const FINANCIAL_FLOW_AUTO_PROMPT = process.env.FINANCIAL_FLOW_AUTO_PROMPT === 'true';

// --- Batch processor: wired up once, called by the batcher when debounce fires ---

messageBatcher.onBatchReady(async (batch: ReadyBatch) => {
  const { phone, entries } = batch;
  const messageIds = entries.map((e) => e.messageId);

  try {
    console.log(`[WhatsApp] Processing batch for ${phone} (${entries.length} entr${entries.length > 1 ? 'ies' : 'y'})`);

    // Show typing indicator (marks message as read + shows "typing...")
    const lastMsgId = messageIds[messageIds.length - 1];
    await sendWhatsAppTypingIndicator(lastMsgId, phone);

    const parts = entries.map((e) => e.part);
    const result = await processChatMessage(phone, parts, { channel: 'whatsapp' });

    // Clear all 👀 reactions
    for (const msgId of messageIds) {
      await sendWhatsAppReaction(phone, msgId, '');
    }

    const shouldSendAssistantText =
      result.meta.replyFlowState !== 'onboarding' || !ONBOARDING_WHATSAPP_FLOW_ID;

    if (shouldSendAssistantText) {
      await sendWhatsAppMessage(phone, result.assistantMessage);
    }

    // Interactive prompts use the last entry's interactive info (most relevant)
    const lastEntry = entries[entries.length - 1];
    await sendOnboardingInteractivePrompts(
      { phone, messageId: lastEntry.messageId, interactiveId: lastEntry.interactiveId },
      result
    );
    await sendFinancialMutationFlowPrompt(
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

export async function processIncomingWhatsAppMessages(incomingMessages: any[]): Promise<void> {
  for (const msg of incomingMessages) {
    const inbound = parseInboundMessage(msg);
    if (!inbound) {
      console.log(`[WhatsApp] Skipping unsupported message type: ${String(msg?.type)}`);
      continue;
    }

    try {
      // Check opt-out before anything else: client responding PARAR/STOP
      if (inbound.kind === 'text' && isOptOutRequest(inbound.text)) {
        const handled = await handleClientOptOut(inbound.phone);
        if (handled) continue;
      }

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
}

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
    void processIncomingWhatsAppMessages(incomingMessages);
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

  const VERIFY_TOKEN = process.env.WHATSAPP_VERIFY_TOKEN || 'lev-verify';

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
    const flowPayload = parseRawFlowPayload(nfmReply?.response_json);
    if (flowPayload) {
      const flowSubmission = parseFlowSubmission(flowPayload);
      return {
        kind: 'flow_reply',
        phone,
        messageId,
        text: '[flow_reply]',
        interactiveId: 'flow:reply',
        flowSubmission: flowSubmission ?? undefined,
        flowPayload,
      };
    }
  }

  if (message.type === 'audio' && message.audio?.id) {
    const inlineMedia = parseInlineMockMedia(
      message.audio,
      message.audio.id,
      message.audio.mime_type || 'audio/ogg'
    );
    return {
      kind: 'audio',
      phone,
      messageId,
      text: '',
      mediaId: message.audio.id,
      mimeType: message.audio.mime_type,
      inlineMedia: inlineMedia ?? undefined,
      mockTranscription:
        typeof message.audio.mock_transcription === 'string'
          ? message.audio.mock_transcription
          : undefined,
    };
  }

  if (message.type === 'image' && message.image?.id) {
    const inlineMedia = parseInlineMockMedia(
      message.image,
      message.image.id,
      message.image.mime_type || 'image/jpeg'
    );
    return {
      kind: 'image',
      phone,
      messageId,
      text: '',
      mediaId: message.image.id,
      mimeType: message.image.mime_type,
      caption: message.image.caption,
      inlineMedia: inlineMedia ?? undefined,
    };
  }

  if (message.type === 'document' && message.document?.id) {
    const docMime = message.document.mime_type || 'application/octet-stream';
    if (isParseableDocument(docMime)) {
      const inlineMedia = parseInlineMockMedia(
        message.document,
        message.document.id,
        docMime
      );
      return {
        kind: 'document',
        phone,
        messageId,
        text: '',
        mediaId: message.document.id,
        mimeType: docMime,
        filename: message.document.filename || 'document',
        caption: message.document.caption,
        inlineMedia: inlineMedia ?? undefined,
      };
    }
    console.log(`[WhatsApp] Unsupported document MIME: ${docMime}, skipping`);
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
    const media = inbound.inlineMedia ?? await downloadWhatsAppMedia(inbound.mediaId);
    let transcription = inbound.mockTranscription?.trim() || '';
    if (!transcription) {
      try {
        transcription = await transcribeAudio(media);
      } catch (error) {
        if (!inbound.inlineMedia) {
          throw error;
        }
        console.warn(`[WhatsApp] Audio transcription failed for inline mock media (${inbound.mediaId}):`, error);
        transcription = '[audio sem transcricao]';
      }
    }
    part = { type: 'audio', media, transcription };
  } else if (inbound.kind === 'image' && inbound.mediaId) {
    const media = inbound.inlineMedia ?? await downloadWhatsAppMedia(inbound.mediaId);
    part = { type: 'image', media, caption: inbound.caption };
  } else if (inbound.kind === 'document' && inbound.mediaId) {
    const media = inbound.inlineMedia ?? await downloadWhatsAppMedia(inbound.mediaId);
    const doc = await parseDocument(media, inbound.filename || 'document');
    part = { type: 'document', doc, caption: inbound.caption };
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

function parseInlineMockMedia(
  mediaPayload: Record<string, unknown> | undefined,
  mediaId: string,
  fallbackMimeType: string,
): DownloadedMedia | null {
  const encoded = typeof mediaPayload?.mock_base64 === 'string'
    ? mediaPayload.mock_base64.trim()
    : '';
  if (!encoded) {
    return null;
  }

  const buffer = Buffer.from(encoded, 'base64');
  if (buffer.length === 0) {
    return null;
  }

  const mimeType = typeof mediaPayload?.mime_type === 'string' && mediaPayload.mime_type.trim().length > 0
    ? mediaPayload.mime_type
    : fallbackMimeType;

  return {
    buffer,
    mimeType,
    mediaId,
  };
}

function parseFlowSubmission(responseJson: unknown): OnboardingFlowSubmission | null {
  const payload = parseRawFlowPayload(responseJson);
  if (!payload) {
    return null;
  }

  const rawName =
    firstString(payload, ['name', 'full_name']) ??
    firstStringLoose(payload, ['full_name', 'fullname']);
  const rawPix =
    firstString(payload, ['pix_key', 'pix', 'chave_pix']) ??
    firstStringLoose(payload, ['pix_key', 'chave_pix', 'pixkey']);
  const rawProfession =
    firstString(payload, ['profession', 'profissao', 'occupation']) ??
    firstStringLoose(payload, ['profession', 'profissao', 'occupation']);
  const rawObjective =
    firstString(payload, ['objective', 'goal', 'app_goal', 'objective_with_app']) ??
    firstStringLoose(payload, ['objective_with_app', 'objective', 'app_goal', 'goal']);
  const rawSelfieToken =
    firstString(payload, ['selfie_token', 'selfie_photo', 'selfie', 'selfie_media_id']) ??
    firstStringLoose(payload, ['selfie_token', 'selfie_photo', 'selfie_media_id']);
  const rawSelfieConfirmed =
    firstString(payload, ['selfie_confirmed', 'confirm_selfie']) ??
    firstStringLoose(payload, ['selfie_confirmed', 'confirm_selfie']) ??
    ((firstBoolean(payload, ['selfie_confirmed', 'confirm_selfie']) ||
      firstBooleanLoose(payload, ['selfie_confirmed', 'confirm_selfie']))
      ? 'sim'
      : null);
  const rawPixConfirmed =
    firstString(payload, ['pix_confirmed', 'confirm_pix']) ??
    firstStringLoose(payload, ['pix_confirmed', 'confirm_pix']) ??
    ((firstBoolean(payload, ['pix_confirmed', 'confirm_pix']) ||
      firstBooleanLoose(payload, ['pix_confirmed', 'confirm_pix']))
      ? 'sim'
      : null);
  const rawConfirmOwnership =
    firstString(payload, ['confirm_ownership', 'confirmOwnership', 'ownership_confirmation']) ??
    firstStringLoose(payload, ['confirm_ownership', 'confirmOwnership', 'ownership_confirmation']) ??
    ((firstBoolean(payload, ['confirm_ownership', 'confirmOwnership', 'ownership_confirmation']) ||
      firstBooleanLoose(payload, ['confirm_ownership', 'confirmOwnership', 'ownership_confirmation']))
      ? 'sim'
      : null);
  const rawFlowToken =
    firstString(payload, ['flow_token', 'flowToken']) ??
    firstStringLoose(payload, ['flow_token', 'flowToken']);

  if (!rawName && !rawPix && !rawProfession && !rawObjective && !rawSelfieToken && !rawSelfieConfirmed && !rawPixConfirmed && !rawConfirmOwnership && !rawFlowToken) {
    return null;
  }

  return {
    ...(rawName ? { name: rawName } : {}),
    ...(rawPix ? { pixKey: rawPix } : {}),
    ...(rawProfession ? { profession: rawProfession } : {}),
    ...(rawObjective ? { objective: rawObjective } : {}),
    ...(rawSelfieToken ? { selfieToken: rawSelfieToken } : {}),
    ...(rawSelfieConfirmed ? { selfieConfirmed: rawSelfieConfirmed } : {}),
    ...(rawPixConfirmed ? { pixConfirmed: rawPixConfirmed } : {}),
    ...(rawConfirmOwnership ? { confirmOwnership: rawConfirmOwnership } : {}),
    ...(rawFlowToken ? { flowToken: rawFlowToken } : {}),
  };
}

function parseRawFlowPayload(responseJson: unknown): Record<string, unknown> | null {
  if (typeof responseJson === 'string') {
    try {
      const parsed = JSON.parse(responseJson);
      if (parsed && typeof parsed === 'object') {
        return parsed as Record<string, unknown>;
      }
      return null;
    } catch {
      return null;
    }
  }

  if (responseJson && typeof responseJson === 'object') {
    return responseJson as Record<string, unknown>;
  }

  return null;
}

function firstString(payload: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    for (const value of findValuesForKey(payload, key)) {
      const normalized = toStringValue(value);
      if (normalized) {
        return normalized;
      }
    }
  }

  return null;
}

function firstBoolean(payload: Record<string, unknown>, keys: string[]): boolean {
  for (const key of keys) {
    for (const value of findValuesForKey(payload, key)) {
      const normalized = toBooleanValue(value);
      if (normalized !== null) {
        return normalized;
      }
    }
  }

  return false;
}

function firstStringLoose(payload: Record<string, unknown>, keyHints: string[]): string | null {
  for (const hint of keyHints) {
    for (const value of findValuesForKeyLike(payload, (key) => keyMatchesHint(key, hint))) {
      const normalized = toStringValue(value);
      if (normalized) {
        return normalized;
      }
    }
  }

  return null;
}

function firstBooleanLoose(payload: Record<string, unknown>, keyHints: string[]): boolean {
  for (const hint of keyHints) {
    for (const value of findValuesForKeyLike(payload, (key) => keyMatchesHint(key, hint))) {
      const normalized = toBooleanValue(value);
      if (normalized !== null) {
        return normalized;
      }
    }
  }

  return false;
}

function findValuesForKey(payload: unknown, targetKey: string): unknown[] {
  const values: unknown[] = [];
  const visited = new Set<object>();
  const queue: unknown[] = [payload];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || typeof current !== 'object') {
      continue;
    }

    const obj = current as Record<string, unknown>;
    if (visited.has(obj)) {
      continue;
    }
    visited.add(obj);

    if (Object.prototype.hasOwnProperty.call(obj, targetKey)) {
      values.push(obj[targetKey]);
    }

    for (const nested of Object.values(obj)) {
      if (nested && typeof nested === 'object') {
        queue.push(nested);
      }
    }
  }

  return values;
}

function findValuesForKeyLike(
  payload: unknown,
  matcher: (key: string) => boolean
): unknown[] {
  const values: unknown[] = [];
  const visited = new Set<object>();
  const queue: unknown[] = [payload];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || typeof current !== 'object') {
      continue;
    }

    const obj = current as Record<string, unknown>;
    if (visited.has(obj)) {
      continue;
    }
    visited.add(obj);

    for (const [key, value] of Object.entries(obj)) {
      if (matcher(key)) {
        values.push(value);
      }

      if (value && typeof value === 'object') {
        queue.push(value);
      }
    }
  }

  return values;
}

function keyMatchesHint(key: string, hint: string): boolean {
  const normalizedKey = normalizeLooseKey(key);
  const normalizedHint = normalizeLooseKey(hint);
  if (!normalizedHint) {
    return false;
  }

  return (
    normalizedKey === normalizedHint ||
    normalizedKey.endsWith(normalizedHint) ||
    normalizedKey.includes(normalizedHint)
  );
}

function normalizeLooseKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function toStringValue(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }

    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        return toStringValue(JSON.parse(trimmed));
      } catch {
        return trimmed;
      }
    }

    return trimmed;
  }

  if (typeof value === 'number') {
    return String(value);
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const normalized = toStringValue(item);
      if (normalized) {
        return normalized;
      }
    }
    return null;
  }

  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const candidateKeys = ['id', 'media_id', 'mediaId', 'token', 'file_id', 'fileId', 'value', 'uri', 'url'];
    for (const key of candidateKeys) {
      if (Object.prototype.hasOwnProperty.call(obj, key)) {
        const normalized = toStringValue(obj[key]);
        if (normalized) {
          return normalized;
        }
      }
    }

    for (const nested of Object.values(obj)) {
      const normalized = toStringValue(nested);
      if (normalized) {
        return normalized;
      }
    }
  }

  return null;
}

function toBooleanValue(value: unknown): boolean | null {
  if (typeof value === 'boolean') {
    return value;
  }

  if (typeof value === 'number') {
    if (value === 1) {
      return true;
    }
    if (value === 0) {
      return false;
    }
  }

  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true' || normalized === 'sim' || normalized === 'yes' || normalized === '1') {
      return true;
    }
    if (normalized === 'false' || normalized === 'nao' || normalized === 'não' || normalized === 'no' || normalized === '0') {
      return false;
    }
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const normalized = toBooleanValue(item);
      if (normalized !== null) {
        return normalized;
      }
    }
  }

  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    for (const nested of Object.values(obj)) {
      const normalized = toBooleanValue(nested);
      if (normalized !== null) {
        return normalized;
      }
    }
  }

  return null;
}

async function handleFlowReply(inbound: ParsedInboundMessage): Promise<void> {
  if (inbound.flowPayload) {
    const handledNfse = await maybeHandleNfseFlowReply({
      phone: inbound.phone,
      payload: inbound.flowPayload,
    });
    if (handledNfse) {
      return;
    }
  }

  if (!inbound.flowSubmission) {
    return;
  }

  const hasPayload = hasOnboardingFlowPayload(inbound.flowSubmission);
  if (!hasPayload) {
    await sendWhatsAppText(inbound.phone, ONBOARDING_COPY.failure);
    if (ONBOARDING_WHATSAPP_FLOW_ID) {
      await sendOnboardingFlowMessageWithModeFallback(inbound.phone, {
        flowId: ONBOARDING_WHATSAPP_FLOW_ID,
        ...buildOnboardingRetryFlowLaunchPayload(inbound.phone),
      });
    }
    return;
  }

  await sendWhatsAppReaction(inbound.phone, inbound.messageId, '👀');
  await sendWhatsAppTypingIndicator(inbound.messageId, inbound.phone);
  const result = await applyOnboardingFlowSubmission(inbound.phone, inbound.flowSubmission);
  await sendWhatsAppReaction(inbound.phone, inbound.messageId, '');

  if (result.completed) {
    await sendWhatsAppText(inbound.phone, ONBOARDING_COPY.success);
    return;
  }

  await sendWhatsAppText(inbound.phone, ONBOARDING_COPY.failure);
  if (ONBOARDING_WHATSAPP_FLOW_ID) {
    await sendOnboardingFlowMessageWithModeFallback(inbound.phone, {
      flowId: ONBOARDING_WHATSAPP_FLOW_ID,
      ...buildOnboardingRetryFlowLaunchPayload(inbound.phone),
    });
  }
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

  if (!ONBOARDING_WHATSAPP_FLOW_ID) {
    return;
  }

  if (ctx.interactiveId === ACTION_IDS.ONBOARDING_LEARN_MORE) {
    await sendWhatsAppText(ctx.phone, ONBOARDING_COPY.learnMore);
  }

  const shouldSendFlow =
    !ctx.interactiveId ||
    ctx.interactiveId === ACTION_IDS.ONBOARDING_START_SIGNUP ||
    ctx.interactiveId === ACTION_IDS.ONBOARDING_CONTINUE ||
    ctx.interactiveId === ACTION_IDS.ONBOARDING_LEARN_MORE;

  if (!shouldSendFlow) {
    return;
  }

  const onboardingInstruction = getOnboardingInstruction(result.meta.isNewUser);

  await sendWhatsAppText(
    ctx.phone,
    onboardingInstruction
  );

  await sendOnboardingFlowMessageWithModeFallback(ctx.phone, {
    flowId: ONBOARDING_WHATSAPP_FLOW_ID,
    ...buildOnboardingFlowLaunchPayload(ctx.phone),
  });
}

async function sendFinancialMutationFlowPrompt(
  ctx: BatchContext,
  result: ChatResult
): Promise<void> {
  if (result.meta.flowState !== 'financial_assistant') {
    return;
  }

  if (!FINANCIAL_FLOW_AUTO_PROMPT) {
    return;
  }

  if (!result.meta.shouldLaunchFinancialFlow) {
    return;
  }

  if (!FINANCIAL_WHATSAPP_FLOW_ID) {
    return;
  }

  await sendFinancialFlowMessageWithModeFallback(ctx.phone, {
    flowId: FINANCIAL_WHATSAPP_FLOW_ID,
    flowToken: `lev-financial-${ctx.phone}-${Date.now()}`,
    ctaText: 'Preencher no fluxo',
    bodyText: 'Para confirmar os dados com seguranca, vamos usar o formulario nativo do WhatsApp.',
    footerText: 'Lev operacoes',
    headerText: 'Confirmar Operacao',
  });
}

type FlowLaunchInput = {
  flowId: string;
  flowToken: string;
  ctaText: string;
  bodyText: string;
  footerText?: string;
  headerText?: string;
};

async function sendOnboardingFlowMessageWithModeFallback(
  to: string,
  input: FlowLaunchInput
): Promise<boolean> {
  const sentPrimary = await sendWhatsAppFlowMessage(to, {
    ...input,
    mode: ONBOARDING_WHATSAPP_FLOW_MODE,
  });

  if (sentPrimary) {
    return true;
  }

  if (ONBOARDING_WHATSAPP_FLOW_MODE !== 'published') {
    return false;
  }

  console.log('[WhatsApp] Published flow launch failed; retrying in draft mode');
  return sendWhatsAppFlowMessage(to, {
    ...input,
    mode: 'draft',
  });
}

// --- Opt-out handling ---

const OPT_OUT_KEYWORDS = new Set(['parar', 'stop', 'cancelar cobrancas', 'cancelar cobranças']);

function isOptOutRequest(text: string): boolean {
  return OPT_OUT_KEYWORDS.has(text.trim().toLowerCase());
}

/**
 * Check if the phone belongs to a known client (not a Lev user).
 * If so, mark them as opted-out and confirm.
 * Returns true if handled (caller should skip normal flow).
 */
async function handleClientOptOut(phone: string): Promise<boolean> {
  const clientRows = await db
    .select()
    .from(clients)
    .where(eq(clients.phone, phone));

  if (clientRows.length === 0) {
    return false; // Not a known client — continue normal flow
  }

  // Mark all client records with this phone as opted-out
  await db
    .update(clients)
    .set({ cobrancaOptOut: true, updatedAt: new Date() })
    .where(eq(clients.phone, phone));

  await sendWhatsAppText(
    phone,
    'Cobrancas desativadas. Voce nao recebera mais lembretes de pagamento por aqui.'
  );

  console.log(`[WhatsApp] Client opt-out: ${phone} (${clientRows.length} record(s) updated)`);
  return true;
}

async function sendFinancialFlowMessageWithModeFallback(
  to: string,
  input: FlowLaunchInput
): Promise<boolean> {
  const sentPrimary = await sendWhatsAppFlowMessage(to, {
    ...input,
    mode: FINANCIAL_WHATSAPP_FLOW_MODE,
  });

  if (sentPrimary) {
    return true;
  }

  if (FINANCIAL_WHATSAPP_FLOW_MODE !== 'published') {
    return false;
  }

  console.log('[WhatsApp] Published financial flow launch failed; retrying in draft mode');
  return sendWhatsAppFlowMessage(to, {
    ...input,
    mode: 'draft',
  });
}
