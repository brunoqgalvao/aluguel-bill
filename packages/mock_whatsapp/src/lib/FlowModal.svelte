<script lang="ts">
  import { createEventDispatcher } from 'svelte'
  import type { FlowType } from './flow-types'

  export let open = false
  export let flowType: FlowType = 'onboarding'

  const dispatch = createEventDispatcher<{
    close: void
    flowSubmit: { type: FlowType; text: string; responseJson: Record<string, unknown> }
  }>()

  let step = 0
  let previousOpen = false

  let onboarding = {
    name: '',
    pixKey: '',
    pixConfirmed: false,
    selfieToken: '',
    profession: '',
    objective: '',
  }

  let billing = {
    clientName: '',
    amount: '',
    dueDate: '',
    description: '',
  }

  const onboardingSteps = ['Nome', 'Pix', 'Confirmar Pix', 'Selfie', 'Profissao', 'Objetivo']
  const billingSteps = ['Cliente', 'Valor', 'Vencimento', 'Resumo']

  $: if (open && !previousOpen) {
    reset()
  }
  $: previousOpen = open

  function reset() {
    step = 0
    onboarding = {
      name: '',
      pixKey: '',
      pixConfirmed: false,
      selfieToken: '',
      profession: '',
      objective: '',
    }
    billing = {
      clientName: '',
      amount: '',
      dueDate: '',
      description: '',
    }
  }

  function getTotalSteps(): number {
    return flowType === 'onboarding' ? onboardingSteps.length : billingSteps.length
  }

  function canContinue(): boolean {
    if (flowType === 'onboarding') {
      if (step === 0) return onboarding.name.trim().length > 1
      if (step === 1) return onboarding.pixKey.trim().length >= 4
      if (step === 2) return onboarding.pixConfirmed
      if (step === 3) return onboarding.selfieToken.trim().length > 0
      if (step === 4) return onboarding.profession.trim().length > 0
      if (step === 5) return onboarding.objective.trim().length > 0
      return true
    }

    if (step === 0) return billing.clientName.trim().length > 0
    if (step === 1) return Number(billing.amount.replace(',', '.')) > 0
    if (step === 2) return billing.dueDate.trim().length > 0
    if (step === 3) return billing.description.trim().length > 0
    return true
  }

  function handleNext() {
    if (!canContinue()) return
    step = Math.min(step + 1, getTotalSteps() - 1)
  }

  function handleBack() {
    step = Math.max(step - 1, 0)
  }

  function handleSubmit() {
    if (!canContinue()) return

    if (flowType === 'onboarding') {
      const summary = [
        'Conclui o onboarding no flow com:',
        `- Nome: ${onboarding.name}`,
        `- Pix: ${onboarding.pixKey}`,
        `- Pix confirmado: ${onboarding.pixConfirmed ? 'sim' : 'nao'}`,
        `- Selfie token: ${onboarding.selfieToken}`,
        `- Profissao: ${onboarding.profession}`,
        `- Objetivo: ${onboarding.objective}`,
      ].join('\n')
      dispatch('flowSubmit', {
        type: flowType,
        text: summary,
        responseJson: {
          name: onboarding.name,
          pix_key: onboarding.pixKey,
          pix_confirmed: onboarding.pixConfirmed,
          selfie_token: onboarding.selfieToken,
          profession: onboarding.profession,
          objective: onboarding.objective,
          confirm_ownership: onboarding.pixConfirmed ? 'sim' : 'nao',
        },
      })
      return
    }

    const summary = [
      'Preenchi flow de cobranca com:',
      `- Cliente: ${billing.clientName}`,
      `- Valor: R$ ${billing.amount}`,
      `- Vencimento: ${billing.dueDate}`,
      `- Observacao: ${billing.description}`,
    ].join('\n')
    dispatch('flowSubmit', {
      type: flowType,
      text: summary,
      responseJson: {
        client_name: billing.clientName,
        amount: billing.amount,
        due_date: billing.dueDate,
        description: billing.description,
      },
    })
  }

  function handleOverlayClick(event: MouseEvent) {
    if (event.target === event.currentTarget) {
      dispatch('close')
    }
  }
</script>

