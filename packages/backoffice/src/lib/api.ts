export type FlowState = 'onboarding' | 'financial_assistant'
export type OnboardingState = 'needs_name' | 'needs_pix_key' | 'needs_profession' | 'completed'
export type ContractStatus = 'draft' | 'active' | 'paused' | 'completed' | 'cancelled'

export interface Overview {
  users: number
  sessions: number
  messages: number
  clients: number
  receivables: number
  cobrancas: number
  contracts: number
  receivablesAmountTotal: string
  receivablesAmountOpen: string
}

export interface User {
  id: string
  phone: string
  name: string | null
  pixKey: string | null
  profession: string | null
  onboardingState: OnboardingState
  flowState: FlowState
  createdAt: string
  updatedAt: string
}

export interface Session {
  id: string
  userId: string
  status: 'active' | 'closed'
  startedAt: string
  lastMessageAt: string
  endedAt: string | null
  userPhone: string | null
  userName: string | null
}

export interface Message {
  id: string
  sessionId: string | null
  phone: string
  role: 'user' | 'assistant'
  flowState: FlowState
  content: string
  createdAt: string
  userId: string | null
  userName: string | null
}

export interface Client {
  id: string
  userId: string
  name: string
  phone: string | null
  email: string | null
  cpfCnpj: string | null
  notes: string | null
  cobrancaOptOut: boolean
  createdAt: string
  updatedAt: string
  userPhone: string | null
  userName: string | null
}

export interface Receivable {
  id: string
  userId: string
  clientId: string
  description: string
  amount: string
  dueDate: string
  status: 'pending' | 'overdue' | 'paid' | 'cancelled'
  notificationPreference: 'manual_only' | 'whatsapp_reminder' | 'whatsapp_pix'
  paidAt: string | null
  notes: string | null
  createdAt: string
  updatedAt: string
  clientName: string | null
  userPhone: string | null
}

export interface Cobranca {
  id: string
  userId: string
  receivableId: string
  type: 'reminder' | 'pix_link'
  status: 'queued' | 'pending' | 'sent' | 'failed' | 'skipped'
  channel: 'whatsapp_template' | 'whatsapp_text' | 'none'
  sentAt: string | null
  paidAt: string | null
  recipient: string | null
  pixPayload: string | null
  notes: string | null
  error: string | null
  createdAt: string
  updatedAt: string
  receivableDescription: string | null
  receivableAmount: string | null
  clientName: string | null
  userPhone: string | null
  notificationId: string
}

export interface Contract {
  id: string
  userId: string
  clientId: string | null
  title: string
  description: string | null
  amount: string
  startDate: string
  endDate: string | null
  status: ContractStatus
  notes: string | null
  createdAt: string
  updatedAt: string
  userPhone: string | null
  userName: string | null
  clientName: string | null
}

export interface UserDashboard {
  user: User
  metrics: {
    sessions: number
    messages: number
    clients: number
    receivables: number
    contracts: number
    cobrancas: number
    receivablesAmountTotal: string
    receivablesAmountOpen: string
  }
  sessions: Session[]
  recentMessages: Message[]
  clients: Client[]
  receivables: Receivable[]
  contracts: Contract[]
  cobrancas: Cobranca[]
}

interface ApiEnvelope<T> {
  success: boolean
  data: T
  error?: string
}

const API_BASE = import.meta.env.VITE_API_BASE ?? 'http://localhost:3015'

function buildQuery(params: Record<string, string | number | boolean | undefined>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '' && value !== false) query.set(key, String(value))
  }
  const search = query.toString()
  return search ? `?${search}` : ''
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  })

  const raw = await response.text()
  let payload: ApiEnvelope<T> | null = null
  if (raw) {
    try {
      payload = JSON.parse(raw) as ApiEnvelope<T>
    } catch {
      payload = null
    }
  }

  if (!response.ok || !payload || !payload.success) {
    const fallbackError = raw ? raw.slice(0, 220) : `Request failed (${response.status})`
    throw new Error(payload?.error ?? fallbackError)
  }

  return payload.data
}

export async function getOverview(params: { excludeMock?: boolean } = {}): Promise<Overview> {
  return request(`/api/admin/overview${buildQuery({ excludeMock: params.excludeMock })}`)
}

export async function listUsers(params: { search?: string; excludeMock?: boolean } = {}): Promise<User[]> {
  return request(
    `/api/admin/users${buildQuery({
      search: params.search,
      excludeMock: params.excludeMock,
    })}`
  )
}

export async function getUserDashboard(
  id: string,
  params: { excludeMock?: boolean; sessionsLimit?: number; messagesLimit?: number } = {}
): Promise<UserDashboard> {
  try {
    return await request(
      `/api/admin/users/${id}/dashboard${buildQuery({
        excludeMock: params.excludeMock,
        sessionsLimit: params.sessionsLimit,
        messagesLimit: params.messagesLimit,
      })}`
    )
  } catch (primaryError) {
    try {
      const sessionsLimit = params.sessionsLimit ?? 40
      const messagesLimit = params.messagesLimit ?? 120

      const users = await listUsers({ excludeMock: params.excludeMock })
      const user = users.find((item) => item.id === id)
      if (!user) throw primaryError

      const [sessions, clients, receivables, contracts, cobrancas] = await Promise.all([
        listSessions({ userId: id, excludeMock: params.excludeMock }),
        listClients({ userId: id, excludeMock: params.excludeMock }),
        listReceivables({ userId: id, excludeMock: params.excludeMock }),
        listContracts({ userId: id, excludeMock: params.excludeMock }),
        listCobrancas({ userId: id, excludeMock: params.excludeMock }),
      ])

      const scopedSessions = sessions.slice(0, sessionsLimit)
      const messageGroups = await Promise.all(
        scopedSessions.map((session) => listMessages({ sessionId: session.id, excludeMock: params.excludeMock }))
      )
      const recentMessages = messageGroups
        .flat()
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .slice(0, messagesLimit)

      const receivablesAmountTotal = receivables
        .reduce((sum, row) => sum + Number(row.amount), 0)
        .toFixed(2)
      const receivablesAmountOpen = receivables
        .filter((row) => row.status === 'pending' || row.status === 'overdue')
        .reduce((sum, row) => sum + Number(row.amount), 0)
        .toFixed(2)

      return {
        user,
        metrics: {
          sessions: scopedSessions.length,
          messages: recentMessages.length,
          clients: clients.length,
          receivables: receivables.length,
          contracts: contracts.length,
          cobrancas: cobrancas.length,
          receivablesAmountTotal,
          receivablesAmountOpen,
        },
        sessions: scopedSessions,
        recentMessages,
        clients,
        receivables,
        contracts,
        cobrancas,
      }
    } catch {
      throw primaryError
    }
  }
}

