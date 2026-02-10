<script lang="ts">
  import { onMount, onDestroy, tick } from 'svelte'
  import MessageBubble from './MessageBubble.svelte'
  import { sendMessage, connectWebSocket, type Message } from './api'

  const PHONE = '5511991625959'

  let messages: Message[] = []
  let inputValue = ''
  let ws: WebSocket | null = null
  let chatContainer: HTMLDivElement
  let isTyping = false

  onMount(() => {
    ws = connectWebSocket(
      PHONE,
      (_message) => {
        // WebSocket messages available for future multi-device sync
        // Primary flow uses HTTP response to avoid duplicates
      },
      (error) => {
        console.error('WebSocket error:', error)
      }
    )
  })

  onDestroy(() => {
    if (ws) {
      ws.close()
    }
  })

  async function scrollToBottom() {
    await tick()
    if (chatContainer) {
      chatContainer.scrollTop = chatContainer.scrollHeight
    }
  }

  async function handleSend() {
    const text = inputValue.trim()
    if (!text) return

    // Add user message immediately
    const userMessage: Message = {
      id: crypto.randomUUID(),
      text,
      sender: 'user',
      timestamp: new Date(),
    }
    messages = [...messages, userMessage]
    inputValue = ''
    isTyping = true
    scrollToBottom()

    try {
      const response = await sendMessage(PHONE, text)
      // Add assistant response from HTTP (primary path)
      const assistantMessage: Message = {
        id: crypto.randomUUID(),
        text: response,
        sender: 'assistant',
        timestamp: new Date(),
      }
      messages = [...messages, assistantMessage]
      isTyping = false
      scrollToBottom()
    } catch (error) {
      console.error('Failed to send message:', error)
      isTyping = false
    }
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      handleSend()
    }
  }
</script>

<div class="chat-container">
  <!-- Header -->
  <div class="header">
    <div class="header-content">
      <div class="avatar">
        <svg viewBox="0 0 212 212" width="40" height="40">
          <circle cx="106" cy="106" r="106" fill="#dfe5e7"/>
          <path fill="#fff" d="M106 55.1c-28.1 0-51 22.8-51 51 0 9.9 2.8 19.1 7.7 26.9l-5 18.3 18.8-4.9c7.5 4.1 16.2 6.5 25.5 6.5 28.1 0 51-22.8 51-51s-22.9-51-51-51zm29.9 72.7c-1.3 3.6-7.5 6.9-10.3 7.3-2.6.4-6 .6-9.6-.6-2.2-.7-5-1.7-8.6-3.3-15.2-6.7-25.1-22-25.9-23-.8-.9-6.3-8.4-6.3-16s4-11.4 5.4-12.9c1.4-1.5 3.1-1.9 4.1-1.9s2.1 0 3 .1c1 0 2.3-.4 3.6 2.7 1.3 3.2 4.4 10.7 4.8 11.5.4.8.6 1.7.1 2.8-.5 1-.8 1.7-1.5 2.6-.8.9-1.6 2-2.3 2.7-.8.8-1.6 1.6-.7 3.2.9 1.5 4 6.6 8.6 10.7 5.9 5.3 10.9 7 12.4 7.8 1.5.8 2.4.7 3.3-.4.9-1.1 3.8-4.4 4.8-5.9s2-1.3 3.4-.8c1.4.5 8.8 4.2 10.3 4.9 1.5.8 2.5 1.1 2.8 1.8.5.6.5 3.6-.8 7.2z"/>
        </svg>
      </div>
      <div class="header-info">
        <div class="name">CarCap CFO</div>
        <div class="subtitle">{PHONE}</div>
      </div>
    </div>
  </div>

  <!-- Chat messages -->
  <div class="chat-messages" bind:this={chatContainer}>
    <div class="messages-wrapper">
      {#each messages as message (message.id)}
        <MessageBubble
          text={message.text}
          sender={message.sender}
          timestamp={message.timestamp}
        />
      {/each}

      {#if isTyping}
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

  <!-- Input area -->
  <div class="input-area">
    <div class="input-wrapper">
      <input
        type="text"
        placeholder="Type a message"
        bind:value={inputValue}
        on:keydown={handleKeydown}
      />
      <button on:click={handleSend} class="send-btn" disabled={!inputValue.trim()}>
        <svg viewBox="0 0 24 24" width="24" height="24">
          <path fill="currentColor" d="M1.101 21.757L23.8 12.028 1.101 2.3l.011 7.912 13.623 1.816-13.623 1.817-.011 7.912z"/>
        </svg>
      </button>
    </div>
  </div>
</div>

<style>
  .chat-container {
    width: 100%;
    max-width: 1400px;
    height: 100vh;
    display: flex;
    flex-direction: column;
    background: #0b141a;
  }

  /* Header */
  .header {
    background: #202c33;
    padding: 10px 16px;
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
  }

  /* Chat messages */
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
    padding: 20px 8% 20px 8%;
    display: flex;
    flex-direction: column;
  }

  /* Typing indicator */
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

  /* Input area */
  .input-area {
    background: #202c33;
    padding: 10px 16px;
    border-top: 1px solid #2a3942;
  }

  .input-wrapper {
    display: flex;
    align-items: center;
    gap: 8px;
    background: #2a3942;
    border-radius: 8px;
    padding: 6px 10px;
  }

  input {
    flex: 1;
    background: transparent;
    border: none;
    outline: none;
    font-size: 15px;
    color: #e9edef;
    padding: 6px 0;
  }

  input::placeholder {
    color: #8696a0;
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

  /* Scrollbar */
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
