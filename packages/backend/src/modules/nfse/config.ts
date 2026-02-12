type FlowMode = 'draft' | 'published';

const NFSE_MODULE_ENABLED = process.env.NFSE_MODULE_ENABLED === 'true';

export const nfseConfig = {
  enabled: NFSE_MODULE_ENABLED,
  apiBaseUrl: process.env.NFSE_API_BASE_URL || '',
  apiKey: process.env.NFSE_API_KEY || '',
  certEncryptionKey: process.env.NFSE_CERT_ENCRYPTION_KEY || '',
  certificateFlowId: process.env.NFSE_CERT_WHATSAPP_FLOW_ID || '',
  certificateFlowMode: (process.env.NFSE_CERT_WHATSAPP_FLOW_MODE === 'draft' ? 'draft' : 'published') as FlowMode,
  issueFlowId: process.env.NFSE_ISSUE_WHATSAPP_FLOW_ID || '',
  issueFlowMode: (process.env.NFSE_ISSUE_WHATSAPP_FLOW_MODE === 'draft' ? 'draft' : 'published') as FlowMode,
};

export function assertNfseModuleEnabled(): void {
  if (!nfseConfig.enabled) {
    throw new Error('NFSE_MODULE_ENABLED=false');
  }
}

export function assertNfseApiConfigured(): void {
  if (!nfseConfig.apiBaseUrl) {
    throw new Error('NFSE_API_BASE_URL is not set');
  }

  if (!nfseConfig.apiKey) {
    throw new Error('NFSE_API_KEY is not set');
  }
}

export function assertNfseEncryptionConfigured(): void {
  if (!nfseConfig.certEncryptionKey) {
    throw new Error('NFSE_CERT_ENCRYPTION_KEY is not set');
  }
}
