/**
 * WhatsApp media download + processing service.
 *
 * Downloads audio/image via Zap Gateway's media proxy (single call, no Meta token needed).
 * Transcribes audio via OpenAI Whisper.
 * Converts images to base64 for Claude vision.
 *
 * Flow: media_id → GET gateway/api/media/:id?phone=X → binary
 */

import OpenAI, { toFile } from 'openai';

const ZAP_GATEWAY_URL = process.env.ZAP_GATEWAY_URL || 'https://zap-gateway-421768392012.us-central1.run.app';
const ZAP_GATEWAY_API_KEY = process.env.ZAP_GATEWAY_API_KEY || '';
const WHATSAPP_BUSINESS_NUMBER = process.env.WHATSAPP_BUSINESS_NUMBER || '';

let openaiClient: OpenAI | null = null;
function getOpenAI(): OpenAI {
  if (!openaiClient) {
    if (!process.env.OPENAI_API_KEY) {
      throw new Error('OPENAI_API_KEY is not set. Cannot transcribe audio without it.');
    }
    openaiClient = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  }
  return openaiClient;
}

export interface DownloadedMedia {
  buffer: Buffer;
  mimeType: string;
  mediaId: string;
}

/**
 * Downloads media via Zap Gateway's proxy endpoint.
 * The gateway handles Meta's two-step dance (resolve URL + download binary) internally.
 * No WHATSAPP_ACCESS_TOKEN needed — the gateway owns the token.
 */
export async function downloadWhatsAppMedia(mediaId: string): Promise<DownloadedMedia> {
  const url = `${ZAP_GATEWAY_URL}/api/media/${mediaId}?phone=${WHATSAPP_BUSINESS_NUMBER}`;

  const response = await fetch(url, {
    headers: { 'x-api-key': ZAP_GATEWAY_API_KEY },
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Failed to download media ${mediaId} via gateway [${response.status}]: ${body}`);
  }

  const mimeType = response.headers.get('content-type') || 'application/octet-stream';
  const arrayBuffer = await response.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  console.log(`[Media] Downloaded ${mediaId} via gateway (${mimeType}, ${buffer.length} bytes)`);

  return {
    buffer,
    mimeType,
    mediaId,
  };
}

/**
 * Transcribes audio using OpenAI Whisper API.
 * WhatsApp sends audio/ogg; codecs=opus — Whisper handles this natively.
 * Returns the transcribed text in Portuguese.
 */
export async function transcribeAudio(media: DownloadedMedia): Promise<string> {
  const openai = getOpenAI();

  // Map WhatsApp MIME types to file extensions Whisper expects
  const extMap: Record<string, string> = {
    'audio/ogg': 'ogg',
    'audio/ogg; codecs=opus': 'ogg',
    'audio/mpeg': 'mp3',
    'audio/mp4': 'mp4',
    'audio/wav': 'wav',
    'audio/webm': 'webm',
  };
  const ext = extMap[media.mimeType] || 'ogg';

  const file = await toFile(media.buffer, `audio.${ext}`, { type: media.mimeType });

  const transcription = await openai.audio.transcriptions.create({
    model: 'whisper-1',
    file,
    language: 'pt',
  });

  console.log(`[Media] Transcribed audio ${media.mediaId}: "${transcription.text.substring(0, 80)}..."`);

  return transcription.text;
}

/**
 * Converts image to a base64 source suitable for Claude's vision API.
 * Claude supports: image/jpeg, image/png, image/gif, image/webp.
 * WhatsApp typically sends image/jpeg.
 */
export function imageToBase64(media: DownloadedMedia): { type: 'base64'; media_type: string; data: string } {
  return {
    type: 'base64',
    media_type: media.mimeType,
    data: media.buffer.toString('base64'),
  };
}
