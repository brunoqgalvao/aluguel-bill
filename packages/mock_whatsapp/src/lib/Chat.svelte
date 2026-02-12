<script lang="ts">
  import { onMount, onDestroy, tick } from 'svelte'
  import MessageBubble from './MessageBubble.svelte'
  import FlowCard from './FlowCard.svelte'
  import FlowModal from './FlowModal.svelte'
  import type { FlowType } from './flow-types'
  import {
    connectWebSocket,
    sendMockText,
    sendMockButtonReply,
    sendMockListReply,
    sendMockFlowReply,
    sendMockAudio,
    sendMockImage,
    sendMockDocument,
    type WsIncomingEvent,
  } from './api'

  const DEFAULT_PHONE = 'mock:5511991625959'
  const PHONE_STORAGE_KEY = 'mock_whatsapp_active_phone'
  const CONVERSATION_STORAGE_PREFIX = 'mock_whatsapp_conversation:'
  const PHONE_PRESETS = [
    'mock:5511991625959',
    'mock:5511911111111',
    'mock:5511922222222',
  ]

  interface ChatMessageEntry {
    id: string
    kind: 'message'
    text: string
    sender: 'user' | 'assistant'
    timestampIso: string
  }

  interface AttachmentEntry {
    id: string
    kind: 'attachment'
    sender: 'user' | 'assistant'
    timestampIso: string
    attachmentType: 'audio' | 'image' | 'document'
    fileName: string
    mimeType: string
    caption?: string
    previewUrl?: string
    audioDurationSec?: number
  }

  interface FlowEntry {
    id: string
    kind: 'flow'
    title: string
    description: string
    ctaLabel: string
    flowId: string
    flowToken: string
    flowType: FlowType
  }

  interface ButtonsEntry {
    id: string
    kind: 'buttons'
    bodyText: string
    footerText?: string
    buttons: Array<{ id: string; title: string }>
  }

  interface ListEntry {
    id: string
    kind: 'list'
    bodyText: string
    footerText?: string
    buttonText?: string
    rows: Array<{ id: string; title: string; description?: string }>
  }

  type TimelineEntry = ChatMessageEntry | AttachmentEntry | FlowEntry | ButtonsEntry | ListEntry

  let phone = DEFAULT_PHONE
  let phoneInput = DEFAULT_PHONE
  let ws: WebSocket | null = null
  let wsStatus: 'connecting' | 'connected' | 'disconnected' = 'disconnected'
  let inputValue = ''
  let timeline: TimelineEntry[] = []
  let chatContainer: HTMLDivElement
  let isRemoteTyping = false
  let waitingForReply = false
  let mounted = false
  let flowModalOpen = false
  let activeFlow: FlowEntry | null = null
  let copyStatus: 'idle' | 'copied' | 'error' = 'idle'
  let copyStatusTimer: ReturnType<typeof setTimeout> | null = null
  let attachmentInput: HTMLInputElement | null = null
  const previewObjectUrls = new Set<string>()
  const audioNodes = new Map<string, HTMLAudioElement>()
  let playingAudioId: string | null = null
  const AUDIO_WAVE_BARS = [9, 13, 10, 15, 8, 12, 11, 14, 9, 13, 10, 15, 8, 12]

  const SUPPORTED_DOCUMENT_MIMES = new Set([
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel',
    'text/csv',
    'text/plain',
  ])

  function storageKeyForPhone(targetPhone: string): string {
    return `${CONVERSATION_STORAGE_PREFIX}${targetPhone}`
  }

  function addTimelineEntry(entry: TimelineEntry) {
    timeline = [...timeline, entry]
    persistTimeline()
    scrollToBottom()
  }

  function addMessage(
    sender: 'user' | 'assistant',
    text: string,
    timestamp = new Date()
  ) {
    addTimelineEntry({
      id: crypto.randomUUID(),
      kind: 'message',
      text,
      sender,
      timestampIso: timestamp.toISOString(),
    })
  }

  function addAttachment(payload: Omit<AttachmentEntry, 'id' | 'kind' | 'timestampIso'>, timestamp = new Date()) {
    addTimelineEntry({
      id: crypto.randomUUID(),
      kind: 'attachment',
      timestampIso: timestamp.toISOString(),
      ...payload,
    })
  }

  function serializeTimeline(entries: TimelineEntry[]): TimelineEntry[] {
    return entries.map((entry) => {
      if (entry.kind !== 'attachment') {
        return entry
      }

      const { previewUrl: _ignoredPreview, ...rest } = entry
      return rest
    })
  }

  function revokeObjectUrlsFromTimeline(entries: TimelineEntry[]) {
    for (const entry of entries) {
      if (entry.kind !== 'attachment') continue
      if (!entry.previewUrl || !entry.previewUrl.startsWith('blob:')) continue
      URL.revokeObjectURL(entry.previewUrl)
      previewObjectUrls.delete(entry.previewUrl)
    }
  }

  function stopAllAudioPlayback() {
    for (const audio of audioNodes.values()) {
      audio.pause()
    }
    playingAudioId = null
  }

  function setAttachmentAudioDuration(entryId: string, audioDurationSec: number) {
    let changed = false
    timeline = timeline.map((entry) => {
      if (entry.kind !== 'attachment' || entry.id !== entryId) {
        return entry
      }
      if (entry.audioDurationSec === audioDurationSec) {
        return entry
      }
      changed = true
      return {
        ...entry,
        audioDurationSec,
      }
    })

    if (changed) {
      persistTimeline()
    }
  }

  function registerAudioNode(node: HTMLAudioElement, entryId: string) {
    audioNodes.set(entryId, node)

    const handleEnded = () => {
      if (playingAudioId === entryId) {
        playingAudioId = null
      }
    }
    node.addEventListener('ended', handleEnded)

    return {
      destroy() {
        node.pause()
        node.removeEventListener('ended', handleEnded)
        audioNodes.delete(entryId)
        if (playingAudioId === entryId) {
          playingAudioId = null
        }
      },
    }
  }

  async function toggleAudioPlayback(entryId: string) {
    const target = audioNodes.get(entryId)
    if (!target) return

    if (!target.paused) {
      target.pause()
      if (playingAudioId === entryId) {
        playingAudioId = null
      }
      return
    }

    if (playingAudioId && playingAudioId !== entryId) {
      const current = audioNodes.get(playingAudioId)
      current?.pause()
    }

    try {
      await target.play()
      playingAudioId = entryId
    } catch (error) {
      console.error('Audio playback failed:', error)
    }
  }

  function handleAudioLoadedMetadata(entryId: string, event: Event) {
    const audio = event.currentTarget as HTMLAudioElement | null
    if (!audio || !Number.isFinite(audio.duration)) return
    const rounded = Math.max(0, Math.round(audio.duration))
    if (rounded > 0) {
      setAttachmentAudioDuration(entryId, rounded)
    }
  }

  function persistTimeline() {
    if (!mounted) return
    const serializable = serializeTimeline(timeline)
    localStorage.setItem(storageKeyForPhone(phone), JSON.stringify(serializable))
  }

  function loadTimelineForPhone(targetPhone: string) {
    stopAllAudioPlayback()
    revokeObjectUrlsFromTimeline(timeline)
    const raw = localStorage.getItem(storageKeyForPhone(targetPhone))
    if (!raw) {
      timeline = []
      return
    }

    try {
      const parsed = JSON.parse(raw) as TimelineEntry[]
      timeline = Array.isArray(parsed) ? parsed : []
    } catch {
      timeline = []
    }
  }

  function closeSocket() {
    if (ws) {
      ws.close()
      ws = null
    }
    wsStatus = 'disconnected'
    isRemoteTyping = false
  }

  function connectSocket(targetPhone: string) {
    closeSocket()
    wsStatus = 'connecting'

    ws = connectWebSocket(targetPhone, {
      onEvent: handleWsEvent,
      onError: (error) => {
        console.error('WebSocket error:', error)
        wsStatus = 'disconnected'
      },
      onOpen: () => {
        wsStatus = 'connected'
      },
      onClose: () => {
        wsStatus = 'disconnected'
      },
    })
  }

  function inferFlowType(payload: Record<string, unknown>): FlowType {
    const flow = payload.flow as Record<string, unknown> | undefined
    const flowToken = typeof flow?.flowToken === 'string' ? flow.flowToken.toLowerCase() : ''
    const bodyText = typeof flow?.bodyText === 'string' ? flow.bodyText.toLowerCase() : ''
    const headerText = typeof flow?.headerText === 'string' ? flow.headerText.toLowerCase() : ''

    if (flowToken.includes('financial') || bodyText.includes('operac') || headerText.includes('operac')) {
      return 'billing'
    }

    return 'onboarding'
  }

  function handleWsEvent(event: WsIncomingEvent) {
    if (event.kind === 'typing') {
      isRemoteTyping = event.active
      if (!event.active) {
        waitingForReply = false
      }
      return
    }

    if (event.kind === 'assistant_message') {
      addMessage('assistant', event.message.text, event.message.timestamp)
      waitingForReply = false
      isRemoteTyping = false
      return
    }

    if (event.kind === 'interactive') {
      waitingForReply = false
      isRemoteTyping = false

      if (event.interactiveType === 'flow') {
        const flow = event.payload.flow as Record<string, unknown> | undefined
        const title =
          typeof flow?.headerText === 'string' && flow.headerText.trim().length > 0
            ? flow.headerText
            : 'WhatsApp Flow'
        const description =
          typeof flow?.bodyText === 'string' && flow.bodyText.trim().length > 0
            ? flow.bodyText
            : 'Preencha os dados em uma tela guiada.'
        const ctaLabel =
          typeof flow?.ctaText === 'string' && flow.ctaText.trim().length > 0
            ? flow.ctaText
            : 'Abrir flow'

        addTimelineEntry({
          id: crypto.randomUUID(),
          kind: 'flow',
          title,
          description,
          ctaLabel,
          flowId: typeof flow?.flowId === 'string' ? flow.flowId : 'mock-flow',
          flowToken: typeof flow?.flowToken === 'string' ? flow.flowToken : `mock-flow-${Date.now()}`,
          flowType: inferFlowType(event.payload),
        })
        return
      }

      if (event.interactiveType === 'button') {
        addTimelineEntry({
          id: crypto.randomUUID(),
          kind: 'buttons',
          bodyText: String(event.payload.bodyText ?? ''),
          footerText:
            typeof event.payload.footerText === 'string' ? event.payload.footerText : undefined,
          buttons: Array.isArray(event.payload.buttons)
            ? (event.payload.buttons as Array<{ id: string; title: string }>)
            : [],
        })
        return
      }

      if (event.interactiveType === 'list') {
        const sections = Array.isArray(event.payload.sections)
          ? (event.payload.sections as Array<{ rows?: Array<{ id: string; title: string; description?: string }> }>)
          : []
        const flattenedRows = sections.flatMap((section) =>
          Array.isArray(section.rows) ? section.rows : []
        )

        addTimelineEntry({
          id: crypto.randomUUID(),
          kind: 'list',
          bodyText: String(event.payload.bodyText ?? ''),
          buttonText:
            typeof event.payload.buttonText === 'string' ? event.payload.buttonText : undefined,
          footerText:
            typeof event.payload.footerText === 'string' ? event.payload.footerText : undefined,
          rows: flattenedRows,
        })
      }
      return
    }
  }

  async function scrollToBottom() {
    await tick()
    if (chatContainer) {
      chatContainer.scrollTop = chatContainer.scrollHeight
    }
  }

  async function sendTextMessage(text: string) {
    const trimmed = text.trim()
    if (!trimmed) return

    addMessage('user', trimmed)
    inputValue = ''
    waitingForReply = true

    try {
      await sendMockText(phone, trimmed)
    } catch (error) {
      waitingForReply = false
      isRemoteTyping = false
      console.error('Failed to send message:', error)
      addMessage('assistant', 'Falha ao enviar para o webhook local. Verifique o backend.')
    }
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      sendTextMessage(inputValue)
    }
  }

  async function handleButtonReply(button: { id: string; title: string }) {
    addMessage('user', button.title)
    waitingForReply = true
    try {
      await sendMockButtonReply(phone, button)
    } catch (error) {
      waitingForReply = false
      addMessage('assistant', 'Falha ao enviar resposta interativa.')
      console.error(error)
    }
  }

  async function handleListReply(row: { id: string; title: string }) {
    addMessage('user', row.title)
    waitingForReply = true
    try {
      await sendMockListReply(phone, row)
    } catch (error) {
      waitingForReply = false
      addMessage('assistant', 'Falha ao enviar opcao de lista.')
      console.error(error)
    }
  }

  function openAttachmentPicker() {
    attachmentInput?.click()
  }

  function inferMimeFromFilename(filename: string): string {
    const lower = filename.toLowerCase()
    if (lower.endsWith('.pdf')) return 'application/pdf'
    if (lower.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    if (lower.endsWith('.doc')) return 'application/msword'
    if (lower.endsWith('.xlsx')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    if (lower.endsWith('.xls')) return 'application/vnd.ms-excel'
    if (lower.endsWith('.csv')) return 'text/csv'
    if (lower.endsWith('.txt')) return 'text/plain'
    return 'application/octet-stream'
  }

  function normalizeFileMimeType(file: File): string {
    return file.type && file.type.trim().length > 0
      ? file.type
      : inferMimeFromFilename(file.name)
  }

  function fileToBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onerror = () => reject(reader.error || new Error('Failed reading file'))
      reader.onload = () => {
        if (typeof reader.result !== 'string') {
          reject(new Error('Invalid FileReader result'))
          return
        }
        const comma = reader.result.indexOf(',')
        resolve(comma >= 0 ? reader.result.slice(comma + 1) : reader.result)
      }
      reader.readAsDataURL(file)
    })
  }

  async function handleAttachmentSelected(event: Event) {
    const target = event.currentTarget as HTMLInputElement | null
    const file = target?.files?.[0]
    if (!file) return

    if (target) {
      target.value = ''
    }

    const mimeType = normalizeFileMimeType(file)
    const caption = inputValue.trim()
    waitingForReply = true

    try {
      const base64 = await fileToBase64(file)
      inputValue = ''

      if (mimeType.startsWith('audio/')) {
        const previewUrl = URL.createObjectURL(file)
        previewObjectUrls.add(previewUrl)
        addAttachment({
          sender: 'user',
          attachmentType: 'audio',
          fileName: file.name,
          mimeType,
          previewUrl,
        })
        await sendMockAudio(phone, { base64, mimeType })
        return
      }

      if (mimeType.startsWith('image/')) {
        const previewUrl = URL.createObjectURL(file)
        previewObjectUrls.add(previewUrl)
        addAttachment({
          sender: 'user',
          attachmentType: 'image',
          fileName: file.name,
          mimeType,
          ...(caption ? { caption } : {}),
          previewUrl,
        })
        await sendMockImage(phone, {
          base64,
          mimeType,
          ...(caption ? { caption } : {}),
        })
        return
      }

      if (!SUPPORTED_DOCUMENT_MIMES.has(mimeType)) {
        waitingForReply = false
        addMessage(
          'assistant',
          `Tipo de arquivo nao suportado (${mimeType}). Use PDF, DOCX, DOC, XLSX, XLS, CSV ou TXT.`
        )
        return
      }

      addAttachment({
        sender: 'user',
        attachmentType: 'document',
        fileName: file.name,
        mimeType,
        ...(caption ? { caption } : {}),
      })
      await sendMockDocument(phone, {
        base64,
        mimeType,
        filename: file.name,
        ...(caption ? { caption } : {}),
      })
    } catch (error) {
      waitingForReply = false
      addMessage('assistant', 'Falha ao enviar anexo para o mock.')
      console.error('Attachment upload failed:', error)
    }
  }

  function openFlow(flow: FlowEntry) {
    activeFlow = flow
    flowModalOpen = true
  }

  async function submitFlow(event: CustomEvent<{ type: FlowType; text: string; responseJson: Record<string, unknown> }>) {
    const detail = event.detail
    flowModalOpen = false
    addMessage('user', detail.text)
    waitingForReply = true

    try {
      if (detail.type === 'onboarding') {
        await sendMockFlowReply(phone, detail.responseJson)
      } else {
        await sendMockText(phone, detail.text)
      }
    } catch (error) {
      waitingForReply = false
      addMessage('assistant', 'Falha ao enviar dados do flow.')
      console.error(error)
    }
  }

  function switchPhone() {
    const nextPhone = phoneInput.trim()
    if (!nextPhone || nextPhone === phone) return

    phone = nextPhone
    localStorage.setItem(PHONE_STORAGE_KEY, phone)
    loadTimelineForPhone(phone)
    waitingForReply = false
    isRemoteTyping = false
    connectSocket(phone)
    scrollToBottom()
  }

  function clearConversation() {
    stopAllAudioPlayback()
    revokeObjectUrlsFromTimeline(timeline)
    timeline = []
    persistTimeline()
  }

  function formatMessageTimestamp(iso: string): string {
    const date = new Date(iso)
    if (Number.isNaN(date.getTime())) return iso
    return date.toISOString()
  }

  function formatBubbleTime(iso: string): string {
    const date = new Date(iso)
    if (Number.isNaN(date.getTime())) return '--:--'
    const hours = date.getHours().toString().padStart(2, '0')
    const minutes = date.getMinutes().toString().padStart(2, '0')
    return `${hours}:${minutes}`
  }

  function formatAudioDuration(totalSeconds: number | undefined): string {
    if (!totalSeconds || totalSeconds <= 0) {
      return '0:00'
    }
    const minutes = Math.floor(totalSeconds / 60)
    const seconds = totalSeconds % 60
    return `${minutes}:${seconds.toString().padStart(2, '0')}`
  }

  function documentExtensionLabel(fileName: string): string {
    const parts = fileName.split('.')
    if (parts.length < 2) {
      return 'FILE'
    }
    return parts[parts.length - 1].slice(0, 4).toUpperCase()
  }

  function attachmentKindLabel(type: AttachmentEntry['attachmentType']): string {
    if (type === 'image') return 'Imagem'
    if (type === 'audio') return 'Audio'
    return 'Arquivo'
  }

  function buildConversationExport(): string {
    const lines: string[] = []
    lines.push('Lev Mock WhatsApp Conversation Export')
    lines.push(`Phone: ${phone}`)
    lines.push(`ExportedAt: ${new Date().toISOString()}`)
    lines.push('---')

    for (const entry of timeline) {
      if (entry.kind === 'message') {
        const role = entry.sender === 'user' ? 'USER' : 'ASSISTANT'
        lines.push(`[${formatMessageTimestamp(entry.timestampIso)}] ${role}: ${entry.text}`)
        continue
      }

      if (entry.kind === 'attachment') {
        const role = entry.sender === 'user' ? 'USER' : 'ASSISTANT'
        lines.push(
          `[${formatMessageTimestamp(entry.timestampIso)}] ${role}_${entry.attachmentType.toUpperCase()}: file=${entry.fileName} mime=${entry.mimeType} caption=${entry.caption ?? ''}`
        )
        continue
      }

      if (entry.kind === 'flow') {
        lines.push(`[SYSTEM_FLOW] ${entry.title} | ${entry.description} | CTA=${entry.ctaLabel}`)
        continue
      }

      if (entry.kind === 'buttons') {
        const options = entry.buttons.map((b) => `${b.id}:${b.title}`).join(' | ')
        lines.push(`[SYSTEM_BUTTONS] ${entry.bodyText}`)
        lines.push(`[SYSTEM_BUTTON_OPTIONS] ${options}`)
        continue
      }

      if (entry.kind === 'list') {
        const options = entry.rows.map((r) => `${r.id}:${r.title}`).join(' | ')
        lines.push(`[SYSTEM_LIST] ${entry.bodyText}`)
        lines.push(`[SYSTEM_LIST_OPTIONS] ${options}`)
      }
    }

    return lines.join('\n')
  }

  function fallbackCopyText(text: string): boolean {
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.style.position = 'fixed'
    textarea.style.left = '-9999px'
    textarea.setAttribute('readonly', '')
    document.body.appendChild(textarea)
    textarea.select()
    let succeeded = false
    try {
      succeeded = document.execCommand('copy')
    } catch {
      succeeded = false
    }
    document.body.removeChild(textarea)
    return succeeded
  }

  async function copyConversationForLlm() {
    const text = buildConversationExport()

    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text)
      } else {
        const ok = fallbackCopyText(text)
        if (!ok) {
          throw new Error('Clipboard fallback failed')
        }
      }
      copyStatus = 'copied'
    } catch (error) {
      console.error('Copy conversation failed:', error)
      copyStatus = 'error'
    }

    if (copyStatusTimer) {
      clearTimeout(copyStatusTimer)
    }
    copyStatusTimer = setTimeout(() => {
      copyStatus = 'idle'
      copyStatusTimer = null
    }, 2200)
  }

  onMount(() => {
    mounted = true
    const storedPhone = localStorage.getItem(PHONE_STORAGE_KEY)
    if (storedPhone) {
      phone = storedPhone
      phoneInput = storedPhone
    }

    loadTimelineForPhone(phone)
    connectSocket(phone)
    scrollToBottom()
  })

  onDestroy(() => {
    if (copyStatusTimer) {
      clearTimeout(copyStatusTimer)
    }
    stopAllAudioPlayback()
    revokeObjectUrlsFromTimeline(timeline)
    for (const previewUrl of previewObjectUrls) {
      URL.revokeObjectURL(previewUrl)
    }
    previewObjectUrls.clear()
    closeSocket()
    mounted = false
  })
