<script lang="ts">
  import { onMount } from 'svelte'
  import {
    createClient,
    createContract,
    createReceivable,
    deleteClient,
    deleteContract,
    deleteMessage,
    deleteReceivable,
    deleteSession,
    deleteUser,
    getUserDashboard,
    listMessages,
    listSessions,
    listUsers,
    updateClient,
    updateContract,
    updateMessage,
    updateReceivable,
    updateSession,
    updateUser,
    type Contract,
    type ContractStatus,
    type Message,
    type Session,
    type User,
    type UserDashboard,
  } from './lib/api'

  type MainView = 'users' | 'conversations'
  type UserSection = 'clients' | 'receivables' | 'contracts' | 'sessions' | 'messages'
  type ModalEntity = 'user' | 'client' | 'receivable' | 'contract' | 'session' | 'message'
  type ModalMode = 'create' | 'edit'
  type Route =
    | { kind: 'users' }
    | { kind: 'user'; userId: string }
    | { kind: 'userSession'; userId: string; sessionId: string }
    | { kind: 'conversations' }
    | { kind: 'conversation'; sessionId: string }

  let view: MainView = 'users'
  let hideMock = false
  let busy = false
  let errorMessage = ''
  let successMessage = ''
  let successTimer: ReturnType<typeof setTimeout> | undefined

  let users: User[] = []
  let usersSearch = ''

  let selectedUserId = ''
  let userDashboard: UserDashboard | null = null
  let userSection: UserSection = 'clients'

  let conversationSearch = ''
  let conversationUserFilter = ''
  let sessions: Session[] = []
  let selectedSessionId = ''
  let sessionMessages: Message[] = []

  let modalOpen = false
  let modalMode: ModalMode = 'edit'
  let modalEntity: ModalEntity = 'user'
  let modalId = ''
  let modalData: any = {}
  let currentRoute: Route = { kind: 'users' }

  const onboardingStates = ['needs_name', 'needs_pix_key', 'needs_profession', 'completed']
  const flowStates = ['onboarding', 'financial_assistant']
  const receivableStatuses = ['pending', 'overdue', 'paid', 'cancelled']
  const contractStatuses: ContractStatus[] = ['draft', 'active', 'paused', 'completed', 'cancelled']

  $: selectedUser = users.find((user) => user.id === selectedUserId) ?? null
  $: selectedSession = sessions.find((session) => session.id === selectedSessionId) ?? null
  $: selectedUserSession = userDashboard?.sessions.find((session) => session.id === selectedSessionId) ?? null
  $: isUserSessionRoute = currentRoute.kind === 'userSession'

  function parseRouteFromHash(): Route {
    const raw = window.location.hash.replace(/^#/, '') || '/users'
    const clean = raw.startsWith('/') ? raw : `/${raw}`
    const parts = clean.split('/').filter(Boolean)

    if (parts[0] === 'users') {
      if (parts.length === 1) return { kind: 'users' }
      if (parts.length >= 4 && parts[2] === 'sessions') {
        return { kind: 'userSession', userId: parts[1], sessionId: parts[3] }
      }
      return { kind: 'user', userId: parts[1] }
    }

    if (parts[0] === 'conversations') {
      if (parts[1]) return { kind: 'conversation', sessionId: parts[1] }
      return { kind: 'conversations' }
    }

    return { kind: 'users' }
  }

  function routeToHash(route: Route): string {
    if (route.kind === 'users') return '#/users'
    if (route.kind === 'user') return `#/users/${route.userId}`
    if (route.kind === 'userSession') return `#/users/${route.userId}/sessions/${route.sessionId}`
    if (route.kind === 'conversations') return '#/conversations'
    return `#/conversations/${route.sessionId}`
  }

  function navigateToRoute(route: Route, replace = false) {
    const hash = routeToHash(route)
    if (replace) {
      window.history.replaceState(null, '', hash)
      return
    }
    if (window.location.hash === hash) {
      return
    }
    window.location.hash = hash
  }

  async function applyRoute(route: Route) {
    busy = true
    errorMessage = ''
    currentRoute = route

    try {
      await refreshUsers()

      if (route.kind === 'users') {
        view = 'users'
        selectedUserId = ''
        userDashboard = null
        selectedSessionId = ''
        sessionMessages = []
      }

      if (route.kind === 'user') {
        view = 'users'
        selectedUserId = route.userId
        selectedSessionId = ''
        userSection = 'clients'
        await refreshUserDashboard()
        sessionMessages = []
      }

      if (route.kind === 'userSession') {
        view = 'users'
        selectedUserId = route.userId
        selectedSessionId = route.sessionId
        userSection = 'sessions'
        await refreshUserDashboard()
        await refreshSessionMessages()
      }

      if (route.kind === 'conversations') {
        view = 'conversations'
        selectedSessionId = ''
        await refreshSessions()
        sessionMessages = []
      }

      if (route.kind === 'conversation') {
        view = 'conversations'
        conversationUserFilter = ''
        selectedSessionId = route.sessionId
        await refreshSessions()
        await refreshSessionMessages()
      }
    } catch (error) {
      errorMessage = parseError(error)
    } finally {
      busy = false
    }
  }

  onMount(() => {
    const handleHashChange = () => {
      void applyRoute(parseRouteFromHash())
    }

    window.addEventListener('hashchange', handleHashChange)

    const initialRoute = parseRouteFromHash()
    if (!window.location.hash) {
      navigateToRoute(initialRoute, true)
    }
    void applyRoute(initialRoute)

    return () => {
      window.removeEventListener('hashchange', handleHashChange)
    }
  })

  function parseError(error: unknown): string {
    if (error instanceof Error) return error.message
    return 'Unexpected error'
  }

  function notifySuccess(message: string) {
    successMessage = message
    if (successTimer) clearTimeout(successTimer)
    successTimer = setTimeout(() => {
      successMessage = ''
    }, 2200)
  }

  function formatDate(value: string | null): string {
    if (!value) return '-'
    return new Date(value).toLocaleDateString('pt-BR')
  }

  function formatDateTime(value: string | null): string {
    if (!value) return '-'
    return new Date(value).toLocaleString('pt-BR')
  }

  function formatMoney(value: string | null): string {
    return new Intl.NumberFormat('pt-BR', {
      style: 'currency',
      currency: 'BRL',
    }).format(Number(value ?? 0))
  }

  function toDateTimeInput(value: string | null): string {
    if (!value) return ''
    const date = new Date(value)
    const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    return local.toISOString().slice(0, 16)
  }

  function toIsoOrNull(value: unknown): string | null | undefined {
    if (value === undefined) return undefined
    if (typeof value !== 'string') return null
    if (!value.trim()) return null
    return new Date(value).toISOString()
  }

  function toNullableString(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return trimmed ? trimmed : null
  }

  async function refreshUsers() {
    users = await listUsers({
      search: usersSearch || undefined,
      excludeMock: hideMock,
    })

    if (selectedUserId && !users.some((user) => user.id === selectedUserId)) {
      selectedUserId = ''
      userDashboard = null
    }

    if (conversationUserFilter && !users.some((user) => user.id === conversationUserFilter)) {
      conversationUserFilter = ''
    }
  }

  async function refreshUserDashboard() {
    if (!selectedUserId) {
      userDashboard = null
      return
    }

    userDashboard = await getUserDashboard(selectedUserId, {
      excludeMock: hideMock,
      sessionsLimit: 40,
      messagesLimit: 120,
    })
  }

  async function refreshSessions() {
    sessions = await listSessions({
      search: conversationSearch || undefined,
      userId: conversationUserFilter || undefined,
      excludeMock: hideMock,
    })

    if (selectedSessionId && !sessions.some((session) => session.id === selectedSessionId)) {
      selectedSessionId = ''
      sessionMessages = []
    }
  }

  async function refreshSessionMessages() {
    if (!selectedSessionId) {
      sessionMessages = []
      return
    }

    sessionMessages = await listMessages({
      sessionId: selectedSessionId,
      excludeMock: hideMock,
    })
  }

  async function refreshAll() {
    await applyRoute(currentRoute)
  }

  function changeView(next: MainView) {
    if (next === 'users') {
      navigateToRoute({ kind: 'users' })
      return
    }
    navigateToRoute({ kind: 'conversations' })
  }

  function openUserPage(userId: string) {
    navigateToRoute({ kind: 'user', userId })
  }

  function openSessionPage(sessionId: string) {
    navigateToRoute({ kind: 'conversation', sessionId })
  }

  function openConversationFromUser(session: Session) {
    navigateToRoute({
      kind: 'userSession',
      userId: session.userId,
      sessionId: session.id,
    })
  }

  function closeModal() {
    modalOpen = false
    modalId = ''
    modalData = {}
  }

  function openCreateModal(entity: 'client' | 'receivable' | 'contract') {
    if (!selectedUserId) return

    modalMode = 'create'
    modalEntity = entity
    modalId = ''

    if (entity === 'client') {
      modalData = {
        name: '',
        phone: '',
        email: '',
        cpfCnpj: '',
        notes: '',
        cobrancaOptOut: false,
      }
    }

    if (entity === 'receivable') {
      modalData = {
        clientId: userDashboard?.clients[0]?.id ?? '',
        description: '',
        amount: '',
        dueDate: '',
        status: 'pending',
        notes: '',
        paidAt: '',
      }
    }

    if (entity === 'contract') {
      modalData = {
        clientId: '',
        title: '',
        description: '',
        amount: '',
        startDate: '',
        endDate: '',
        status: 'draft',
        notes: '',
      }
    }

    modalOpen = true
  }

  function openEditModal(entity: ModalEntity, row: any) {
    modalMode = 'edit'
    modalEntity = entity
    modalId = row.id

    if (entity === 'user') {
      modalData = {
        phone: row.phone,
        name: row.name ?? '',
        pixKey: row.pixKey ?? '',
        profession: row.profession ?? '',
        onboardingState: row.onboardingState,
        flowState: row.flowState,
      }
    }

    if (entity === 'client') {
      modalData = {
        name: row.name,
        phone: row.phone ?? '',
        email: row.email ?? '',
        cpfCnpj: row.cpfCnpj ?? '',
        notes: row.notes ?? '',
        cobrancaOptOut: row.cobrancaOptOut,
      }
    }

    if (entity === 'receivable') {
      modalData = {
        clientId: row.clientId,
        description: row.description,
        amount: Number(row.amount),
        dueDate: row.dueDate,
        status: row.status,
        notes: row.notes ?? '',
        paidAt: toDateTimeInput(row.paidAt),
      }
    }

    if (entity === 'contract') {
      modalData = {
        clientId: row.clientId ?? '',
        title: row.title,
        description: row.description ?? '',
        amount: Number(row.amount),
        startDate: row.startDate,
        endDate: row.endDate ?? '',
        status: row.status,
        notes: row.notes ?? '',
      }
    }

    if (entity === 'session') {
      modalData = {
        status: row.status,
        endedAt: toDateTimeInput(row.endedAt),
        lastMessageAt: toDateTimeInput(row.lastMessageAt),
      }
    }

    if (entity === 'message') {
      modalData = {
        role: row.role,
        flowState: row.flowState,
        content: row.content,
      }
    }

    modalOpen = true
  }

  async function saveModal() {
    busy = true
    errorMessage = ''

    try {
      if (modalMode === 'create') {
        if (modalEntity === 'client') {
          await createClient({
            userId: selectedUserId,
            name: String(modalData.name ?? ''),
            phone: toNullableString(modalData.phone),
            email: toNullableString(modalData.email),
            cpfCnpj: toNullableString(modalData.cpfCnpj),
            notes: toNullableString(modalData.notes),
            cobrancaOptOut: Boolean(modalData.cobrancaOptOut),
          })
        }

        if (modalEntity === 'receivable') {
          await createReceivable({
            userId: selectedUserId,
            clientId: String(modalData.clientId ?? ''),
            description: String(modalData.description ?? ''),
            amount: Number(modalData.amount ?? 0),
            dueDate: String(modalData.dueDate ?? ''),
            status: modalData.status,
            notes: toNullableString(modalData.notes),
            paidAt: toIsoOrNull(modalData.paidAt),
          })
        }

        if (modalEntity === 'contract') {
          await createContract({
            userId: selectedUserId,
            clientId: toNullableString(modalData.clientId),
            title: String(modalData.title ?? ''),
            description: toNullableString(modalData.description),
            amount: Number(modalData.amount ?? 0),
            startDate: String(modalData.startDate ?? ''),
            endDate: toNullableString(modalData.endDate),
            status: modalData.status,
            notes: toNullableString(modalData.notes),
          })
        }
      }

      if (modalMode === 'edit') {
        if (modalEntity === 'user') {
          await updateUser(modalId, {
            phone: String(modalData.phone ?? ''),
            name: toNullableString(modalData.name),
            pixKey: toNullableString(modalData.pixKey),
            profession: toNullableString(modalData.profession),
            onboardingState: modalData.onboardingState,
            flowState: modalData.flowState,
          })
        }

        if (modalEntity === 'client') {
          await updateClient(modalId, {
            name: String(modalData.name ?? ''),
            phone: toNullableString(modalData.phone),
            email: toNullableString(modalData.email),
            cpfCnpj: toNullableString(modalData.cpfCnpj),
            notes: toNullableString(modalData.notes),
            cobrancaOptOut: Boolean(modalData.cobrancaOptOut),
          })
        }

        if (modalEntity === 'receivable') {
          await updateReceivable(modalId, {
            clientId: String(modalData.clientId ?? ''),
            description: String(modalData.description ?? ''),
            amount: Number(modalData.amount ?? 0),
            dueDate: String(modalData.dueDate ?? ''),
            status: modalData.status,
            notes: toNullableString(modalData.notes),
            paidAt: toIsoOrNull(modalData.paidAt),
          })
        }

        if (modalEntity === 'contract') {
          await updateContract(modalId, {
            clientId: toNullableString(modalData.clientId),
            title: String(modalData.title ?? ''),
            description: toNullableString(modalData.description),
            amount: Number(modalData.amount ?? 0),
            startDate: String(modalData.startDate ?? ''),
            endDate: toNullableString(modalData.endDate),
            status: modalData.status,
            notes: toNullableString(modalData.notes),
          })
        }

        if (modalEntity === 'session') {
          await updateSession(modalId, {
            status: modalData.status,
            endedAt: toIsoOrNull(modalData.endedAt),
            lastMessageAt: toIsoOrNull(modalData.lastMessageAt),
          })
        }

        if (modalEntity === 'message') {
          await updateMessage(modalId, {
            role: modalData.role,
            flowState: modalData.flowState,
            content: String(modalData.content ?? ''),
          })
        }
      }

      closeModal()
      await refreshAll()
      notifySuccess('Saved')
    } catch (error) {
      errorMessage = parseError(error)
    } finally {
      busy = false
    }
  }

  async function runDelete(label: string, action: () => Promise<void>) {
    if (!confirm(`Delete ${label}?`)) return

    busy = true
    errorMessage = ''

    try {
      await action()
      await refreshAll()
      notifySuccess(`${label} deleted`)
    } catch (error) {
      errorMessage = parseError(error)
    } finally {
      busy = false
    }
  }
</script>

<div class="app">
  <aside class="sidebar">
    <div>
      <p class="kicker">LEV</p>
      <h1>Backoffice</h1>
    </div>

    <nav>
      <button class:active={view === 'users'} on:click={() => changeView('users')}>Users</button>
      <button class:active={view === 'conversations'} on:click={() => changeView('conversations')}>Conversations</button>
    </nav>

    <label class="toggle">
      <input type="checkbox" bind:checked={hideMock} on:change={() => void refreshAll()} />
      Hide mock
    </label>

    <button class="refresh" on:click={refreshAll} disabled={busy}>{busy ? 'Refreshing...' : 'Refresh'}</button>
  </aside>

  <main>
    {#if errorMessage}
      <p class="banner error">{errorMessage}</p>
    {/if}
    {#if successMessage}
      <p class="banner success">{successMessage}</p>
    {/if}

    {#if view === 'users'}
      {#if !selectedUserId || !userDashboard}
        <section class="panel">
          <header class="panel-head">
            <h2>Users</h2>
            <div class="toolbar">
              <input bind:value={usersSearch} placeholder="Search users" />
              <button on:click={refreshAll} disabled={busy}>Apply</button>
            </div>
          </header>

          <div class="table-wrap">
            <table>
              <thead><tr><th>Phone</th><th>Name</th><th>Flow</th><th>Onboarding</th><th>Actions</th></tr></thead>
              <tbody>
                {#each users as user}
                  <tr>
                    <td>{user.phone}</td>
                    <td>{user.name || '-'}</td>
                    <td>{user.flowState}</td>
                    <td>{user.onboardingState}</td>
                    <td>
                      <div class="actions">
                        <button on:click={() => openUserPage(user.id)}>Open</button>
                        <button on:click={() => openEditModal('user', user)}>Edit</button>
                        <button class="danger" on:click={() => runDelete('user', () => deleteUser(user.id))}>Delete</button>
                      </div>
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        </section>
      {:else}
        <section class="panel">
          <header class="panel-head page-head">
            <div>
              <button class="ghost" on:click={() => navigateToRoute({ kind: 'users' })}>← Back to users</button>
              <h2>{userDashboard.user.name || 'Unnamed user'}</h2>
              <p>{userDashboard.user.phone}</p>
            </div>
            <div class="actions">
              <button on:click={() => userDashboard && openEditModal('user', userDashboard.user)}>Edit user</button>
            </div>
          </header>

          {#if isUserSessionRoute && selectedUserSession}
            <section class="subpanel">
              <header class="subhead page-head">
                <div>
                  <button class="ghost" on:click={() => navigateToRoute({ kind: 'user', userId: selectedUserId })}>← Back to user</button>
                  <h3>Session {selectedUserSession.id.slice(0, 8)}...</h3>
                  <p>{selectedUserSession.status} • {formatDateTime(selectedUserSession.lastMessageAt)}</p>
                </div>
                <div class="actions">
                  <button on:click={() => openEditModal('session', selectedUserSession)}>Edit session</button>
                  <button class="danger" on:click={() => runDelete('session', () => deleteSession(selectedUserSession.id))}>Delete session</button>
                </div>
              </header>
              <section class="messages large">
                {#each sessionMessages as message}
                  <div class="bubble" class:user={message.role === 'user'}>
                    <div class="bubble-head">
                      <strong>{message.role}</strong>
                      <span>{formatDateTime(message.createdAt)}</span>
                    </div>
                    <p>{message.content}</p>
                    <div class="actions">
                      <button on:click={() => openEditModal('message', message)}>Edit</button>
                      <button class="danger" on:click={() => runDelete('message', () => deleteMessage(message.id))}>Delete</button>
                    </div>
                  </div>
                {/each}
              </section>
            </section>
          {:else}
            <section class="metrics">
              <article><h3>Clients</h3><p>{userDashboard.metrics.clients}</p></article>
              <article><h3>Receivables</h3><p>{userDashboard.metrics.receivables}</p></article>
              <article><h3>Contracts</h3><p>{userDashboard.metrics.contracts}</p></article>
              <article><h3>Sessions</h3><p>{userDashboard.metrics.sessions}</p></article>
              <article><h3>Messages</h3><p>{userDashboard.metrics.messages}</p></article>
              <article><h3>Open Amount</h3><p>{formatMoney(userDashboard.metrics.receivablesAmountOpen)}</p></article>
            </section>

            <section class="section-tabs">
              <button class:active={userSection === 'clients'} on:click={() => (userSection = 'clients')}>Clients</button>
              <button class:active={userSection === 'receivables'} on:click={() => (userSection = 'receivables')}>Receivables</button>
              <button class:active={userSection === 'contracts'} on:click={() => (userSection = 'contracts')}>Contracts</button>
              <button class:active={userSection === 'sessions'} on:click={() => (userSection = 'sessions')}>Sessions</button>
              <button class:active={userSection === 'messages'} on:click={() => (userSection = 'messages')}>Messages</button>
            </section>
          {/if}

          {#if !isUserSessionRoute && userSection === 'clients'}
            <section class="subpanel">
              <header class="subhead">
                <h3>Clients</h3>
                <button on:click={() => openCreateModal('client')}>New client</button>
              </header>
              <div class="table-wrap">
                <table>
                  <thead><tr><th>Name</th><th>Phone</th><th>Email</th><th>Actions</th></tr></thead>
                  <tbody>
                    {#each userDashboard.clients as client}
                      <tr>
                        <td>{client.name}</td>
                        <td>{client.phone || '-'}</td>
                        <td>{client.email || '-'}</td>
                        <td>
                          <div class="actions">
                            <button on:click={() => openEditModal('client', client)}>Edit</button>
                            <button class="danger" on:click={() => runDelete('client', () => deleteClient(client.id))}>Delete</button>
                          </div>
                        </td>
                      </tr>
                    {/each}
                  </tbody>
                </table>
              </div>
            </section>
          {/if}

          {#if !isUserSessionRoute && userSection === 'receivables'}
            <section class="subpanel">
              <header class="subhead">
                <h3>Receivables</h3>
                <button on:click={() => openCreateModal('receivable')}>New receivable</button>
              </header>
              <div class="table-wrap">
                <table>
                  <thead><tr><th>Description</th><th>Client</th><th>Due</th><th>Amount</th><th>Status</th><th>Actions</th></tr></thead>
                  <tbody>
                    {#each userDashboard.receivables as row}
                      <tr>
                        <td>{row.description}</td>
                        <td>{row.clientName || '-'}</td>
                        <td>{formatDate(row.dueDate)}</td>
                        <td>{formatMoney(row.amount)}</td>
                        <td>{row.status}</td>
                        <td>
                          <div class="actions">
                            <button on:click={() => openEditModal('receivable', row)}>Edit</button>
                            <button class="danger" on:click={() => runDelete('receivable', () => deleteReceivable(row.id))}>Delete</button>
                          </div>
                        </td>
                      </tr>
                    {/each}
                  </tbody>
                </table>
              </div>
            </section>
          {/if}

          {#if !isUserSessionRoute && userSection === 'contracts'}
            <section class="subpanel">
              <header class="subhead">
                <h3>Contracts</h3>
                <button on:click={() => openCreateModal('contract')}>New contract</button>
              </header>
              <div class="table-wrap">
                <table>
                  <thead><tr><th>Title</th><th>Client</th><th>Period</th><th>Amount</th><th>Status</th><th>Actions</th></tr></thead>
                  <tbody>
                    {#each userDashboard.contracts as row}
                      <tr>
                        <td>{row.title}</td>
                        <td>{row.clientName || '-'}</td>
                        <td>{formatDate(row.startDate)} - {formatDate(row.endDate)}</td>
                        <td>{formatMoney(row.amount)}</td>
                        <td>{row.status}</td>
                        <td>
                          <div class="actions">
                            <button on:click={() => openEditModal('contract', row)}>Edit</button>
                            <button class="danger" on:click={() => runDelete('contract', () => deleteContract(row.id))}>Delete</button>
                          </div>
                        </td>
                      </tr>
                    {/each}
                  </tbody>
                </table>
              </div>
            </section>
          {/if}

          {#if !isUserSessionRoute && userSection === 'sessions'}
            <section class="subpanel">
              <header class="subhead"><h3>Sessions</h3></header>
              <div class="table-wrap">
                <table>
                  <thead><tr><th>ID</th><th>Status</th><th>Last Message</th><th>Actions</th></tr></thead>
                  <tbody>
                    {#each userDashboard.sessions as row}
                      <tr>
                        <td>{row.id.slice(0, 8)}...</td>
                        <td>{row.status}</td>
                        <td>{formatDateTime(row.lastMessageAt)}</td>
                        <td>
                          <div class="actions">
                            <button on:click={() => openConversationFromUser(row)}>Open</button>
                            <button on:click={() => openEditModal('session', row)}>Edit</button>
                            <button class="danger" on:click={() => runDelete('session', () => deleteSession(row.id))}>Delete</button>
                          </div>
                        </td>
                      </tr>
                    {/each}
                  </tbody>
                </table>
              </div>
            </section>
          {/if}

          {#if !isUserSessionRoute && userSection === 'messages'}
            <section class="subpanel">
              <header class="subhead"><h3>Recent Messages</h3></header>
              <div class="messages">
                {#each userDashboard.recentMessages as row}
                  <div class="bubble" class:user={row.role === 'user'}>
                    <div class="bubble-head">
                      <strong>{row.role}</strong>
                      <span>{formatDateTime(row.createdAt)}</span>
                    </div>
                    <p>{row.content}</p>
                    <div class="actions">
                      <button on:click={() => openEditModal('message', row)}>Edit</button>
                      <button class="danger" on:click={() => runDelete('message', () => deleteMessage(row.id))}>Delete</button>
                    </div>
                  </div>
                {/each}
              </div>
            </section>
          {/if}
        </section>
      {/if}
    {/if}

    {#if view === 'conversations'}
      {#if !selectedSessionId || !selectedSession}
        <section class="panel">
          <header class="panel-head">
            <h2>Conversations</h2>
            <div class="toolbar">
              <select bind:value={conversationUserFilter}>
                <option value="">All users</option>
                {#each users as user}
                  <option value={user.id}>{user.phone} {user.name ? `(${user.name})` : ''}</option>
                {/each}
              </select>
              <input bind:value={conversationSearch} placeholder="Search user/session" />
              <button on:click={refreshAll} disabled={busy}>Apply</button>
            </div>
          </header>

          <div class="table-wrap">
            <table>
              <thead><tr><th>Session</th><th>User</th><th>Status</th><th>Last Message</th><th>Actions</th></tr></thead>
              <tbody>
                {#each sessions as session}
                  <tr>
                    <td>{session.id.slice(0, 8)}...</td>
                    <td>{session.userPhone || '-'}</td>
                    <td>{session.status}</td>
                    <td>{formatDateTime(session.lastMessageAt)}</td>
                    <td>
                      <div class="actions">
                        <button on:click={() => openSessionPage(session.id)}>Open</button>
                        <button on:click={() => openEditModal('session', session)}>Edit</button>
                        <button class="danger" on:click={() => runDelete('session', () => deleteSession(session.id))}>Delete</button>
                      </div>
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        </section>
      {:else}
        <section class="panel">
          <header class="panel-head page-head">
            <div>
              <button class="ghost" on:click={() => navigateToRoute({ kind: 'conversations' })}>← Back to conversations</button>
              <h2>Session {selectedSession.id.slice(0, 8)}...</h2>
              <p>{selectedSession.userPhone || '-'} • {selectedSession.status}</p>
            </div>
            <div class="actions">
              <button on:click={() => openEditModal('session', selectedSession)}>Edit session</button>
              <button class="danger" on:click={() => runDelete('session', () => deleteSession(selectedSession.id))}>Delete session</button>
            </div>
          </header>

          <section class="messages large">
            {#each sessionMessages as message}
              <div class="bubble" class:user={message.role === 'user'}>
                <div class="bubble-head">
                  <strong>{message.role}</strong>
                  <span>{formatDateTime(message.createdAt)}</span>
                </div>
                <p>{message.content}</p>
                <div class="actions">
                  <button on:click={() => openEditModal('message', message)}>Edit</button>
                  <button class="danger" on:click={() => runDelete('message', () => deleteMessage(message.id))}>Delete</button>
                </div>
              </div>
            {/each}
          </section>
        </section>
      {/if}
    {/if}
  </main>
</div>

{#if modalOpen}
  <div class="modal-backdrop">
    <button class="modal-overlay-close" on:click={closeModal} aria-label="Close"></button>
    <section class="modal" role="dialog" aria-modal="true">
      <header>
        <h3>{modalMode === 'create' ? 'Create' : 'Edit'} {modalEntity}</h3>
      </header>

      {#if modalEntity === 'user'}
        <label>Phone <input bind:value={modalData.phone} /></label>
        <label>Name <input bind:value={modalData.name} /></label>
        <label>PIX key <input bind:value={modalData.pixKey} /></label>
        <label>Profession <input bind:value={modalData.profession} /></label>
        <label>
          Onboarding state
          <select bind:value={modalData.onboardingState}>
            {#each onboardingStates as value}
              <option value={value}>{value}</option>
            {/each}
          </select>
        </label>
        <label>
          Flow state
          <select bind:value={modalData.flowState}>
            {#each flowStates as value}
              <option value={value}>{value}</option>
            {/each}
          </select>
        </label>
      {/if}

      {#if modalEntity === 'client'}
        <label>Name <input bind:value={modalData.name} /></label>
        <label>Phone <input bind:value={modalData.phone} /></label>
        <label>Email <input bind:value={modalData.email} /></label>
        <label>CPF/CNPJ <input bind:value={modalData.cpfCnpj} /></label>
        <label>Notes <textarea rows="3" bind:value={modalData.notes}></textarea></label>
        <label class="toggle"><input type="checkbox" bind:checked={modalData.cobrancaOptOut} /> Cobranca opt-out</label>
      {/if}

      {#if modalEntity === 'receivable'}
        <label>
          Client
          <select bind:value={modalData.clientId}>
            <option value="">Select client</option>
            {#if userDashboard}
              {#each userDashboard.clients as client}
                <option value={client.id}>{client.name}</option>
              {/each}
            {/if}
          </select>
        </label>
        <label>Description <input bind:value={modalData.description} /></label>
        <label>Amount <input type="number" min="0" step="0.01" bind:value={modalData.amount} /></label>
        <label>Due date <input type="date" bind:value={modalData.dueDate} /></label>
        <label>
          Status
          <select bind:value={modalData.status}>
            {#each receivableStatuses as value}
              <option value={value}>{value}</option>
            {/each}
          </select>
        </label>
        <label>Paid at <input type="datetime-local" bind:value={modalData.paidAt} /></label>
        <label>Notes <textarea rows="3" bind:value={modalData.notes}></textarea></label>
      {/if}

      {#if modalEntity === 'contract'}
        <label>
          Client
          <select bind:value={modalData.clientId}>
            <option value="">No client</option>
            {#if userDashboard}
              {#each userDashboard.clients as client}
                <option value={client.id}>{client.name}</option>
              {/each}
            {/if}
          </select>
        </label>
        <label>Title <input bind:value={modalData.title} /></label>
        <label>Description <textarea rows="3" bind:value={modalData.description}></textarea></label>
        <label>Amount <input type="number" min="0" step="0.01" bind:value={modalData.amount} /></label>
        <label>Start date <input type="date" bind:value={modalData.startDate} /></label>
        <label>End date <input type="date" bind:value={modalData.endDate} /></label>
        <label>
          Status
          <select bind:value={modalData.status}>
            {#each contractStatuses as value}
              <option value={value}>{value}</option>
            {/each}
          </select>
        </label>
        <label>Notes <textarea rows="3" bind:value={modalData.notes}></textarea></label>
      {/if}

      {#if modalEntity === 'session'}
        <label>
          Status
          <select bind:value={modalData.status}>
            <option value="active">active</option>
            <option value="closed">closed</option>
          </select>
        </label>
        <label>Ended at <input type="datetime-local" bind:value={modalData.endedAt} /></label>
        <label>Last message at <input type="datetime-local" bind:value={modalData.lastMessageAt} /></label>
      {/if}

      {#if modalEntity === 'message'}
        <label>
          Role
          <select bind:value={modalData.role}>
            <option value="user">user</option>
            <option value="assistant">assistant</option>
          </select>
        </label>
        <label>
          Flow state
          <select bind:value={modalData.flowState}>
            {#each flowStates as value}
              <option value={value}>{value}</option>
            {/each}
          </select>
        </label>
        <label>Content <textarea rows="5" bind:value={modalData.content}></textarea></label>
      {/if}

      <footer>
        <button class="ghost" on:click={closeModal}>Cancel</button>
        <button on:click={saveModal} disabled={busy}>{busy ? 'Saving...' : 'Save'}</button>
      </footer>
    </section>
  </div>
{/if}

<style>
  .app {
    display: grid;
    grid-template-columns: 230px 1fr;
    min-height: 100vh;
  }

  .sidebar {
    border-right: 1px solid var(--line);
    background: #fffef8;
    padding: 1rem;
    display: grid;
    align-content: start;
    gap: 0.9rem;
  }

  .kicker {
    margin: 0;
    font-size: 0.72rem;
    font-weight: 700;
    color: var(--accent-strong);
    letter-spacing: 0.08em;
  }

  h1 {
    margin: 0.2rem 0 0;
    font-family: 'Fraunces', serif;
    font-size: 1.7rem;
  }

  nav {
    display: grid;
    gap: 0.45rem;
  }

  nav button {
    text-align: left;
    border: 1px solid transparent;
    border-radius: 10px;
    padding: 0.55rem 0.65rem;
    background: transparent;
    cursor: pointer;
    font-weight: 600;
  }

  nav button.active {
    background: #f0fbf7;
    border-color: #bce4d8;
  }

  .toggle {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.85rem;
    color: var(--muted);
  }

  .refresh {
    border: 0;
    border-radius: 10px;
    background: var(--accent);
    color: #fff;
    padding: 0.65rem;
    font-weight: 700;
    cursor: pointer;
  }

  main {
    padding: 1rem;
    display: grid;
    align-content: start;
    gap: 0.8rem;
  }

  .banner {
    margin: 0;
    border: 1px solid;
    border-radius: 10px;
    padding: 0.65rem 0.8rem;
    font-size: 0.88rem;
  }

  .banner.error {
    background: #ffe9e9;
    border-color: #f3c3c3;
    color: #8c1e1e;
  }

  .banner.success {
    background: #e8fdf4;
    border-color: #b8ebd3;
    color: #0e6948;
  }

  .panel,
  .subpanel {
    border: 1px solid var(--line);
    background: var(--panel);
    border-radius: 14px;
    box-shadow: var(--shadow);
    overflow: hidden;
  }

  .panel-head,
  .subhead {
    padding: 0.75rem;
    border-bottom: 1px solid var(--line);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.7rem;
  }

  .panel-head h2,
  .subhead h3 {
    margin: 0;
    font-family: 'Fraunces', serif;
  }

  .panel-head p {
    margin: 0.2rem 0 0;
    color: var(--muted);
    font-size: 0.84rem;
  }

  .toolbar,
  .actions {
    display: flex;
    gap: 0.45rem;
    flex-wrap: wrap;
  }

  input,
  select,
  textarea,
  button {
    font-family: inherit;
  }

  input,
  select,
  textarea,
  .toolbar button,
  .actions button,
  .subhead button,
  footer button,
  .ghost {
    border: 1px solid var(--line);
    border-radius: 8px;
    padding: 0.45rem 0.55rem;
    background: #fff;
  }

  .toolbar button,
  .subhead button,
  footer button:last-child {
    background: var(--accent);
    color: #fff;
    border-color: var(--accent);
    font-weight: 700;
    cursor: pointer;
  }

  .ghost {
    background: #fff;
    color: var(--ink);
    cursor: pointer;
  }

  .actions .danger {
    background: #ffe8e8;
    border-color: #f3bcbc;
    color: #9e1f1f;
  }

  .table-wrap {
    overflow: auto;
  }

  table {
    width: 100%;
    border-collapse: collapse;
    min-width: 760px;
  }

  th,
  td {
    text-align: left;
    padding: 0.55rem 0.65rem;
    border-bottom: 1px solid var(--line);
    font-size: 0.86rem;
  }

  th {
    color: var(--muted);
    background: #fffef8;
    position: sticky;
    top: 0;
    z-index: 1;
  }

  .metrics {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: 0.6rem;
    padding: 0.75rem;
  }

  .metrics article {
    border: 1px solid var(--line);
    border-radius: 10px;
    padding: 0.6rem;
    background: #fff;
  }

  .metrics h3 {
    margin: 0;
    font-size: 0.82rem;
    color: var(--muted);
  }

  .metrics p {
    margin: 0.35rem 0 0;
    font-weight: 700;
  }

  .section-tabs {
    display: flex;
    gap: 0.5rem;
    flex-wrap: wrap;
    padding: 0 0.75rem 0.75rem;
  }

  .section-tabs button {
    border: 1px solid var(--line);
    border-radius: 999px;
    padding: 0.36rem 0.65rem;
    background: #fff;
    cursor: pointer;
  }

  .section-tabs button.active {
    border-color: #bce4d8;
    background: #f0fbf7;
  }

  .messages {
    padding: 0.75rem;
    display: grid;
    gap: 0.55rem;
    max-height: 56vh;
    overflow: auto;
  }

  .messages.large {
    max-height: 70vh;
  }

  .bubble {
    border: 1px solid var(--line);
    border-radius: 10px;
    padding: 0.55rem;
    background: #fff;
  }

  .bubble.user {
    background: #eefaf5;
    border-color: #b8e7d7;
  }

  .bubble-head {
    display: flex;
    justify-content: space-between;
    gap: 0.5rem;
    font-size: 0.76rem;
    color: var(--muted);
  }

  .bubble p {
    margin: 0.4rem 0;
    white-space: pre-wrap;
  }

  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.45);
    display: grid;
    place-items: center;
    padding: 1rem;
  }

  .modal-overlay-close {
    position: absolute;
    inset: 0;
    background: transparent;
    border: 0;
    padding: 0;
    margin: 0;
  }

  .modal {
    position: relative;
    z-index: 1;
    width: min(640px, 100%);
    max-height: 90vh;
    overflow: auto;
    border: 1px solid var(--line);
    border-radius: 14px;
    background: #fff;
    padding: 0.85rem;
    display: grid;
    gap: 0.7rem;
  }

  .modal h3 {
    margin: 0;
    font-family: 'Fraunces', serif;
  }

  label {
    display: grid;
    gap: 0.26rem;
    font-size: 0.85rem;
    color: var(--muted);
  }

  footer {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
  }

  @media (max-width: 1080px) {
    .app {
      grid-template-columns: 1fr;
    }

    .sidebar {
      border-right: 0;
      border-bottom: 1px solid var(--line);
    }
  }
</style>
