export interface Message {
  id: string
  text: string
  sender: 'user' | 'assistant'
  timestamp: Date
}

export interface ChatMeta {
  sessionId?: string
  isNewSession?: boolean
  flowState?: string
  replyFlowState?: string
  flowStateBefore?: string
  onboardingState?: string
  onboardingStateBefore?: string
  onboardingAdvanced?: boolean
  mutationIntentDetected?: boolean
  directMutationRequested?: boolean
  shouldLaunchFinancialFlow?: boolean
}

export interface SendMessageResult {
  message: string
  meta?: ChatMeta
}

const API_BASE = 'http://localhost:3015'
const WS_BASE = 'ws://localhost:3015'
const MOCK_API_BASE = `${API_BASE}/api/mock`

export async function sendMessage(phone: string, message: string): Promise<SendMessageResult> {
  const response = await fetch(`${API_BASE}/api/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ phone, message }),
  })

  if (!response.ok) {
    throw new Error(`Failed to send message: ${response.statusText}`)
  }

  const data = await response.json()
  return {
    message: data.message,
    meta: data.meta,
  }
}

async function sendMockTurn(payload: Record<string, unknown>): Promise<void> {
  const response = await fetch(`${MOCK_API_BASE}/turn`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  })

  if (!response.ok) {
    throw new Error(`Failed to send mock turn: ${response.statusText}`)
  }
}

export async function sendMockText(phone: string, text: string): Promise<void> {
  await sendMockTurn({
    phone,
    kind: 'text',
    text,
  })
}

export async function sendMockButtonReply(
  phone: string,
  reply: { id: string; title: string }
): Promise<void> {
  await sendMockTurn({
    phone,
    kind: 'button_reply',
    id: reply.id,
    title: reply.title,
  })
}

export async function sendMockListReply(
  phone: string,
  reply: { id: string; title: string }
): Promise<void> {
  await sendMockTurn({
    phone,
    kind: 'list_reply',
    id: reply.id,
    title: reply.title,
  })
}

export async function sendMockFlowReply(
  phone: string,
  responseJson: Record<string, unknown>
): Promise<void> {
  await sendMockTurn({
    phone,
    kind: 'flow_reply',
    responseJson,
  })
}

export async function sendMockAudio(
  phone: string,
  payload: { base64: string; mimeType: string; transcription?: string }
): Promise<void> {
  await sendMockTurn({
    phone,
    kind: 'audio',
    base64: payload.base64,
    mimeType: payload.mimeType,
    ...(payload.transcription ? { transcription: payload.transcription } : {}),
  })
}

export async function sendMockImage(
  phone: string,
  payload: { base64: string; mimeType: string; caption?: string }
): Promise<void> {
  await sendMockTurn({
    phone,
    kind: 'image',
    base64: payload.base64,
    mimeType: payload.mimeType,
    ...(payload.caption ? { caption: payload.caption } : {}),
  })
}

export async function sendMockDocument(
  phone: string,
  payload: {
    base64: string
    mimeType: string
    filename?: string
    caption?: string
  }
): Promise<void> {
  await sendMockTurn({
    phone,
    kind: 'document',
    base64: payload.base64,
    mimeType: payload.mimeType,
    ...(payload.filename ? { filename: payload.filename } : {}),
    ...(payload.caption ? { caption: payload.caption } : {}),
  })
}

interface ConnectWebSocketOptions {
  onEvent: (event: WsIncomingEvent) => void
  onError: (error: Event) => void
  onOpen?: () => void
  onClose?: () => void
}

export type WsIncomingEvent =
  | {
      kind: 'assistant_message'
      message: Message
      raw: Record<string, unknown>
    }
  | {
      kind: 'typing'
      active: boolean
    }
  | {
      kind: 'interactive'
      interactiveType: 'button' | 'list' | 'flow'
      payload: Record<string, unknown>
    }
  | {
      kind: 'unknown'
      payload: Record<string, unknown>
    }

export function connectWebSocket(
  phone: string,
  options: ConnectWebSocketOptions
): WebSocket {
  const ws = new WebSocket(`${WS_BASE}?phone=${encodeURIComponent(phone)}`)

  ws.addEventListener('open', () => {
    console.log('WebSocket connected for phone:', phone)
    options.onOpen?.()
  })

  ws.addEventListener('message', (event) => {
    try {
      const data = JSON.parse(event.data) as Record<string, unknown>

      if (data.type === 'typing') {
        options.onEvent({
          kind: 'typing',
          active: Boolean(data.active),
        })
        return
      }

      if (data.type === 'interactive' && typeof data.interactiveType === 'string') {
        const interactiveType = data.interactiveType
        if (interactiveType === 'button' || interactiveType === 'list' || interactiveType === 'flow') {
          options.onEvent({
            kind: 'interactive',
            interactiveType,
            payload: data,
          })
          return
        }
      }

      if (typeof data.content === 'string') {
        options.onEvent({
          kind: 'assistant_message',
          message: {
            id: crypto.randomUUID(),
            text: data.content,
            sender: 'assistant',
            timestamp: new Date(
              typeof data.timestamp === 'string' || typeof data.timestamp === 'number'
                ? data.timestamp
                : Date.now()
            ),
          },
          raw: data,
        })
        return
      }

      options.onEvent({
        kind: 'unknown',
        payload: data,
      })
    } catch (error) {
      console.error('Failed to parse WebSocket message:', error)
    }
  })

  ws.addEventListener('error', options.onError)

  ws.addEventListener('close', () => {
    console.log('WebSocket disconnected')
    options.onClose?.()
  })

  return ws
}
