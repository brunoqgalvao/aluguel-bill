<script lang="ts">
  import { createEventDispatcher } from 'svelte'

  export let title = 'WhatsApp Flow'
  export let description = 'Preencha os dados em uma tela guiada.'
  export let ctaLabel = 'Abrir flow'
  export let badge = 'Interactive'

  const dispatch = createEventDispatcher<{ open: void }>()
</script>

<div class="flow-card">
  <div class="flow-header">
    <span class="flow-title">{title}</span>
    <span class="flow-badge">{badge}</span>
  </div>
  <p class="flow-description">{description}</p>
  <button class="flow-button" on:click={() => dispatch('open')}>
    {ctaLabel}
  </button>
</div>

<style>
  .flow-card {
    align-self: flex-start;
    width: min(420px, 90%);
    margin: 0 0 10px 0;
    background: #1f2c33;
    border: 1px solid #2f444f;
    border-radius: 10px;
    padding: 12px;
    color: #e9edef;
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.18);
  }

  .flow-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .flow-title {
    font-size: 14px;
    font-weight: 600;
  }

  .flow-badge {
    font-size: 11px;
    color: #8cead8;
    border: 1px solid rgba(140, 234, 216, 0.3);
    background: rgba(140, 234, 216, 0.12);
    border-radius: 999px;
    padding: 2px 8px;
    line-height: 1.6;
  }

  .flow-description {
    margin-top: 8px;
    font-size: 13px;
    color: #b2c3cc;
    line-height: 1.4;
  }

  .flow-button {
    margin-top: 10px;
    border: none;
    background: #00a884;
    color: #05281f;
    font-weight: 600;
    border-radius: 7px;
    padding: 8px 12px;
    cursor: pointer;
    transition: filter 0.2s ease;
  }

  .flow-button:hover {
    filter: brightness(1.05);
  }
</style>
