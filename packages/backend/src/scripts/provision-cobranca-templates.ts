import 'dotenv/config';

interface TemplateComponent {
  type: 'BODY';
  text: string;
  example?: {
    body_text: string[][];
  };
}

interface TemplateDefinition {
  name: string;
  language: 'pt_BR';
  category: 'UTILITY';
  components: TemplateComponent[];
}

interface GraphTemplate {
  id?: string;
  name?: string;
  language?: string;
  status?: string;
  category?: string;
}

const TEMPLATE_DEFINITIONS: TemplateDefinition[] = [
  {
    name: process.env.COBRANCA_TEMPLATE_NAME || 'cobranca_lembrete',
    language: 'pt_BR',
    category: 'UTILITY',
    components: [
      {
        type: 'BODY',
        text: 'Oi {{1}}, tudo bem?\n\nEste e um lembrete amigavel enviado por {{2}} sobre um pagamento em aberto.\n\nO valor total devido e {{3}} e se refere a "{{4}}".\n\nA data de vencimento combinada e {{5}}.\n\nSe voce ja realizou o pagamento, por favor desconsidere esta mensagem. Em caso de duvida, responda este WhatsApp.',
        example: {
          body_text: [['Cliente Exemplo', 'Lev', 'R$ 1.500,00', 'Parcela mensal', '15/03/2026']],
        },
      },
    ],
  },
  {
    name: process.env.COBRANCA_PIX_TEMPLATE_NAME || 'cobranca_pix',
    language: 'pt_BR',
    category: 'UTILITY',
    components: [
      {
        type: 'BODY',
        text: 'Oi {{1}}, tudo bem?\n\n{{2}} esta enviando uma cobranca referente a "{{4}}".\n\nO valor desta cobranca e {{3}} e o vencimento e {{5}}.\n\nPara facilitar o pagamento agora, use o codigo PIX copia e cola abaixo:\n{{6}}\n\nSe voce ja efetuou o pagamento, pode ignorar esta mensagem.',
        example: {
          body_text: [[
            'Cliente Exemplo',
            'Lev',
            'R$ 1.500,00',
            'Parcela mensal',
            '15/03/2026',
            '00020126360014BR.GOV.BCB.PIX0114example@example.com',
          ]],
        },
      },
    ],
  },
];

async function main() {
  const config = getConfig();
  const args = parseArgs(process.argv.slice(2));

  console.log(`[Templates] WABA: ${config.wabaId}`);
  console.log(`[Templates] Graph: ${config.graphBaseUrl}/${config.graphApiVersion}`);

  for (const template of TEMPLATE_DEFINITIONS) {
    await ensureTemplate(config, template, args.force);
  }

  console.log('[Templates] Done');
}

function getConfig(): {
  accessToken: string;
  wabaId: string;
  graphApiVersion: string;
  graphBaseUrl: string;
} {
  const accessToken = process.env.META_GRAPH_ACCESS_TOKEN;
  const wabaId = process.env.WHATSAPP_BUSINESS_ACCOUNT_ID;
  const graphApiVersion = process.env.META_GRAPH_API_VERSION || 'v23.0';
  const graphBaseUrl = process.env.META_GRAPH_BASE_URL || 'https://graph.facebook.com';

  if (!accessToken) {
    throw new Error('META_GRAPH_ACCESS_TOKEN is not set.');
  }
  if (!wabaId) {
    throw new Error('WHATSAPP_BUSINESS_ACCOUNT_ID is not set.');
  }

  return { accessToken, wabaId, graphApiVersion, graphBaseUrl };
}

function parseArgs(argv: string[]): { force: boolean } {
  return {
    force: argv.includes('--force'),
  };
}

async function ensureTemplate(
  config: { accessToken: string; wabaId: string; graphApiVersion: string; graphBaseUrl: string },
  template: TemplateDefinition,
  force: boolean
): Promise<void> {
  const existing = await listTemplatesByName(config, template.name);
  const exactMatches = existing.filter((item) => item.language === template.language);

  if (exactMatches.length > 0 && !force) {
    for (const item of exactMatches) {
      console.log(
        `[Templates] Exists: ${template.name} (${item.language}) status=${item.status ?? 'unknown'} category=${item.category ?? 'unknown'}`
      );
    }
    return;
  }

  console.log(`[Templates] Creating: ${template.name} (${template.language})`);
  const created = await createTemplate(config, template);
  console.log(
    `[Templates] Created: ${template.name} id=${String(created.id ?? 'n/a')} status=${String(created.status ?? 'unknown')}`
  );
}

async function listTemplatesByName(
  config: { accessToken: string; wabaId: string; graphApiVersion: string; graphBaseUrl: string },
  name: string
): Promise<GraphTemplate[]> {
  const path = `${config.wabaId}/message_templates?name=${encodeURIComponent(name)}`;
  const response = await graphRequest<{ data?: GraphTemplate[] }>(config, path, {
    method: 'GET',
  });

  return response.data ?? [];
}

async function createTemplate(
  config: { accessToken: string; wabaId: string; graphApiVersion: string; graphBaseUrl: string },
  template: TemplateDefinition
): Promise<GraphTemplate> {
  return graphRequest<GraphTemplate>(config, `${config.wabaId}/message_templates`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: template.name,
      language: template.language,
      category: template.category,
      allow_category_change: true,
      components: template.components,
    }),
  });
}

async function graphRequest<T>(
  config: { accessToken: string; wabaId: string; graphApiVersion: string; graphBaseUrl: string },
  path: string,
  init: RequestInit
): Promise<T> {
  const url = `${config.graphBaseUrl}/${config.graphApiVersion}/${path}`;
  const response = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${config.accessToken}`,
      ...(init.headers ?? {}),
    },
  });

  const raw = await response.text();
  const parsed = tryParseJson(raw);

  if (!response.ok) {
    const message = extractGraphError(parsed) || raw || 'Unknown Graph API error';
    throw new Error(`Graph API request failed [${response.status}] ${message}`);
  }

  if (!parsed) {
    throw new Error('Graph API returned non-JSON response.');
  }

  return parsed as T;
}

function tryParseJson(payload: string): unknown | null {
  if (!payload) {
    return null;
  }
  try {
    return JSON.parse(payload);
  } catch {
    return null;
  }
}

function extractGraphError(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') {
    return null;
  }
  const errorRecord = (payload as Record<string, unknown>).error;
  if (!errorRecord || typeof errorRecord !== 'object') {
    return null;
  }

  const message = (errorRecord as Record<string, unknown>).message;
  return typeof message === 'string' ? message : null;
}

main().catch((error) => {
  console.error('[Templates] Failed:', error instanceof Error ? error.message : String(error));
  process.exit(1);
});
