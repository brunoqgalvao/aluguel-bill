<script lang="ts">
  export let whatsappUrl: string

  import { onMount } from 'svelte'

  let visible = false

  onMount(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) visible = true
      },
      { threshold: 0.3 }
    )
    const el = document.querySelector('.cta-section')
    if (el) observer.observe(el)
    return () => observer.disconnect()
  })
</script>

<section class="cta-section" class:visible>
  <div class="cta-glow"></div>
  <div class="cta-content">
    <h2>Pronto pra deixar<br/>seu financeiro <span class="gradient-text">mais leve?</span></h2>
    <p>Manda um oi pra Lev. Em 2 minutos você já tá usando.</p>
    <a href={whatsappUrl} target="_blank" rel="noopener" class="btn-cta">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
        <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
      </svg>
      Falar com a Lev no WhatsApp
    </a>
  </div>
</section>

<style>
  .cta-section {
    padding: 6rem 2rem;
    margin: 4rem auto;
    max-width: 1200px;
    position: relative;
    opacity: 0;
    transform: translateY(30px);
    transition: opacity 0.8s ease, transform 0.8s ease;
  }

  .cta-section.visible {
    opacity: 1;
    transform: translateY(0);
  }

  .cta-content {
    position: relative;
    text-align: center;
    padding: 5rem 2rem;
    background: rgba(255, 255, 255, 0.02);
    border: 1px solid rgba(255, 255, 255, 0.06);
    border-radius: 32px;
    overflow: hidden;
  }

  .cta-glow {
    position: absolute;
    width: 400px;
    height: 400px;
    background: radial-gradient(circle, rgba(34, 197, 94, 0.15), transparent 70%);
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    pointer-events: none;
  }

  h2 {
    font-size: 2.75rem;
    font-weight: 800;
    letter-spacing: -0.03em;
    line-height: 1.15;
    margin-bottom: 1rem;
    position: relative;
  }

  .gradient-text {
    background: linear-gradient(135deg, #22C55E, #4ADE80);
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
    background-clip: text;
  }

  p {
    font-size: 1.15rem;
    color: #71717A;
    margin-bottom: 2.5rem;
    position: relative;
  }

  .btn-cta {
    display: inline-flex;
    align-items: center;
    gap: 0.75rem;
    padding: 1rem 2.5rem;
    background: #22C55E;
    color: #0A0A0A;
    font-weight: 700;
    font-size: 1.1rem;
    text-decoration: none;
    border-radius: 100px;
    transition: all 0.2s ease;
    position: relative;
  }

  .btn-cta:hover {
    background: #16A34A;
    transform: translateY(-2px);
    box-shadow: 0 8px 40px rgba(34, 197, 94, 0.4);
  }

  @media (max-width: 640px) {
    .cta-content {
      padding: 3rem 1.5rem;
    }

    h2 {
      font-size: 2rem;
    }

    .btn-cta {
      font-size: 1rem;
      padding: 0.9rem 2rem;
    }
  }
</style>
