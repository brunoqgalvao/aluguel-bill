<script lang="ts">
  export let whatsappUrl: string

  import { onMount } from 'svelte'

  let visible = false
  onMount(() => {
    visible = true
  })
</script>

<section class="hero" class:visible>
  <div class="hero-bg">
    <div class="glow glow-1"></div>
    <div class="glow glow-2"></div>
    <div class="grid-overlay"></div>
  </div>

  <div class="hero-content">
    <div class="badge">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>
      </svg>
      Funciona direto no WhatsApp
    </div>

    <h1>
      Seu financeiro,
      <br/>
      <span class="gradient-text">leve como deveria ser.</span>
    </h1>

    <p class="subtitle">
      Gerencie clientes, cobranças e recebíveis conversando com a Lev no WhatsApp. Inteligência artificial que entende seu negócio.
    </p>

    <div class="hero-actions">
      <a href={whatsappUrl} target="_blank" rel="noopener" class="btn-primary">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
          <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
        </svg>
        Falar com a Lev
      </a>
      <a href="#funcionalidades" class="btn-secondary">
        Como funciona
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <line x1="12" y1="5" x2="12" y2="19"/>
          <polyline points="19 12 12 19 5 12"/>
        </svg>
      </a>
    </div>

    <div class="social-proof">
      <div class="avatars">
        <div class="avatar" style="background: #7C3AED;">M</div>
        <div class="avatar" style="background: #2563EB;">R</div>
        <div class="avatar" style="background: #16A34A;">A</div>
      </div>
      <span>Empreendedores já usam a Lev no dia a dia</span>
    </div>
  </div>

  <!-- Phone mockup -->
  <div class="phone-wrapper">
    <div class="phone">
      <div class="phone-notch"></div>
      <div class="phone-screen">
        <div class="chat-header">
          <div class="chat-avatar">L</div>
          <div>
            <div class="chat-name">Lev</div>
            <div class="chat-status">online</div>
          </div>
        </div>
        <div class="chat-messages">
          <div class="msg msg-received">
            <p>Oi! Sou a Lev, sua assistente financeira. Como posso te ajudar hoje?</p>
          </div>
          <div class="msg msg-sent">
            <p>Preciso cobrar o João, R$ 1.500 do serviço de março</p>
          </div>
          <div class="msg msg-received">
            <p>Pronto! Enviei a cobrança de <strong>R$ 1.500,00</strong> pro João via WhatsApp com seu PIX. Ele já recebeu.</p>
          </div>
          <div class="msg msg-sent">
            <p>Lista meus recebíveis do mês</p>
          </div>
          <div class="msg msg-received">
            <p><strong>Março 2026:</strong><br/>
            ✅ João — R$ 1.500 (cobrado)<br/>
            ⏳ Maria — R$ 2.800 (vence dia 15)<br/>
            ⏳ Pedro — R$ 950 (vence dia 20)<br/>
            <br/>
            Total: <strong>R$ 5.250,00</strong></p>
          </div>
        </div>
      </div>
    </div>
  </div>
</section>