</script>

<div class="chat-container">
  <div class="header">
    <div class="header-content">
      <div class="avatar">
        <svg viewBox="0 0 212 212" width="40" height="40">
          <circle cx="106" cy="106" r="106" fill="#dfe5e7"/>
          <path fill="#fff" d="M106 55.1c-28.1 0-51 22.8-51 51 0 9.9 2.8 19.1 7.7 26.9l-5 18.3 18.8-4.9c7.5 4.1 16.2 6.5 25.5 6.5 28.1 0 51-22.8 51-51s-22.9-51-51-51zm29.9 72.7c-1.3 3.6-7.5 6.9-10.3 7.3-2.6.4-6 .6-9.6-.6-2.2-.7-5-1.7-8.6-3.3-15.2-6.7-25.1-22-25.9-23-.8-.9-6.3-8.4-6.3-16s4-11.4 5.4-12.9c1.4-1.5 3.1-1.9 4.1-1.9s2.1 0 3 .1c1 0 2.3-.4 3.6 2.7 1.3 3.2 4.4 10.7 4.8 11.5.4.8.6 1.7.1 2.8-.5 1-.8 1.7-1.5 2.6-.8.9-1.6 2-2.3 2.7-.8.8-1.6 1.6-.7 3.2.9 1.5 4 6.6 8.6 10.7 5.9 5.3 10.9 7 12.4 7.8 1.5.8 2.4.7 3.3-.4.9-1.1 3.8-4.4 4.8-5.9s2-1.3 3.4-.8c1.4.5 8.8 4.2 10.3 4.9 1.5.8 2.5 1.1 2.8 1.8.5.6.5 3.6-.8 7.2z"/>
        </svg>
      </div>
      <div class="header-info">
        <div class="name">Lev (Mock WhatsApp)</div>
        <div class="subtitle">{phone}</div>
      </div>
      <div class="connection {wsStatus}">
        <span class="dot"></span>
        <span>{wsStatus}</span>
      </div>
    </div>

    <div class="phone-controls">
      <input
        list="phone-presets"
        bind:value={phoneInput}
        placeholder="mock:5511991625959"
      />
      <datalist id="phone-presets">
        {#each PHONE_PRESETS as preset}
          <option value={preset}></option>
        {/each}
      </datalist>
      <button class="small-btn secondary" on:click={copyConversationForLlm}>
        {#if copyStatus === 'copied'}
          Copied
        {:else if copyStatus === 'error'}
          Copy failed
        {:else}
          Copy for LLM
        {/if}
      </button>
      <button class="small-btn" on:click={switchPhone}>Switch</button>
      <button class="small-btn danger" on:click={clearConversation}>Clear</button>
    </div>
  </div>

  <div class="chat-messages" bind:this={chatContainer}>
    <div class="messages-wrapper">
      {#each timeline as entry (entry.id)}
        {#if entry.kind === 'message'}
          <MessageBubble
            text={entry.text}
            sender={entry.sender}
            timestamp={new Date(entry.timestampIso)}
          />
        {:else if entry.kind === 'flow'}
          <FlowCard
            title={entry.title}
            description={entry.description}
            ctaLabel={entry.ctaLabel}
            on:open={() => openFlow(entry)}
          />
        {:else if entry.kind === 'buttons'}
          <div class="interactive-card">
            <p>{entry.bodyText}</p>
            <div class="chip-wrap">
              {#each entry.buttons as button (button.id)}
                <button class="chip-btn" on:click={() => handleButtonReply(button)}>
                  {button.title}
                </button>
              {/each}
            </div>
            {#if entry.footerText}
              <small>{entry.footerText}</small>
            {/if}
          </div>
        {:else if entry.kind === 'list'}
          <div class="interactive-card">
            <p>{entry.bodyText}</p>
            <div class="list-wrap">
              {#each entry.rows as row (row.id)}
                <button class="list-row" on:click={() => handleListReply(row)}>
                  <span>{row.title}</span>
                  {#if row.description}
                    <small>{row.description}</small>
                  {/if}
                </button>
              {/each}
            </div>
            {#if entry.footerText}
              <small>{entry.footerText}</small>
            {/if}
          </div>
        {:else if entry.kind === 'attachment'}
          <div class="attachment-bubble {entry.sender}">
            {#if entry.attachmentType === 'image'}
              {#if entry.previewUrl}
                <img class="attachment-image" src={entry.previewUrl} alt={entry.fileName} />
              {/if}
              <div class="attachment-image-footer">
                <div class="attachment-name">{entry.fileName}</div>
              </div>
            {:else if entry.attachmentType === 'audio'}
              <div class="audio-row">
                <button
                  type="button"
                  class="audio-play-btn {playingAudioId === entry.id ? 'playing' : ''}"
                  on:click={() => toggleAudioPlayback(entry.id)}
                  disabled={!entry.previewUrl}
                  aria-label={playingAudioId === entry.id ? 'Pausar audio' : 'Reproduzir audio'}
                >
                  {#if playingAudioId === entry.id}
                    <svg viewBox="0 0 24 24" width="16" height="16">
                      <path fill="currentColor" d="M8 6h3v12H8V6Zm5 0h3v12h-3V6Z" />
                    </svg>
                  {:else}
                    <svg viewBox="0 0 24 24" width="16" height="16">
                      <path fill="currentColor" d="M8 6v12l10-6-10-6Z" />
                    </svg>
                  {/if}
                </button>

                <div class="audio-wave {playingAudioId === entry.id ? 'playing' : ''}">
                  {#each AUDIO_WAVE_BARS as barHeight, index (index)}
                    <span style={`height:${barHeight}px; animation-delay:${index * 0.06}s`}></span>
                  {/each}
                </div>

                <div class="audio-duration">{formatAudioDuration(entry.audioDurationSec)}</div>
              </div>

              <div class="attachment-name">{entry.fileName}</div>

              {#if entry.previewUrl}
                <audio
                  class="hidden-audio"
                  src={entry.previewUrl}
                  preload="metadata"
                  on:loadedmetadata={(event) => handleAudioLoadedMetadata(entry.id, event)}
                  use:registerAudioNode={entry.id}
                ></audio>
              {/if}
            {:else}
              <div class="document-row">
                <div class="document-icon">
                  <span>{documentExtensionLabel(entry.fileName)}</span>
                </div>
                <div class="document-meta">
                  <div class="attachment-name">{entry.fileName}</div>
                  <div class="document-subtitle">{entry.mimeType}</div>
                </div>
              </div>
            {/if}

            {#if entry.caption}
              <p class="attachment-caption">{entry.caption}</p>
            {/if}

            <div class="attachment-kind">{attachmentKindLabel(entry.attachmentType)}</div>
            <div class="attachment-time">{formatBubbleTime(entry.timestampIso)}</div>
          </div>
        {/if}
      {/each}

      {#if isRemoteTyping || waitingForReply}
        <div class="typing-indicator">
          <div class="typing-bubble">
            <span></span>
            <span></span>
            <span></span>
          </div>
        </div>
      {/if}
    </div>
  </div>

  <div class="input-area">
    <input
      class="hidden-file-input"
      type="file"
      bind:this={attachmentInput}
      on:change={handleAttachmentSelected}
      accept="audio/*,image/*,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt"
    />
    <div class="input-wrapper">
      <button type="button" class="attach-btn" on:click={openAttachmentPicker} title="Anexar audio, imagem ou arquivo">
        <svg viewBox="0 0 24 24" width="22" height="22">
          <path
            fill="currentColor"
            d="M16.5 6.5v8.75a4.25 4.25 0 1 1-8.5 0v-9a2.75 2.75 0 1 1 5.5 0v8.5a1.25 1.25 0 1 1-2.5 0V7.5h1.5v7.25a.25.25 0 1 0 .5 0v-8.5a1.25 1.25 0 0 0-2.5 0v9a2.75 2.75 0 1 0 5.5 0V6.5h1.5Z"
          />
        </svg>
      </button>
      <input
        type="text"
        placeholder="Type a message"
        bind:value={inputValue}
        on:keydown={handleKeydown}
      />
      <button on:click={() => sendTextMessage(inputValue)} class="send-btn" disabled={!inputValue.trim()}>
        <svg viewBox="0 0 24 24" width="24" height="24">
          <path fill="currentColor" d="M1.101 21.757L23.8 12.028 1.101 2.3l.011 7.912 13.623 1.816-13.623 1.817-.011 7.912z"/>
        </svg>
      </button>
    </div>
  </div>
</div>

{#if activeFlow}
  <FlowModal
    open={flowModalOpen}
    flowType={activeFlow.flowType}
    on:close={() => (flowModalOpen = false)}
    on:flowSubmit={submitFlow}
  />
{/if}

<style>
  .chat-container {
    width: 100%;
    max-width: 1400px;
    height: 100vh;
    display: flex;
    flex-direction: column;
    background: #0b141a;
  }

  .header {
    background: #202c33;
    padding: 10px 16px 12px;
    border-bottom: 1px solid #2a3942;
  }

  .header-content {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .avatar {
    width: 40px;
    height: 40px;
    border-radius: 50%;
    overflow: hidden;
    flex-shrink: 0;
  }

  .header-info {
    flex: 1;
    min-width: 0;
  }

  .name {
    font-size: 16px;
    font-weight: 500;
    color: #e9edef;
    line-height: 21px;
  }

  .subtitle {
    font-size: 13px;
    color: #8696a0;
    line-height: 20px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .connection {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    text-transform: capitalize;
    color: #a6b6bf;
  }

  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #8696a0;
  }

  .connection.connected .dot {
    background: #00a884;
  }

  .connection.connecting .dot {
    background: #f9c74f;
  }

  .connection.disconnected .dot {
    background: #f94144;
  }

  .phone-controls {
    margin-top: 10px;
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .phone-controls input {
    flex: 1;
    background: #2a3942;
    border: 1px solid #3b4f5a;
    color: #e9edef;
    border-radius: 6px;
    padding: 7px 8px;
    font-size: 13px;
  }

  .small-btn {
    border: none;
    border-radius: 7px;
    padding: 7px 10px;
    background: #00a884;
    color: #04281f;
    font-weight: 600;
    cursor: pointer;
    font-size: 12px;
  }

  .small-btn.secondary {
    background: #2a3b45;
    color: #dbe6ea;
  }

  .small-btn.danger {
    background: #3d4d57;
    color: #dbe6ea;
  }

  .chat-messages {
    flex: 1;
    overflow-y: auto;
    background: #0b141a;
    background-image:
      repeating-linear-gradient(
        45deg,
        transparent,
        transparent 10px,
        rgba(255, 255, 255, 0.015) 10px,
        rgba(255, 255, 255, 0.015) 20px
      );
  }

  .messages-wrapper {
    padding: 20px 8%;
    display: flex;
    flex-direction: column;
  }

  .interactive-card {
    align-self: flex-start;
    width: min(420px, 90%);
    margin-bottom: 10px;
    background: #1f2c33;
    border: 1px solid #2f444f;
    border-radius: 10px;
    padding: 12px;
    color: #e9edef;
  }

  .interactive-card p {
    font-size: 14px;
    line-height: 1.4;
    margin-bottom: 10px;
  }

  .interactive-card small {
    color: #9fb0b8;
    font-size: 12px;
  }

  .chip-wrap {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 8px;
  }

  .chip-btn {
    border: 1px solid #3f5a67;
    background: #21343e;
    color: #bfe7dd;
    border-radius: 999px;
    padding: 6px 10px;
    font-size: 13px;
    cursor: pointer;
  }

  .list-wrap {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-bottom: 8px;
  }

  .list-row {
    border: 1px solid #3b515c;
    border-radius: 8px;
    background: #1b2d36;
    color: #dce6ea;
    text-align: left;
    padding: 9px;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .attachment-bubble {
    max-width: 65%;
    margin-bottom: 8px;
    border-radius: 7.5px;
    padding: 6px;
    position: relative;
    box-shadow: 0 1px 0.5px rgba(0, 0, 0, 0.13);
  }

  .attachment-bubble.user {
    align-self: flex-end;
    background: #d9fdd3;
    border-top-right-radius: 0;
  }

  .attachment-bubble.assistant {
    align-self: flex-start;
    background: #ffffff;
    border-top-left-radius: 0;
  }

  .attachment-image {
    width: 100%;
    max-width: 360px;
    max-height: 260px;
    object-fit: cover;
    border-radius: 6px 6px 0 0;
    display: block;
  }

  .attachment-image-footer {
    padding: 6px 8px 4px;
    border-radius: 0 0 6px 6px;
    background: rgba(17, 27, 33, 0.06);
  }

  .audio-row {
    display: grid;
    grid-template-columns: auto 1fr auto;
    align-items: center;
    gap: 9px;
    margin-bottom: 6px;
  }

  .audio-play-btn {
    border: none;
    width: 30px;
    height: 30px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    cursor: pointer;
    color: #ecfff8;
    background: #14a974;
    padding-left: 1px;
  }

  .audio-play-btn.playing {
    background: #0f8d60;
  }

  .audio-play-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .audio-wave {
    height: 18px;
    display: flex;
    align-items: end;
    gap: 2px;
    overflow: hidden;
  }

  .audio-wave span {
    width: 3px;
    border-radius: 999px;
    background: rgba(17, 27, 33, 0.35);
  }

  .audio-wave.playing span {
    animation: wavePulse 1s infinite ease-in-out;
  }

  .audio-duration {
    font-size: 12px;
    color: rgba(17, 27, 33, 0.6);
    font-variant-numeric: tabular-nums;
  }

  .hidden-audio {
    display: none;
  }

  .document-row {
    display: flex;
    gap: 10px;
    align-items: center;
    padding: 3px 3px 2px;
    margin-bottom: 4px;
  }

  .document-icon {
    width: 44px;
    height: 52px;
    border-radius: 7px;
    background: #eff4f6;
    border: 1px solid #cfd9de;
    display: flex;
    align-items: end;
    justify-content: center;
    padding-bottom: 6px;
    position: relative;
  }

  .document-icon::after {
    content: '';
    position: absolute;
    top: 0;
    right: 0;
    border-top: 10px solid #d9e4e9;
    border-left: 10px solid transparent;
  }

  .document-icon span {
    font-size: 9px;
    font-weight: 700;
    color: #2b3e46;
    letter-spacing: 0.04em;
  }

  .document-meta {
    min-width: 0;
    flex: 1;
  }

  .document-subtitle {
    font-size: 11px;
    color: rgba(17, 27, 33, 0.58);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .attachment-kind {
    margin-top: 6px;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: rgba(17, 27, 33, 0.56);
  }

  .attachment-name {
    font-size: 14px;
    color: #111b21;
    overflow-wrap: anywhere;
    line-height: 1.25;
    padding-right: 48px;
  }

  .attachment-caption {
    margin-top: 6px;
    margin-bottom: 0;
    font-size: 14px;
    line-height: 1.35;
    color: #111b21;
    padding-right: 46px;
  }

  .attachment-time {
    position: absolute;
    right: 7px;
    bottom: 4px;
    font-size: 11px;
    color: rgba(17, 27, 33, 0.45);
    font-variant-numeric: tabular-nums;
  }

  @keyframes wavePulse {
    0%, 100% {
      transform: scaleY(0.55);
      opacity: 0.55;
    }
    50% {
      transform: scaleY(1);
      opacity: 1;
    }
  }

  .typing-indicator {
    align-self: flex-start;
    margin-bottom: 8px;
  }

  .typing-bubble {
    background: #202c33;
    padding: 10px 14px;
    border-radius: 7.5px;
    border-top-left-radius: 0;
    display: flex;
    gap: 4px;
    align-items: center;
  }

  .typing-bubble span {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #8696a0;
    animation: typing 1.4s infinite;
  }

  .typing-bubble span:nth-child(2) {
    animation-delay: 0.2s;
  }

  .typing-bubble span:nth-child(3) {
    animation-delay: 0.4s;
  }

  @keyframes typing {
    0%, 60%, 100% {
      opacity: 0.3;
      transform: translateY(0);
    }
    30% {
      opacity: 1;
      transform: translateY(-4px);
    }
  }

  .input-area {
    background: #202c33;
    padding: 10px 16px;
    border-top: 1px solid #2a3942;
  }

  .hidden-file-input {
    display: none;
  }

  .input-wrapper {
    display: flex;
    align-items: center;
    gap: 8px;
    background: #2a3942;
    border-radius: 8px;
    padding: 6px 10px;
  }

  .input-wrapper input {
    flex: 1;
    background: transparent;
    border: none;
    outline: none;
    font-size: 15px;
    color: #e9edef;
    padding: 6px 0;
  }

  .input-wrapper input::placeholder {
    color: #8696a0;
  }

  .attach-btn {
    background: transparent;
    border: none;
    padding: 6px;
    cursor: pointer;
    color: #8696a0;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: color 0.2s;
  }

  .attach-btn:hover {
    color: #00a884;
  }

  .send-btn {
    background: transparent;
    border: none;
    padding: 6px;
    cursor: pointer;
    color: #8696a0;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: color 0.2s;
  }

  .send-btn:not(:disabled):hover {
    color: #00a884;
  }

  .send-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .chat-messages::-webkit-scrollbar {
    width: 6px;
  }

  .chat-messages::-webkit-scrollbar-track {
    background: transparent;
  }

  .chat-messages::-webkit-scrollbar-thumb {
    background: rgba(134, 150, 160, 0.4);
    border-radius: 3px;
  }

  .chat-messages::-webkit-scrollbar-thumb:hover {
    background: rgba(134, 150, 160, 0.6);
  }
</style>
