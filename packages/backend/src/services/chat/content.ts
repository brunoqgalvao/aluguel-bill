import Anthropic from '@anthropic-ai/sdk';
import { imageToBase64 } from '../media.js';
import type { MessagePart } from '../message-batcher.js';

export function buildTextFromParts(parts: MessagePart[]): string {
  const texts: string[] = [];

  for (const part of parts) {
    if (part.type === 'text') {
      texts.push(part.text);
    } else if (part.type === 'image' && part.caption) {
      texts.push(part.caption);
    } else if (part.type === 'audio') {
      texts.push(part.transcription);
    } else if (part.type === 'image') {
      texts.push('[imagem]');
    } else if (part.type === 'document') {
      if (part.caption) {
        texts.push(part.caption);
      }
      if (part.doc.kind === 'text') {
        texts.push(`[documento: ${part.doc.filename}]\n${part.doc.data.substring(0, 500)}`);
      } else {
        texts.push(`[documento PDF: ${part.doc.filename}]`);
      }
    }
  }

  return texts.join('\n');
}

export function buildClaudeContentBlocks(parts: MessagePart[]): Anthropic.ContentBlockParam[] {
  const blocks: Anthropic.ContentBlockParam[] = [];

  for (const part of parts) {
    if (part.type === 'text') {
      blocks.push({ type: 'text', text: part.text });
    } else if (part.type === 'image') {
      const source = imageToBase64(part.media);
      blocks.push({
        type: 'image',
        source: {
          type: 'base64',
          media_type: source.media_type as 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp',
          data: source.data,
        },
      });
      if (part.caption) {
        blocks.push({ type: 'text', text: part.caption });
      }
    } else if (part.type === 'audio') {
      blocks.push({
        type: 'text',
        text: `[Áudio transcrito]: ${part.transcription}`,
      });
    } else if (part.type === 'document') {
      if (part.doc.kind === 'pdf') {
        blocks.push({
          type: 'document',
          source: {
            type: 'base64',
            media_type: 'application/pdf',
            data: part.doc.data,
          },
        });
      } else {
        blocks.push({
          type: 'document',
          source: {
            type: 'text',
            media_type: 'text/plain',
            data: part.doc.data,
          },
        });
      }

      if (part.caption) {
        blocks.push({ type: 'text', text: part.caption });
      } else {
        blocks.push({ type: 'text', text: `[Documento: ${part.doc.filename}]` });
      }
    }
  }

  if (blocks.length === 0) {
    blocks.push({ type: 'text', text: '[mensagem vazia]' });
  }

  return blocks;
}
