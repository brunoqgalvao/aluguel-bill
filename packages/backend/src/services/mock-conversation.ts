import { wsManager } from '../ws.js';

const MOCK_WHATSAPP_PHONE_PREFIX = process.env.MOCK_WHATSAPP_PHONE_PREFIX || 'mock:';
const MAX_EVENTS_PER_PHONE = 1500;

export type MockTurnKind =
  | 'text'
  | 'button_reply'
  | 'list_reply'
  | 'flow_reply'
  | 'audio'
  | 'image'
  | 'document';

export interface MockConversationEvent {
  cursor: number;
  phone: string;
  timestamp: string;
  source: 'mock_turn' | 'ws_broadcast';
  payload: Record<string, unknown>;
}

interface PhoneEventState {
  nextCursor: number;
  events: MockConversationEvent[];
}

const eventStore = new Map<string, PhoneEventState>();
let wsSubscriptionInitialized = false;

function getPhoneState(phone: string): PhoneEventState {
  const existing = eventStore.get(phone);
  if (existing) {
    return existing;
  }

  const created: PhoneEventState = {
    nextCursor: 1,
    events: [],
  };
  eventStore.set(phone, created);
  return created;
}

function appendEvent(
  phone: string,
  source: MockConversationEvent['source'],
  payload: Record<string, unknown>,
): MockConversationEvent {
  const state = getPhoneState(phone);
  const event: MockConversationEvent = {
    cursor: state.nextCursor,
    phone,
    source,
    payload,
    timestamp: new Date().toISOString(),
  };

  state.nextCursor += 1;
  state.events.push(event);

  if (state.events.length > MAX_EVENTS_PER_PHONE) {
    state.events.splice(0, state.events.length - MAX_EVENTS_PER_PHONE);
  }

  return event;
}

function ensureWsSubscription() {
  if (wsSubscriptionInitialized) {
    return;
  }

  wsManager.onBroadcast((phone, payload) => {
    if (!isMockPhone(phone)) {
      return;
    }
    appendEvent(phone, 'ws_broadcast', payload);
  });

  wsSubscriptionInitialized = true;
}

ensureWsSubscription();

export function isMockPhone(phone: string): boolean {
  return phone.startsWith(MOCK_WHATSAPP_PHONE_PREFIX);
}

export function recordMockTurnEvent(
  phone: string,
  kind: MockTurnKind,
  payload: Record<string, unknown>,
): MockConversationEvent {
  return appendEvent(phone, 'mock_turn', {
    kind,
    ...payload,
  });
}

export function listMockConversationEvents(
  phone: string,
  options?: { after?: number; limit?: number },
): {
  events: MockConversationEvent[];
  nextCursor: number;
} {
  const after = options?.after ?? 0;
  const limit = Math.min(Math.max(options?.limit ?? 100, 1), 500);
  const state = getPhoneState(phone);
  const events = state.events
    .filter((event) => event.cursor > after)
    .slice(0, limit);
  const nextCursor = events.length > 0 ? events[events.length - 1].cursor : after;

  return {
    events,
    nextCursor,
  };
}

function renderEventForLlm(event: MockConversationEvent): string | null {
  if (event.source === 'mock_turn') {
    const kind = String(event.payload.kind ?? 'unknown');
    if (kind === 'text') {
      return `[${event.timestamp}] USER_TEXT: ${String(event.payload.text ?? '')}`;
    }
    if (kind === 'button_reply' || kind === 'list_reply') {
      return `[${event.timestamp}] USER_INTERACTIVE_REPLY: kind=${kind} id=${String(event.payload.id ?? '')} title=${String(event.payload.title ?? '')}`;
    }
    if (kind === 'flow_reply') {
      return `[${event.timestamp}] USER_FLOW_REPLY: ${JSON.stringify(event.payload.responseJson ?? {}, null, 0)}`;
    }
    if (kind === 'audio') {
      return `[${event.timestamp}] USER_AUDIO: mime=${String(event.payload.mimeType ?? '')} transcription_hint=${String(event.payload.transcription ?? '')}`;
    }
    if (kind === 'image') {
      return `[${event.timestamp}] USER_IMAGE: mime=${String(event.payload.mimeType ?? '')} caption=${String(event.payload.caption ?? '')}`;
    }
    if (kind === 'document') {
      return `[${event.timestamp}] USER_DOCUMENT: filename=${String(event.payload.filename ?? '')} mime=${String(event.payload.mimeType ?? '')}`;
    }
    return `[${event.timestamp}] USER_EVENT: ${JSON.stringify(event.payload)}`;
  }

  const payload = event.payload;
  if (payload.role === 'assistant' && typeof payload.content === 'string') {
    return `[${event.timestamp}] ASSISTANT: ${payload.content}`;
  }

  if (payload.type === 'interactive' && payload.interactiveType === 'flow') {
    const flow = (payload.flow ?? {}) as Record<string, unknown>;
    return `[${event.timestamp}] SYSTEM_FLOW: cta=${String(flow.ctaText ?? '')} body=${String(flow.bodyText ?? '')} header=${String(flow.headerText ?? '')}`;
  }

  if (payload.type === 'interactive' && payload.interactiveType === 'button') {
    const buttons = Array.isArray(payload.buttons)
      ? payload.buttons as Array<{ id?: string; title?: string }>
      : [];
    const options = buttons
      .map((button) => `${String(button.id ?? '')}:${String(button.title ?? '')}`)
      .join(' | ');
    return `[${event.timestamp}] SYSTEM_BUTTONS: ${String(payload.bodyText ?? '')} | options=${options}`;
  }

  if (payload.type === 'interactive' && payload.interactiveType === 'list') {
    const sections = Array.isArray(payload.sections)
      ? payload.sections as Array<{ rows?: Array<{ id?: string; title?: string }> }>
      : [];
    const rows = sections.flatMap((section) => Array.isArray(section.rows) ? section.rows : []);
    const options = rows.map((row) => `${String(row.id ?? '')}:${String(row.title ?? '')}`).join(' | ');
    return `[${event.timestamp}] SYSTEM_LIST: ${String(payload.bodyText ?? '')} | options=${options}`;
  }

  if (payload.type === 'typing' && payload.active === true) {
    return `[${event.timestamp}] SYSTEM_TYPING: active=true`;
  }

  return null;
}

export function buildMockConversationTranscript(
  phone: string,
  format: 'llm_prompt' | 'jsonl',
): string {
  const state = getPhoneState(phone);
  const events = state.events;

  if (format === 'jsonl') {
    return events.map((event) => JSON.stringify(event)).join('\n');
  }

  const lines: string[] = [
    'Lev Mock WhatsApp Transcript',
    `Phone: ${phone}`,
    `GeneratedAt: ${new Date().toISOString()}`,
    '---',
  ];

  for (const event of events) {
    const rendered = renderEventForLlm(event);
    if (rendered) {
      lines.push(rendered);
    }
  }

  return lines.join('\n');
}
