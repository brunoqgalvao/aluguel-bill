<script lang="ts">
  export let text: string
  export let sender: 'user' | 'assistant'
  export let timestamp: Date

  function escapeHtml(value: string): string {
    return value
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;')
  }

  function renderMessageContent(raw: string): string {
    const normalized = raw.replace(/\r\n/g, '\n')
    let html = escapeHtml(normalized)

    html = html.replace(/`([^`\n]+)`/g, '<code>$1</code>')
    html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    html = html.replace(
      /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
    )
    html = html.replace(/\n/g, '<br>')

    return html
  }

  $: renderedText = renderMessageContent(text)

  function formatTime(date: Date): string {
    const hours = date.getHours().toString().padStart(2, '0')
    const minutes = date.getMinutes().toString().padStart(2, '0')
    return `${hours}:${minutes}`
  }
</script>

<div class="bubble {sender}">
  <div class="text">{@html renderedText}</div>
  <div class="timestamp">{formatTime(timestamp)}</div>
</div>

<style>
  .bubble {
    max-width: 65%;
    padding: 6px 7px 8px 9px;
    border-radius: 7.5px;
    margin-bottom: 8px;
    position: relative;
    word-wrap: break-word;
    box-shadow: 0 1px 0.5px rgba(0, 0, 0, 0.13);
  }

  .bubble.user {
    background: #d9fdd3;
    align-self: flex-end;
    border-top-right-radius: 0;
  }

  .bubble.assistant {
    background: #ffffff;
    align-self: flex-start;
    border-top-left-radius: 0;
  }

  .text {
    font-size: 14.2px;
    line-height: 19px;
    padding-right: 50px;
    color: #111b21;
  }

  .text :global(code) {
    background: rgba(17, 27, 33, 0.08);
    border-radius: 4px;
    padding: 1px 4px;
    font-size: 12px;
  }

  .text :global(a) {
    color: #2d6cdf;
    text-decoration: underline;
  }

  .timestamp {
    position: absolute;
    bottom: 4px;
    right: 7px;
    font-size: 11px;
    color: rgba(17, 27, 33, 0.45);
    white-space: nowrap;
  }
</style>
