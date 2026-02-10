export interface Message {
  id: string
  text: string
  sender: 'user' | 'assistant'
  timestamp: Date
}

const API_BASE = 'http://localhost:3015'
const WS_BASE = 'ws://localhost:3015'

export async function sendMessage(phone: string, message: string): Promise<string> {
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
  return data.message
}

export function connectWebSocket(
  phone: string,
  onMessage: (message: Message) => void,
  onError: (error: Event) => void
): WebSocket {
  const ws = new WebSocket(`${WS_BASE}?phone=${encodeURIComponent(phone)}`)

  ws.addEventListener('open', () => {
    console.log('WebSocket connected for phone:', phone)
  })

  ws.addEventListener('message', (event) => {
    try {
      const data = JSON.parse(event.data)
      onMessage({
        id: crypto.randomUUID(),
        text: data.content,
        sender: data.role || 'assistant',
        timestamp: new Date(data.timestamp || Date.now()),
      })
    } catch (error) {
      console.error('Failed to parse WebSocket message:', error)
    }
  })

  ws.addEventListener('error', onError)

  ws.addEventListener('close', () => {
    console.log('WebSocket disconnected')
  })

  return ws
}
