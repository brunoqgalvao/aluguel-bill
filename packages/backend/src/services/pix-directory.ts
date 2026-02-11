export type PixDirectoryProvider = 'none' | 'mock' | 'http';

export interface PixDirectoryLookupResult {
  status: 'found' | 'not_found' | 'unavailable';
  provider: PixDirectoryProvider;
  key: string;
  holderName?: string;
  holderTaxId?: string;
  pspName?: string;
  reason?: string;
  raw?: unknown;
}

interface HttpLookupPayload {
  [key: string]: unknown;
}

const DEFAULT_TIMEOUT_MS = 8000;

export async function lookupPixDirectory(rawKey: string): Promise<PixDirectoryLookupResult> {
  const key = normalizePixKey(rawKey);
  const provider = getProvider();

  if (!key) {
    return {
      status: 'not_found',
      provider,
      key: '',
      reason: 'empty_key',
    };
  }

  if (provider === 'none') {
    return {
      status: 'unavailable',
      provider,
      key,
      reason: 'provider_not_configured',
    };
  }

  if (provider === 'mock') {
    return lookupWithMock(key);
  }

  return lookupWithHttp(key);
}

function getProvider(): PixDirectoryProvider {
  const value = (process.env.PIX_DIRECTORY_PROVIDER || 'none').trim().toLowerCase();
  if (value === 'http' || value === 'mock') {
    return value;
  }
  return 'none';
}

function normalizePixKey(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return '';
  }

  if (trimmed.includes('@')) {
    return trimmed.toLowerCase();
  }

  return trimmed.replace(/\s+/g, '');
}

function lookupWithMock(key: string): PixDirectoryLookupResult {
  if (key.toLowerCase().includes('naoexiste') || key.toLowerCase().includes('notfound')) {
    return {
      status: 'not_found',
      provider: 'mock',
      key,
      reason: 'mock_not_found',
    };
  }

  return {
    status: 'found',
    provider: 'mock',
    key,
    holderName: process.env.PIX_DIRECTORY_MOCK_HOLDER_NAME || 'Titular Mock CarCap',
    holderTaxId: process.env.PIX_DIRECTORY_MOCK_HOLDER_TAX_ID || '***123456**',
    pspName: process.env.PIX_DIRECTORY_MOCK_PSP_NAME || 'PSP Mock',
  };
}

async function lookupWithHttp(key: string): Promise<PixDirectoryLookupResult> {
  const url = (process.env.PIX_DIRECTORY_HTTP_URL || '').trim();
  if (!url) {
    return {
      status: 'unavailable',
      provider: 'http',
      key,
      reason: 'missing_http_url',
    };
  }

  const method = ((process.env.PIX_DIRECTORY_HTTP_METHOD || 'GET').trim().toUpperCase() === 'POST'
    ? 'POST'
    : 'GET') as 'GET' | 'POST';
  const timeoutMs = parseInt(process.env.PIX_DIRECTORY_HTTP_TIMEOUT_MS || '', 10) || DEFAULT_TIMEOUT_MS;

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  const authToken = (process.env.PIX_DIRECTORY_HTTP_AUTH_TOKEN || '').trim();
  const authHeader = (process.env.PIX_DIRECTORY_HTTP_AUTH_HEADER || 'Authorization').trim();
  if (authToken) {
    headers[authHeader] = authToken.startsWith('Bearer ') ? authToken : `Bearer ${authToken}`;
  }

  const requestUrl = method === 'GET' ? buildGetUrl(url, key) : url;

  try {
    const response = await fetch(requestUrl, {
      method,
      headers: {
        ...headers,
        ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(method === 'POST' ? { body: JSON.stringify({ key, pixKey: key }) } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (response.status === 404) {
      return {
        status: 'not_found',
        provider: 'http',
        key,
        reason: 'http_404',
      };
    }

    const rawText = await response.text();
    const parsed = tryParseJson(rawText);

    if (!response.ok) {
      return {
        status: 'unavailable',
        provider: 'http',
        key,
        reason: `http_${response.status}`,
        raw: parsed ?? rawText,
      };
    }

    const payload = toObject(parsed);
    if (!payload) {
      return {
        status: 'not_found',
        provider: 'http',
        key,
        reason: 'empty_payload',
      };
    }

    const normalized = normalizeHttpPayload(payload);
    if (!normalized.found) {
      return {
        status: 'not_found',
        provider: 'http',
        key,
        reason: 'not_found_payload',
        raw: payload,
      };
    }

    return {
      status: 'found',
      provider: 'http',
      key,
      holderName: normalized.holderName,
      holderTaxId: normalized.holderTaxId,
      pspName: normalized.pspName,
      raw: payload,
    };
  } catch (error) {
    return {
      status: 'unavailable',
      provider: 'http',
      key,
      reason: error instanceof Error ? error.message : 'unknown_error',
    };
  }
}

function buildGetUrl(baseUrl: string, key: string): string {
  const separator = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${separator}key=${encodeURIComponent(key)}`;
}

function tryParseJson(value: string): unknown | null {
  if (!value) {
    return null;
  }

  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function toObject(value: unknown): HttpLookupPayload | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  return value as HttpLookupPayload;
}

function normalizeHttpPayload(payload: HttpLookupPayload): {
  found: boolean;
  holderName?: string;
  holderTaxId?: string;
  pspName?: string;
} {
  const explicitFound = readBoolean(payload, ['found', 'exists', 'isValid']);
  const explicitNotFound = readBoolean(payload, ['notFound']) === true;
  if (explicitNotFound) {
    return { found: false };
  }

  const owner = readObject(payload, ['owner', 'titular', 'holder']);
  const bank = readObject(payload, ['bank', 'psp', 'ispb']);

  const holderName = firstString([payload, owner], [
    'holderName',
    'ownerName',
    'receiverName',
    'nome',
    'name',
  ]);
  const holderTaxId = firstString([payload, owner], [
    'holderTaxId',
    'ownerTaxId',
    'taxId',
    'cpfCnpj',
    'document',
    'cpf',
    'cnpj',
  ]);
  const pspName = firstString([payload, bank], [
    'pspName',
    'bankName',
    'participantName',
    'instituicao',
    'name',
  ]);

  const inferredFound = Boolean(holderName || holderTaxId || pspName);

  return {
    found: explicitFound ?? inferredFound,
    holderName,
    holderTaxId,
    pspName,
  };
}

function readBoolean(payload: HttpLookupPayload, keys: string[]): boolean | null {
  for (const key of keys) {
    const value = payload[key];
    if (typeof value === 'boolean') {
      return value;
    }
    if (typeof value === 'string') {
      const normalized = value.trim().toLowerCase();
      if (normalized === 'true') {
        return true;
      }
      if (normalized === 'false') {
        return false;
      }
    }
  }
  return null;
}

function readObject(payload: HttpLookupPayload, keys: string[]): HttpLookupPayload | null {
  for (const key of keys) {
    const value = payload[key];
    if (value && typeof value === 'object') {
      return value as HttpLookupPayload;
    }
  }
  return null;
}

function firstString(payloads: Array<HttpLookupPayload | null>, keys: string[]): string | undefined {
  for (const payload of payloads) {
    if (!payload) {
      continue;
    }

    for (const key of keys) {
      const value = payload[key];
      if (typeof value === 'string' && value.trim()) {
        return value.trim();
      }
    }
  }

  return undefined;
}
