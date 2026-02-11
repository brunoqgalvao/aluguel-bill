/**
 * Message batcher / debounce system.
 *
 * When a user sends multiple messages in rapid succession (common on WhatsApp),
 * we collect them and process them as a single batch after a quiet period.
 *
 * How it works:
 * 1. First message arrives → start a timer (DEBOUNCE_MS)
 * 2. More messages arrive → reset the timer, add to batch
 * 3. Timer fires (no new messages for DEBOUNCE_MS) → process the entire batch
 */

import type { DownloadedMedia, ParsedDocument } from './media.js';

const DEBOUNCE_MS = 2000; // 2 seconds of silence before processing

export type MessagePart =
  | { type: 'text'; text: string }
  | { type: 'audio'; media: DownloadedMedia; transcription: string }
  | { type: 'image'; media: DownloadedMedia; caption?: string }
  | { type: 'document'; doc: ParsedDocument; caption?: string };

export interface BatchEntry {
  part: MessagePart;
  messageId: string;
  /** For interactive replies (button_reply, list_reply) */
  interactiveId?: string;
}

export interface ReadyBatch {
  phone: string;
  entries: BatchEntry[];
}

interface PendingBatch {
  phone: string;
  entries: BatchEntry[];
  timer: ReturnType<typeof setTimeout>;
}

type BatchProcessor = (batch: ReadyBatch) => Promise<void>;

class MessageBatcher {
  private pending = new Map<string, PendingBatch>();
  private processor: BatchProcessor | null = null;

  /**
   * Register the function that processes a complete batch.
   * Must be called once at startup.
   */
  onBatchReady(processor: BatchProcessor) {
    this.processor = processor;
  }

  /**
   * Add a message entry to the batch for a phone number.
   * Resets the debounce timer each time.
   */
  add(phone: string, entry: BatchEntry) {
    const existing = this.pending.get(phone);

    if (existing) {
      clearTimeout(existing.timer);
      existing.entries.push(entry);
      existing.timer = this.createTimer(phone);
      console.log(`[Batcher] Added to batch for ${phone} (${existing.entries.length} entries, timer reset)`);
    } else {
      const batch: PendingBatch = {
        phone,
        entries: [entry],
        timer: this.createTimer(phone),
      };
      this.pending.set(phone, batch);
      console.log(`[Batcher] New batch for ${phone}`);
    }
  }

  private createTimer(phone: string): ReturnType<typeof setTimeout> {
    return setTimeout(() => {
      this.flush(phone);
    }, DEBOUNCE_MS);
  }

  private async flush(phone: string) {
    const batch = this.pending.get(phone);
    if (!batch) return;

    this.pending.delete(phone);

    if (!this.processor) {
      console.error('[Batcher] No processor registered! Dropping batch.');
      return;
    }

    const entryCount = batch.entries.length;
    console.log(`[Batcher] Flushing batch for ${phone} (${entryCount} entr${entryCount > 1 ? 'ies' : 'y'})`);

    try {
      await this.processor({ phone: batch.phone, entries: batch.entries });
    } catch (err) {
      console.error(`[Batcher] Error processing batch for ${phone}:`, err);
    }
  }

  /** How many phones have pending batches (for debugging). */
  get pendingCount(): number {
    return this.pending.size;
  }
}

export const messageBatcher = new MessageBatcher();
