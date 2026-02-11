import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';

export type FlowCategory =
  | 'SIGN_UP'
  | 'SIGN_IN'
  | 'APPOINTMENT_BOOKING'
  | 'LEAD_GENERATION'
  | 'CONTACT_US'
  | 'CUSTOMER_SUPPORT'
  | 'SURVEY'
  | 'OTHER';

interface MetaFlowsConfig {
  accessToken: string;
  wabaId: string;
  graphApiVersion: string;
  graphBaseUrl: string;
}

interface CreateFlowInput {
  name: string;
  categories: FlowCategory[];
  endpointUri?: string;
  cloneFlowId?: string;
}

interface CreateFlowResponse {
  id: string;
}

interface PublishFlowResponse {
  success: boolean;
}

interface UploadFlowJsonResponse {
  success?: boolean;
  validation_errors?: Array<{
    error?: string;
    error_type?: string;
    message?: string;
    line_start?: number;
    line_end?: number;
    column_start?: number;
    column_end?: number;
  }>;
  [key: string]: unknown;
}

export interface ProvisionFlowInput {
  name: string;
  categories: FlowCategory[];
  flowJsonPath?: string;
  publish?: boolean;
  endpointUri?: string;
  cloneFlowId?: string;
}

export interface ProvisionFlowResult {
  flowId: string;
  uploaded: boolean;
  published: boolean;
  uploadResponse?: UploadFlowJsonResponse;
}

export async function createFlowDraft(input: CreateFlowInput): Promise<CreateFlowResponse> {
  const config = getConfig();

  const form = new FormData();
  form.append('name', input.name);
  form.append('categories', JSON.stringify(input.categories));

  if (input.endpointUri) {
    form.append('endpoint_uri', input.endpointUri);
  }

  if (input.cloneFlowId) {
    form.append('clone_flow_id', input.cloneFlowId);
  }

  return graphRequest<CreateFlowResponse>(config, `${config.wabaId}/flows`, {
    method: 'POST',
    body: form,
  });
}

export async function uploadFlowJson(flowId: string, flowJsonPath: string): Promise<UploadFlowJsonResponse> {
  const config = getConfig();
  const rawJson = await readFile(flowJsonPath, 'utf8');

  // Fail fast with a clear error before calling Graph API.
  JSON.parse(rawJson);

  const file = new Blob([rawJson], { type: 'application/json' });
  const form = new FormData();
  form.append('name', 'flow.json');
  form.append('asset_type', 'FLOW_JSON');
  form.append('file', file, 'flow.json');

  return graphRequest<UploadFlowJsonResponse>(config, `${flowId}/assets`, {
    method: 'POST',
    body: form,
  });
}

export async function publishFlow(flowId: string): Promise<PublishFlowResponse> {
  const config = getConfig();

  return graphRequest<PublishFlowResponse>(config, `${flowId}/publish`, {
    method: 'POST',
  });
}

export async function provisionFlow(input: ProvisionFlowInput): Promise<ProvisionFlowResult> {
  const created = await createFlowDraft({
    name: input.name,
    categories: input.categories,
    endpointUri: input.endpointUri,
    cloneFlowId: input.cloneFlowId,
  });

  let uploaded = false;
  let published = false;
  let uploadResponse: UploadFlowJsonResponse | undefined;

  if (input.flowJsonPath) {
    uploadResponse = await uploadFlowJson(created.id, input.flowJsonPath);
    uploaded = true;
  }

  if (input.publish) {
    if (!uploaded) {
      throw new Error('Cannot publish without uploading Flow JSON. Provide --flow-json first.');
    }

    const response = await publishFlow(created.id);
    published = response.success === true;
  }

  return {
    flowId: created.id,
    uploaded,
    published,
    uploadResponse,
  };
}

function getConfig(): MetaFlowsConfig {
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

  return {
    accessToken,
    wabaId,
    graphApiVersion,
    graphBaseUrl,
  };
}

async function graphRequest<T>(
  config: MetaFlowsConfig,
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

  const bodyText = await response.text();
  const json = tryParseJson(bodyText);

  if (!response.ok) {
    const errorMessage = extractGraphError(json) || bodyText || 'Unknown Graph API error';
    throw new Error(`Graph API request failed [${response.status}] ${errorMessage}`);
  }

  if (!json) {
    throw new Error(`Graph API returned non-JSON response for ${path}`);
  }

  return json as T;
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

  const maybeError = (payload as Record<string, unknown>).error;
  if (!maybeError || typeof maybeError !== 'object') {
    return null;
  }

  const message = (maybeError as Record<string, unknown>).message;
  return typeof message === 'string' ? message : null;
}
