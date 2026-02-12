<script lang="ts">
  import { onMount } from 'svelte'

  let visible = false

  onMount(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) visible = true
      },
      { threshold: 0.2 }
    )
    const el = document.getElementById('funcionalidades')
    if (el) observer.observe(el)
    return () => observer.disconnect()
  })

  const features = [
    {
      icon: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
      title: 'Cadastro de clientes',
      description: 'Adicione clientes conversando. Nome, telefone, CPF — a Lev organiza tudo pra você.',
    },
    {
      icon: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>`,
      title: 'Cobranças por WhatsApp',
      description: 'Envie cobranças com PIX direto pelo WhatsApp. Seu cliente recebe, paga, e você acompanha.',
    },
    {
      icon: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.21 15.89A10 10 0 1 1 8 2.83"/><path d="M22 12A10 10 0 0 0 12 2v10z"/></svg>`,
      title: 'Controle de recebíveis',
      description: 'Veja o que está pra receber, o que venceu e o que já entrou. Tudo organizado por mês.',
    },
    {
      icon: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a10 10 0 1 0 10 10H12V2z"/><path d="M20.66 15.67a10 10 0 0 1-13.33 0"/><circle cx="12" cy="12" r="3"/></svg>`,
      title: 'IA que entende contexto',
      description: 'Diga "cobra o João" e a Lev sabe quem é o João, quanto ele deve, e manda a cobrança.',
    },
    {
      icon: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="4" width="22" height="16" rx="2" ry="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg>`,
      title: 'PIX integrado',
      description: 'Configure sua chave PIX uma vez. Todas as cobranças já vão com os dados de pagamento.',
    },
    {
      icon: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>`,
      title: 'Tudo pelo WhatsApp',
      description: 'Sem app pra baixar, sem login, sem dashboard. Conversa com a Lev como conversa com qualquer pessoa.',
    },
  ]
</script>

<section id="funcionalidades" class:visible>
  <div class="features-inner">
    <div class="section-header">
      <span class="section-label">Funcionalidades</span>
      <h2>Tudo que você precisa,<br/><span class="gradient-text">numa conversa.</span></h2>
      <p>Sem planilhas, sem sistemas complicados. Fale com a Lev e resolva.</p>
    </div>

    <div class="features-grid">
      {#each features as feature, i}
        <div class="feature-card" style="animation-delay: {i * 0.1}s">
          <div class="feature-icon">
            {@html feature.icon}
          </div>
          <h3>{feature.title}</h3>
          <p>{feature.description}</p>
        </div>
      {/each}
    </div>
  </div>
</section>

<style>
  section {
    padding: 8rem 2rem;
    max-width: 1200px;
    margin: 0 auto;
    position: relative;
    opacity: 0;
    transform: translateY(30px);
    transition: opacity 0.8s ease, transform 0.8s ease;
  }

  section.visible {
    opacity: 1;
    transform: translateY(0);
  }

  .section-header {
    text-align: center;
    margin-bottom: 5rem;
  }

  .section-label {
    display: inline-block;
    font-size: 0.8rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    color: #22C55E;
    margin-bottom: 1rem;
  }

  h2 {
    font-size: 2.75rem;
    font-weight: 800;
    letter-spacing: -0.03em;
    line-height: 1.15;
    margin-bottom: 1rem;
  }

  .gradient-text {
    background: linear-gradient(135deg, #22C55E, #4ADE80);
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
    background-clip: text;
  }

  .section-header p {
    font-size: 1.1rem;
    color: #71717A;
  }

  .features-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 1.5rem;
  }

  .feature-card {
    padding: 2rem;
    background: rgba(255, 255, 255, 0.02);
    border: 1px solid rgba(255, 255, 255, 0.06);
    border-radius: 20px;
    transition: all 0.3s ease;
  }

  section.visible .feature-card {
    animation: fadeInUp 0.6s ease forwards;
    opacity: 0;
  }

  .feature-card:hover {
    background: rgba(255, 255, 255, 0.04);
    border-color: rgba(34, 197, 94, 0.2);
    transform: translateY(-4px);
    box-shadow: 0 16px 48px rgba(0, 0, 0, 0.2);
  }

  .feature-icon {
    width: 48px;
    height: 48px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(34, 197, 94, 0.1);
    border-radius: 12px;
    color: #22C55E;
    margin-bottom: 1.25rem;
  }

  h3 {
    font-size: 1.1rem;
    font-weight: 700;
    margin-bottom: 0.5rem;
    letter-spacing: -0.01em;
  }

  .feature-card p {
    font-size: 0.9rem;
    line-height: 1.6;
    color: #A1A1AA;
  }

  @keyframes fadeInUp {
    from {
      opacity: 0;
      transform: translateY(20px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  @media (max-width: 900px) {
    .features-grid {
      grid-template-columns: repeat(2, 1fr);
    }

    h2 {
      font-size: 2rem;
    }
  }

  @media (max-width: 600px) {
    section {
      padding: 5rem 1.25rem;
    }

    .features-grid {
      grid-template-columns: 1fr;
    }

    .section-header {
      margin-bottom: 3rem;
    }
  }
</style>
