<script lang="ts">
  const year = new Date().getFullYear()
</script>

<footer>
  <div class="footer-inner">
    <div class="footer-brand">
      <svg width="28" height="28" viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="footerGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" style="stop-color:#22C55E"/>
            <stop offset="100%" style="stop-color:#16A34A"/>
          </linearGradient>
        </defs>
        <rect width="512" height="512" rx="96" ry="96" fill="url(#footerGrad)"/>
        <text x="256" y="340" font-family="Inter, Arial, sans-serif" font-size="160" font-weight="800" fill="#FFFFFF" text-anchor="middle" letter-spacing="8">LEV</text>
      </svg>
      <span>lev</span>
    </div>
    <p>&copy; {year} Lev. Financeiro leve.</p>
  </div>
</footer>

<style>
  footer {
    border-top: 1px solid rgba(255, 255, 255, 0.06);
    padding: 2.5rem 2rem;
  }

  .footer-inner {
    max-width: 1200px;
    margin: 0 auto;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }

  .footer-brand {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    font-weight: 800;
    font-size: 1.15rem;
    color: #FAFAFA;
  }

  p {
    font-size: 0.85rem;
    color: #52525B;
  }

  @media (max-width: 480px) {
    .footer-inner {
      flex-direction: column;
      gap: 1rem;
      text-align: center;
    }
  }
</style>
