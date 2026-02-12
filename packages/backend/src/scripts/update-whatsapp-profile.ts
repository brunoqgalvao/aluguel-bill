import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { BRAND } from '../content/brand.js';

/**
 * Updates the WhatsApp Business profile (about text + profile picture).
 *
 * Usage:
 *   pnpm --filter backend whatsapp:profile:update
 *   pnpm --filter backend whatsapp:profile:update -- --photo path/to/logo.png
 *   pnpm --filter backend whatsapp:profile:update -- --about "Custom about text"
 */

async function main() {
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const accessToken = process.env.META_GRAPH_ACCESS_TOKEN;
  const graphApiVersion = process.env.META_GRAPH_API_VERSION || 'v23.0';
  const graphBaseUrl = process.env.META_GRAPH_BASE_URL || 'https://graph.facebook.com';

  if (!phoneNumberId) {
    throw new Error('WHATSAPP_PHONE_NUMBER_ID is not set.');
  }
  if (!accessToken) {
    throw new Error('META_GRAPH_ACCESS_TOKEN is not set.');
  }

  const args = parseArgs(process.argv.slice(2));
  const aboutText = args.about || `${BRAND.name} — ${BRAND.description}`;
  const photoPath = args.photo;

  // 1. Update profile about/description
  console.log(`[Profile] Updating about text: "${aboutText}"`);
  const profileUrl = `${graphBaseUrl}/${graphApiVersion}/${phoneNumberId}/whatsapp_business_profile`;
  const profileRes = await fetch(profileUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      about: aboutText,
      description: BRAND.description,
      vertical: 'FINANCIAL_SERVICES',
    }),
  });

  if (!profileRes.ok) {
    const body = await profileRes.text();
    console.error(`[Profile] Failed to update about [${profileRes.status}]: ${body}`);
  } else {
    console.log('[Profile] About text updated.');
  }

  // 2. Upload profile photo (if provided)
  if (photoPath) {
    const absolutePath = resolve(process.cwd(), photoPath);
    console.log(`[Profile] Uploading profile photo: ${absolutePath}`);

    const imageBuffer = await readFile(absolutePath);
    const blob = new Blob([imageBuffer], { type: 'image/png' });
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('file', blob, 'profile.png');

    const photoUrl = `${graphBaseUrl}/${graphApiVersion}/${phoneNumberId}/whatsapp_business_profile/photo`;
    const photoRes = await fetch(photoUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      body: form,
    });

    if (!photoRes.ok) {
      const body = await photoRes.text();
      console.error(`[Profile] Failed to upload photo [${photoRes.status}]: ${body}`);
    } else {
      console.log('[Profile] Profile photo updated.');
    }
  } else {
    console.log('[Profile] No --photo provided, skipping photo upload.');
    console.log(`[Profile] Tip: pnpm --filter backend whatsapp:profile:update -- --photo src/content/logos/lev-logo-v7.png`);
  }

  console.log('[Profile] Done.');
}

function parseArgs(argv: string[]): { about?: string; photo?: string } {
  const result: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--about' && argv[i + 1]) {
      result.about = argv[++i];
    }
    if (argv[i] === '--photo' && argv[i + 1]) {
      result.photo = argv[++i];
    }
  }
  return result;
}

main().catch((error) => {
  console.error('[Profile] Failed:', error instanceof Error ? error.message : String(error));
  process.exit(1);
});