{#if open}
  <div class="overlay" role="presentation" on:click={handleOverlayClick}>
    <section class="modal" role="dialog" aria-modal="true">
      <header class="modal-header">
        <div>
          <h3>{flowType === 'onboarding' ? 'Flow de Onboarding' : 'Flow de Cobranca'}</h3>
          <p>
            Etapa {step + 1} de {getTotalSteps()}:
            {flowType === 'onboarding' ? onboardingSteps[step] : billingSteps[step]}
          </p>
        </div>
        <button type="button" class="close-btn" on:click={() => dispatch('close')}>×</button>
      </header>

      <div class="progress">
        <span style={`width:${((step + 1) / getTotalSteps()) * 100}%`}></span>
      </div>

      <div class="content">
        {#if flowType === 'onboarding'}
          {#if step === 0}
            <label for="onboarding-name">Qual o seu nome completo?</label>
            <input id="onboarding-name" bind:value={onboarding.name} placeholder="Ex: Maria Oliveira" />
          {:else if step === 1}
            <label for="onboarding-pix">Qual chave Pix deseja usar?</label>
            <input id="onboarding-pix" bind:value={onboarding.pixKey} placeholder="CPF, telefone ou email" />
          {:else if step === 2}
            <p class="field-label">Confirmacao de titularidade</p>
            <div class="confirm-box">
              <p>Chave informada: <strong>{onboarding.pixKey || '-'}</strong></p>
              <button
                type="button"
                class:active={onboarding.pixConfirmed}
                on:click={() => (onboarding.pixConfirmed = !onboarding.pixConfirmed)}
              >
                {onboarding.pixConfirmed ? 'Titularidade confirmada' : 'Confirmar titularidade'}
              </button>
            </div>
          {:else if step === 3}
            <label for="onboarding-selfie">Selfie (simulada)</label>
            <input id="onboarding-selfie" bind:value={onboarding.selfieToken} placeholder="Ex: selfie_ok_2026_02_11" />
          {:else if step === 4}
            <label for="onboarding-profession">Profissao</label>
            <input id="onboarding-profession" bind:value={onboarding.profession} placeholder="Ex: instalador de som automotivo" />
          {:else}
            <label for="onboarding-objective">Objetivo financeiro</label>
            <textarea id="onboarding-objective" bind:value={onboarding.objective} placeholder="Ex: organizar recebiveis e cobrar no prazo" rows={4}></textarea>
          {/if}
        {:else}
          {#if step === 0}
            <label for="billing-client-name">Nome do cliente</label>
            <input id="billing-client-name" bind:value={billing.clientName} placeholder="Ex: Oficina Central" />
          {:else if step === 1}
            <label for="billing-amount">Valor (R$)</label>
            <input id="billing-amount" bind:value={billing.amount} placeholder="Ex: 1250,00" />
          {:else if step === 2}
            <label for="billing-due-date">Data de vencimento</label>
            <input id="billing-due-date" type="date" bind:value={billing.dueDate} />
          {:else}
            <label for="billing-description">Descricao da cobranca</label>
            <textarea id="billing-description" bind:value={billing.description} placeholder="Ex: Instalacao de rastreador + mao de obra" rows={4}></textarea>
          {/if}
        {/if}
      </div>

      <footer class="actions">
        <button type="button" class="ghost" on:click={handleBack} disabled={step === 0}>Voltar</button>
        {#if step < getTotalSteps() - 1}
          <button
            type="button"
            class="primary"
            on:click={handleNext}
            disabled={!canContinue()}
          >
            Proximo
          </button>
        {:else}
          <button
            type="button"
            class="primary"
            on:click={handleSubmit}
            disabled={!canContinue()}
          >
            Enviar
          </button>
        {/if}
      </footer>
    </section>
  </div>
{/if}

<style>
  .overlay {
    position: fixed;
    inset: 0;
    background: rgba(6, 16, 22, 0.72);
    display: grid;
    place-items: center;
    z-index: 50;
    padding: 20px;
  }

  .modal {
    width: min(520px, 96vw);
    border-radius: 14px;
    background: #101c23;
    border: 1px solid #2c3e47;
    color: #e9edef;
    overflow: hidden;
    box-shadow: 0 12px 36px rgba(0, 0, 0, 0.45);
  }

  .modal-header {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    padding: 14px 16px 10px;
    border-bottom: 1px solid #24343d;
  }

  h3 {
    font-size: 16px;
    margin: 0;
  }

  .modal-header p {
    margin-top: 4px;
    color: #98abb5;
    font-size: 12px;
  }

  .close-btn {
    border: none;
    background: transparent;
    color: #98abb5;
    font-size: 24px;
    line-height: 1;
    cursor: pointer;
  }

  .progress {
    height: 4px;
    background: #20323b;
  }

  .progress span {
    display: block;
    height: 100%;
    background: linear-gradient(90deg, #00a884, #3ed9b7);
    transition: width 0.2s ease;
  }

  .content {
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  label {
    font-size: 13px;
    color: #b5c5ce;
  }

  .field-label {
    font-size: 13px;
    color: #b5c5ce;
  }

  input,
  textarea {
    width: 100%;
    border-radius: 8px;
    border: 1px solid #3a4e58;
    background: #17252d;
    color: #e9edef;
    padding: 10px;
    font-size: 14px;
    font-family: inherit;
  }

  textarea {
    resize: vertical;
  }

  .confirm-box {
    border: 1px solid #314953;
    border-radius: 8px;
    background: #16262f;
    padding: 10px;
  }

  .confirm-box p {
    margin-bottom: 8px;
    font-size: 13px;
    color: #b2c3cc;
  }

  .confirm-box button {
    border: none;
    border-radius: 8px;
    padding: 8px 10px;
    font-size: 13px;
    cursor: pointer;
    background: #2a3d47;
    color: #d6e0e4;
  }

  .confirm-box button.active {
    background: #00a884;
    color: #062218;
    font-weight: 600;
  }

  .actions {
    border-top: 1px solid #24343d;
    padding: 12px 16px;
    display: flex;
    justify-content: space-between;
    gap: 8px;
  }

  .ghost,
  .primary {
    border-radius: 8px;
    border: none;
    padding: 9px 14px;
    font-weight: 600;
    cursor: pointer;
  }

  .ghost {
    background: #24343d;
    color: #d6e0e4;
  }

  .primary {
    background: #00a884;
    color: #05281f;
  }

  button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
</style>