<style>
  .hero {
    position: relative;
    min-height: 100vh;
    display: grid;
    grid-template-columns: 1fr 1fr;
    align-items: center;
    gap: 4rem;
    max-width: 1200px;
    margin: 0 auto;
    padding: 8rem 2rem 4rem;
    opacity: 0;
    transform: translateY(20px);
    transition: opacity 0.8s ease, transform 0.8s ease;
  }

  .hero.visible {
    opacity: 1;
    transform: translateY(0);
  }

  .hero-bg {
    position: fixed;
    inset: 0;
    pointer-events: none;
    overflow: hidden;
  }

  .glow {
    position: absolute;
    border-radius: 50%;
    filter: blur(120px);
    opacity: 0.15;
  }

  .glow-1 {
    width: 600px;
    height: 600px;
    background: #22C55E;
    top: -200px;
    left: -100px;
  }

  .glow-2 {
    width: 400px;
    height: 400px;
    background: #16A34A;
    bottom: -100px;
    right: -100px;
  }

  .grid-overlay {
    position: absolute;
    inset: 0;
    background-image:
      linear-gradient(rgba(255,255,255,0.02) 1px, transparent 1px),
      linear-gradient(90deg, rgba(255,255,255,0.02) 1px, transparent 1px);
    background-size: 60px 60px;
  }

  .hero-content {
    position: relative;
    z-index: 1;
  }

  .badge {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.4rem 1rem;
    background: rgba(34, 197, 94, 0.1);
    border: 1px solid rgba(34, 197, 94, 0.2);
    border-radius: 100px;
    font-size: 0.8rem;
    font-weight: 500;
    color: #22C55E;
    margin-bottom: 2rem;
  }

  h1 {
    font-size: 3.5rem;
    font-weight: 800;
    line-height: 1.1;
    letter-spacing: -0.03em;
    margin-bottom: 1.5rem;
  }

  .gradient-text {
    background: linear-gradient(135deg, #22C55E, #4ADE80);
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
    background-clip: text;
  }

  .subtitle {
    font-size: 1.15rem;
    line-height: 1.7;
    color: #A1A1AA;
    max-width: 480px;
    margin-bottom: 2.5rem;
  }

  .hero-actions {
    display: flex;
    gap: 1rem;
    margin-bottom: 3rem;
  }

  .btn-primary {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.9rem 2rem;
    background: #22C55E;
    color: #0A0A0A;
    font-weight: 700;
    font-size: 1rem;
    text-decoration: none;
    border-radius: 100px;
    transition: all 0.2s ease;
  }

  .btn-primary:hover {
    background: #16A34A;
    transform: translateY(-2px);
    box-shadow: 0 8px 32px rgba(34, 197, 94, 0.35);
  }

  .btn-secondary {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.9rem 2rem;
    background: transparent;
    color: #A1A1AA;
    font-weight: 600;
    font-size: 1rem;
    text-decoration: none;
    border-radius: 100px;
    border: 1px solid rgba(255, 255, 255, 0.1);
    transition: all 0.2s ease;
  }

  .btn-secondary:hover {
    color: #FAFAFA;
    border-color: rgba(255, 255, 255, 0.2);
    background: rgba(255, 255, 255, 0.03);
  }

  .social-proof {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    font-size: 0.85rem;
    color: #71717A;
  }

  .avatars {
    display: flex;
  }

  .avatar {
    width: 32px;
    height: 32px;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 0.7rem;
    font-weight: 700;
    color: white;
    border: 2px solid #0A0A0A;
    margin-left: -8px;
  }

  .avatar:first-child {
    margin-left: 0;
  }

  /* Phone mockup */
  .phone-wrapper {
    position: relative;
    z-index: 1;
    display: flex;
    justify-content: center;
  }

  .phone {
    width: 300px;
    background: #1A1A1A;
    border-radius: 36px;
    padding: 12px;
    box-shadow:
      0 0 0 1px rgba(255,255,255,0.08),
      0 32px 64px rgba(0,0,0,0.5),
      0 8px 32px rgba(0,0,0,0.3);
    position: relative;
  }

  .phone-notch {
    width: 120px;
    height: 28px;
    background: #0A0A0A;
    border-radius: 0 0 20px 20px;
    margin: 0 auto;
    position: relative;
    z-index: 2;
  }

  .phone-screen {
    background: #111111;
    border-radius: 24px;
    overflow: hidden;
    margin-top: -14px;
  }

  .chat-header {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 1.25rem 1rem 0.75rem;
    background: #1A1A1A;
    border-bottom: 1px solid rgba(255,255,255,0.06);
  }

  .chat-avatar {
    width: 36px;
    height: 36px;
    border-radius: 50%;
    background: linear-gradient(135deg, #22C55E, #16A34A);
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 800;
    font-size: 0.9rem;
    color: white;
  }

  .chat-name {
    font-weight: 600;
    font-size: 0.9rem;
    color: #FAFAFA;
  }

  .chat-status {
    font-size: 0.7rem;
    color: #22C55E;
  }

  .chat-messages {
    padding: 1rem 0.75rem;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    max-height: 380px;
    overflow: hidden;
  }

  .msg {
    max-width: 85%;
    padding: 0.6rem 0.8rem;
    border-radius: 12px;
    font-size: 0.75rem;
    line-height: 1.5;
  }

  .msg p {
    margin: 0;
  }

  .msg-received {
    background: #1E1E1E;
    color: #D4D4D8;
    align-self: flex-start;
    border-bottom-left-radius: 4px;
  }

  .msg-sent {
    background: #005C4B;
    color: #E4E4E7;
    align-self: flex-end;
    border-bottom-right-radius: 4px;
  }

  @media (max-width: 900px) {
    .hero {
      grid-template-columns: 1fr;
      text-align: center;
      padding-top: 7rem;
      gap: 3rem;
    }

    h1 {
      font-size: 2.5rem;
    }

    .subtitle {
      margin-left: auto;
      margin-right: auto;
    }

    .hero-actions {
      justify-content: center;
      flex-wrap: wrap;
    }

    .social-proof {
      justify-content: center;
    }

    .phone {
      width: 260px;
    }

    .chat-messages {
      max-height: 320px;
    }
  }

  @media (max-width: 480px) {
    h1 {
      font-size: 2rem;
    }

    .hero-actions {
      flex-direction: column;
      align-items: center;
    }

    .btn-primary, .btn-secondary {
      width: 100%;
      justify-content: center;
      max-width: 280px;
    }
  }
</style>
