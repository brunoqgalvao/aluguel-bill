<script lang="ts">
  import Hero from './lib/Hero.svelte'
  import Features from './lib/Features.svelte'
  import Cta from './lib/Cta.svelte'
  import Footer from './lib/Footer.svelte'

  const WHATSAPP_URL = 'https://wa.me/5511939041011?text=Oi%20Lev!'
</script>

<main>
  <nav>
    <div class="nav-inner">
      <div class="logo">
        <svg width="36" height="36" viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <linearGradient id="navGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" style="stop-color:#22C55E"/>
              <stop offset="100%" style="stop-color:#16A34A"/>
            </linearGradient>
          </defs>
          <rect width="512" height="512" rx="96" ry="96" fill="url(#navGrad)"/>
          <text x="256" y="340" font-family="Inter, Arial, sans-serif" font-size="160" font-weight="800" fill="#FFFFFF" text-anchor="middle" letter-spacing="8">LEV</text>
        </svg>
        <span class="logo-text">lev</span>
      </div>
      <a href={WHATSAPP_URL} target="_blank" rel="noopener" class="nav-cta">
        Começar agora
      </a>
    </div>
  </nav>

  <Hero whatsappUrl={WHATSAPP_URL} />
  <Features />
  <Cta whatsappUrl={WHATSAPP_URL} />
  <Footer />
</main>

<style>
  :global(*) {
    margin: 0;
    padding: 0;
    box-sizing: border-box;
  }

  :global(html) {
    scroll-behavior: smooth;
  }

  :global(body) {
    font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    background: #0A0A0A;
    color: #FAFAFA;
    -webkit-font-smoothing: antialiased;
    -moz-osx-font-smoothing: grayscale;
    overflow-x: hidden;
  }

  main {
    min-height: 100vh;
  }

  nav {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    z-index: 100;
    padding: 1rem 2rem;
    background: rgba(10, 10, 10, 0.8);
    backdrop-filter: blur(20px);
    border-bottom: 1px solid rgba(255, 255, 255, 0.06);
  }

  .nav-inner {
    max-width: 1200px;
    margin: 0 auto;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }

  .logo {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }

  .logo-text {
    font-size: 1.5rem;
    font-weight: 800;
    letter-spacing: -0.02em;
    color: #FAFAFA;
  }

  .nav-cta {
    display: inline-flex;
    align-items: center;
    padding: 0.6rem 1.5rem;
    background: #22C55E;
    color: #0A0A0A;
    font-weight: 600;
    font-size: 0.875rem;
    text-decoration: none;
    border-radius: 100px;
    transition: all 0.2s ease;
  }

  .nav-cta:hover {
    background: #16A34A;
    transform: translateY(-1px);
    box-shadow: 0 4px 24px rgba(34, 197, 94, 0.3);
  }

  @media (max-width: 640px) {
    nav {
      padding: 0.75rem 1rem;
    }

    .nav-cta {
      padding: 0.5rem 1rem;
      font-size: 0.8rem;
    }
  }
</style>
