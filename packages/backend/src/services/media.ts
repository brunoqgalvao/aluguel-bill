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

export interface ParsedDocument {
  /** 'pdf' goes native to Claude, 'text' goes as PlainTextSource */
  kind: 'pdf' | 'text';
  /** For PDF: base64 string. For text: the extracted plain text. */
  data: string;
  filename: string;
  mimeType: string;
}

/** MIME types we know how to handle */
const PARSEABLE_MIMES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', // docx
  'application/msword', // doc (older)
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', // xlsx
  'application/vnd.ms-excel', // xls
  'text/csv',
  'text/plain',
]);

export function isParseableDocument(mimeType: string): boolean {
  return PARSEABLE_MIMES.has(mimeType);
}

/**
 * Parse a downloaded document into a format Claude can consume.
 * - PDF → base64 (Claude reads PDFs natively via DocumentBlockParam)
 * - DOCX → extract text via mammoth
 * - XLSX/XLS → extract text via xlsx (sheet by sheet, tab-separated)
 * - CSV/TXT → pass through as-is
 */
export async function parseDocument(media: DownloadedMedia, filename: string): Promise<ParsedDocument> {
  const mime = media.mimeType;

  if (mime === 'application/pdf') {
    return {
      kind: 'pdf',
      data: media.buffer.toString('base64'),
      filename,
      mimeType: mime,
    };
  }

  if (
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    mime === 'application/msword'
  ) {
    const mammoth = await import('mammoth');
    const result = await mammoth.extractRawText({ buffer: media.buffer });
    console.log(`[Media] Parsed DOCX ${media.mediaId}: ${result.value.length} chars`);
    return {
      kind: 'text',
      data: result.value,
      filename,
      mimeType: mime,
    };
  }

  if (
    mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    mime === 'application/vnd.ms-excel'
  ) {
    const XLSX = await import('xlsx');
    const workbook = XLSX.read(media.buffer, { type: 'buffer' });
    const sheets: string[] = [];
    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      const text = XLSX.utils.sheet_to_csv(sheet);
      sheets.push(`--- ${sheetName} ---\n${text}`);
    }
    const fullText = sheets.join('\n\n');
    console.log(`[Media] Parsed XLSX ${media.mediaId}: ${workbook.SheetNames.length} sheets, ${fullText.length} chars`);
    return {
      kind: 'text',
      data: fullText,
      filename,
      mimeType: mime,
    };
  }

  // CSV, TXT — just read as UTF-8
  const text = media.buffer.toString('utf-8');
  console.log(`[Media] Read text file ${media.mediaId}: ${text.length} chars`);
  return {
    kind: 'text',
    data: text,
    filename,
    mimeType: mime,
  };
}