export async function updateUser(id: string, body: Record<string, unknown>): Promise<User> {
  return request(`/api/admin/users/${id}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}

export async function deleteUser(id: string): Promise<void> {
  await request(`/api/admin/users/${id}`, { method: 'DELETE' })
}

export async function listSessions(params: {
  userId?: string
  search?: string
  status?: 'active' | 'closed'
  excludeMock?: boolean
} = {}): Promise<Session[]> {
  return request(
    `/api/admin/sessions${buildQuery({
      userId: params.userId,
      search: params.search,
      status: params.status,
      excludeMock: params.excludeMock,
    })}`
  )
}

export async function updateSession(id: string, body: Record<string, unknown>): Promise<Session> {
  return request(`/api/admin/sessions/${id}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}

export async function deleteSession(id: string): Promise<void> {
  await request(`/api/admin/sessions/${id}`, { method: 'DELETE' })
}

export async function listMessages(params: {
  sessionId?: string
  search?: string
  role?: 'user' | 'assistant'
  excludeMock?: boolean
} = {}): Promise<Message[]> {
  return request(
    `/api/admin/messages${buildQuery({
      sessionId: params.sessionId,
      search: params.search,
      role: params.role,
      excludeMock: params.excludeMock,
    })}`
  )
}

export async function updateMessage(id: string, body: Record<string, unknown>): Promise<Message> {
  return request(`/api/admin/messages/${id}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}

export async function deleteMessage(id: string): Promise<void> {
  await request(`/api/admin/messages/${id}`, { method: 'DELETE' })
}

export async function createClient(body: Record<string, unknown>): Promise<Client> {
  return request('/api/admin/clients', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export async function listClients(params: {
  userId?: string
  search?: string
  excludeMock?: boolean
} = {}): Promise<Client[]> {
  return request(
    `/api/admin/clients${buildQuery({
      userId: params.userId,
      search: params.search,
      excludeMock: params.excludeMock,
    })}`
  )
}

export async function updateClient(id: string, body: Record<string, unknown>): Promise<Client> {
  return request(`/api/admin/clients/${id}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}

export async function deleteClient(id: string): Promise<void> {
  await request(`/api/admin/clients/${id}`, { method: 'DELETE' })
}

export async function createReceivable(body: Record<string, unknown>): Promise<Receivable> {
  return request('/api/admin/receivables', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export async function listReceivables(params: {
  userId?: string
  search?: string
  status?: 'pending' | 'overdue' | 'paid' | 'cancelled'
  excludeMock?: boolean
} = {}): Promise<Receivable[]> {
  return request(
    `/api/admin/receivables${buildQuery({
      userId: params.userId,
      search: params.search,
      status: params.status,
      excludeMock: params.excludeMock,
    })}`
  )
}

export async function updateReceivable(id: string, body: Record<string, unknown>): Promise<Receivable> {
  return request(`/api/admin/receivables/${id}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}

export async function deleteReceivable(id: string): Promise<void> {
  await request(`/api/admin/receivables/${id}`, { method: 'DELETE' })
}

export async function listCobrancas(params: {
  userId?: string
  search?: string
  status?: 'queued' | 'pending' | 'sent' | 'failed' | 'skipped'
  excludeMock?: boolean
} = {}): Promise<Cobranca[]> {
  return request(
    `/api/admin/cobrancas${buildQuery({
      userId: params.userId,
      search: params.search,
      status: params.status,
      excludeMock: params.excludeMock,
    })}`
  )
}

export async function updateCobranca(id: string, body: Record<string, unknown>): Promise<Cobranca> {
  return request(`/api/admin/cobrancas/${id}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}

export async function deleteCobranca(id: string): Promise<void> {
  await request(`/api/admin/cobrancas/${id}`, { method: 'DELETE' })
}

export async function createContract(body: Record<string, unknown>): Promise<Contract> {
  return request('/api/admin/contracts', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export async function listContracts(params: {
  userId?: string
  search?: string
  status?: ContractStatus
  excludeMock?: boolean
} = {}): Promise<Contract[]> {
  return request(
    `/api/admin/contracts${buildQuery({
      userId: params.userId,
      search: params.search,
      status: params.status,
      excludeMock: params.excludeMock,
    })}`
  )
}

export async function updateContract(id: string, body: Record<string, unknown>): Promise<Contract> {
  return request(`/api/admin/contracts/${id}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}

export async function deleteContract(id: string): Promise<void> {
  await request(`/api/admin/contracts/${id}`, { method: 'DELETE' })
}
