/**
 * Message batcher / debounce system.
 *
 * When a user sends multiple messages in rapid succession (common on WhatsApp),
 * we collect them and process them as a single batch after a quiet period.
 *
 * Important behavior:
 * - Debounce window is 5s.
 * - Processing is serialized per phone (no concurrent runs for the same phone).
 * - If new messages arrive while a run is in-flight, they wait for the next run.
 *
 * How it works:
 * 1. First message arrives → start/restart a timer (DEBOUNCE_MS)
 * 2. More messages arrive → reset the timer, keep accumulating entries
 * 3. Timer fires (no new messages for DEBOUNCE_MS) → mark batch as ready
 * 4. If phone is idle, process immediately; otherwise wait current run to finish
 */

import type { DownloadedMedia, ParsedDocument } from './media.js';

const DEBOUNCE_MS = 5000; // 5 seconds of silence before processing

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

interface PhoneState {
  phone: string;
  entries: BatchEntry[];
  timer: ReturnType<typeof setTimeout> | null;
  readyToFlush: boolean;
  inFlight: boolean;
}

type BatchProcessor = (batch: ReadyBatch) => Promise<void>;

class MessageBatcher {
  private states = new Map<string, PhoneState>();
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
    const state = this.getOrCreateState(phone);

    state.entries.push(entry);
    this.resetTimer(state);

    console.log(`[Batcher] Added entry for ${phone} (${state.entries.length} queued)`);
  }

  private getOrCreateState(phone: string): PhoneState {
    const existing = this.states.get(phone);
    if (existing) {
      return existing;
    }

    const created: PhoneState = {
      phone,
      entries: [],
      timer: null,
      readyToFlush: false,
      inFlight: false,
    };
    this.states.set(phone, created);
    return created;
  }

  private resetTimer(state: PhoneState) {
    if (state.timer) {
      clearTimeout(state.timer);
    }

    state.timer = setTimeout(() => {
      this.markReady(state.phone);
    }, DEBOUNCE_MS);
  }

  private markReady(phone: string) {
    const state = this.states.get(phone);
    if (!state) return;

    state.timer = null;
    state.readyToFlush = true;
    void this.maybeFlush(phone);
  }

  private async maybeFlush(phone: string) {
    const state = this.states.get(phone);
    if (!state) return;

    if (!this.processor) {
      console.error('[Batcher] No processor registered! Dropping batch.');
      state.entries = [];
      state.readyToFlush = false;
      this.cleanupIfIdle(state);
      return;
    }

    if (state.inFlight || !state.readyToFlush || state.entries.length === 0) {
      return;
    }

    const entriesToProcess = state.entries.slice();
    state.entries = [];
    state.readyToFlush = false;
    state.inFlight = true;

    const entryCount = entriesToProcess.length;
    console.log(`[Batcher] Flushing batch for ${phone} (${entryCount} entr${entryCount > 1 ? 'ies' : 'y'})`);

    try {
      await this.processor({ phone, entries: entriesToProcess });
    } catch (err) {
      console.error(`[Batcher] Error processing batch for ${phone}:`, err);
    } finally {
      state.inFlight = false;
    }

    // If a timer elapsed while we were in-flight, flush immediately.
    if (state.readyToFlush && state.entries.length > 0) {
      void this.maybeFlush(phone);
      return;
    }

    this.cleanupIfIdle(state);
  }

  private cleanupIfIdle(state: PhoneState) {
    if (!state.timer && !state.inFlight && !state.readyToFlush && state.entries.length === 0) {
      this.states.delete(state.phone);
    }
  }

  /** How many phones have pending batches (for debugging). */
  get pendingCount(): number {
    return this.states.size;
  }
}

export const messageBatcher = new MessageBatcher();
