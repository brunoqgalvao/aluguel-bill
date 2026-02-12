import Anthropic from '@anthropic-ai/sdk';
import { nfseConfig } from '../../modules/nfse/config.js';

export const FINANCIAL_MUTATION_TOOL_NAMES = new Set([
  'create_client',
  'update_client',
  'create_contract',
  'create_contract_installments',
  'cancel_contract_series',
  'create_receivable',
  'create_recurring_receivables',
  'update_receivable',
  'create_payable',
  'update_payable',
  'send_payable_reminder',
  'create_cobranca',
  'nfse_upload_certificate',
  'nfse_issue_invoice',
  'nfse_cancel_invoice',
  'nfse_send_certificate_flow',
  'nfse_send_issue_flow',
]);

const BASE_FINANCIAL_TOOLS: Anthropic.Tool[] = [
  // --- Clients ---
  {
    name: 'create_client',
    description: 'Cria um novo cliente. Politica flow-first: prefira fluxo nativo; use direto apenas se usuario pedir explicitamente "sem flow" ou "faz direto".',
    input_schema: {
      type: 'object' as const,
      properties: {
        name: { type: 'string', description: 'Nome do cliente' },
        phone: { type: 'string', description: 'Telefone do cliente (opcional)' },
        email: { type: 'string', description: 'Email do cliente (opcional)' },
        cpf_cnpj: { type: 'string', description: 'CPF ou CNPJ do cliente (opcional)' },
      },
      required: ['name'],
    },
  },
  {
    name: 'list_clients',
    description: 'Lista todos os clientes do usuario.',
    input_schema: {
      type: 'object' as const,
      properties: {
        search: { type: 'string', description: 'Buscar cliente por nome (opcional)' },
      },
    },
  },
  {
    name: 'get_client',
    description: 'Busca um cliente especifico pelo ID.',
    input_schema: {
      type: 'object' as const,
      properties: {
        client_id: { type: 'string', description: 'UUID do cliente' },
      },
      required: ['client_id'],
    },
  },
  {
    name: 'update_client',
    description: 'Atualiza dados de um cliente (telefone, email, CPF/CNPJ, nome, observacoes). Para identificar o cliente use client_id; se nao tiver, pode usar client_name. Se houver apenas 1 cliente cadastrado, e permitido omitir identificador.',
    input_schema: {
      type: 'object' as const,
      properties: {
        client_id: { type: 'string', description: 'UUID do cliente (opcional se client_name fornecido ou existir apenas 1 cliente)' },
        client_name: { type: 'string', description: 'Nome do cliente para buscar (opcional)' },
        name: { type: 'string', description: 'Novo nome do cliente (opcional)' },
        phone: { type: 'string', description: 'Telefone do cliente (opcional)' },
        email: { type: 'string', description: 'Email do cliente (opcional)' },
        cpf_cnpj: { type: 'string', description: 'CPF ou CNPJ do cliente (opcional)' },
        notes: { type: 'string', description: 'Observacoes (opcional)' },
      },
    },
  },

  // --- Contracts ---
  {
    name: 'create_contract',
    description: 'Cria um contrato para agrupar recebiveis. Use para contratos fixos, parcelados ou recorrentes.',
    input_schema: {
      type: 'object' as const,
      properties: {
        client_id: { type: 'string', description: 'UUID do cliente (opcional se client_name fornecido)' },
        client_name: { type: 'string', description: 'Nome do cliente (opcional, cria cliente se nao existir)' },
        title: { type: 'string', description: 'Titulo do contrato (opcional)' },
        description: { type: 'string', description: 'Descricao do contrato (opcional)' },
        amount: { type: 'number', description: 'Valor de referencia do contrato (opcional, padrao 0)' },
        start_date: { type: 'string', description: 'Data inicial YYYY-MM-DD (opcional, padrao hoje)' },
        end_date: { type: 'string', description: 'Data final YYYY-MM-DD (opcional)' },
        contract_type: { type: 'string', enum: ['custom', 'singleton', 'installments', 'recurring'], description: 'Tipo do contrato' },
        status: { type: 'string', enum: ['draft', 'active', 'paused', 'completed', 'cancelled'], description: 'Status do contrato' },
        notes: { type: 'string', description: 'Observacoes (opcional)' },
      },
    },
  },
  {
    name: 'list_contracts',
    description: 'Lista contratos do usuario, com filtro opcional por cliente, status e busca.',
    input_schema: {
      type: 'object' as const,
      properties: {
        client_id: { type: 'string', description: 'Filtrar por cliente (opcional)' },
        status: { type: 'string', enum: ['draft', 'active', 'paused', 'completed', 'cancelled'], description: 'Filtrar por status (opcional)' },
        search: { type: 'string', description: 'Buscar por titulo do contrato (opcional)' },
      },
    },
  },
  {
    name: 'create_contract_installments',
    description: 'Cria varias parcelas (recebiveis) vinculadas a um mesmo contrato. Se contract_id nao for informado, cria um contrato de parcelas.',
    input_schema: {
      type: 'object' as const,
      properties: {
        contract_id: { type: 'string', description: 'UUID do contrato existente (opcional)' },
        contract_title: { type: 'string', description: 'Titulo do contrato quando for criar um novo (opcional)' },
        client_id: { type: 'string', description: 'UUID do cliente (opcional se client_name fornecido e contract_id ausente)' },
        client_name: { type: 'string', description: 'Nome do cliente (opcional se contract_id ausente)' },
        description: { type: 'string', description: 'Descricao base das parcelas' },
        amount: { type: 'number', description: 'Valor de cada parcela em reais' },
        due_dates: {
          type: 'array',
          items: { type: 'string' },
          description: 'Lista de vencimentos no formato YYYY-MM-DD',
        },
        notification_policy: {
          type: 'string',
          enum: ['manual_only', 'whatsapp_reminder', 'whatsapp_pix'],
          description: 'Preferencia de notificacao para as parcelas criadas',
        },
        notes: { type: 'string', description: 'Observacoes (opcional)' },
      },
      required: ['amount', 'due_dates'],
    },
  },
  {
    name: 'cancel_contract_series',
    description: 'Cancela os recebiveis de uma serie/contrato (status vira cancelled). Use para remover duplicacoes de uma serie inteira.',
    input_schema: {
      type: 'object' as const,
      properties: {
        contract_id: { type: 'string', description: 'UUID do contrato (recomendado)' },
        contract_title: { type: 'string', description: 'Titulo do contrato (opcional se contract_id ausente)' },
        client_name: { type: 'string', description: 'Nome do cliente (opcional para desambiguar)' },
        include_paid: { type: 'boolean', description: 'Se true, inclui recebiveis pagos no cancelamento (padrao false)' },
      },
    },
  },

  // --- Receivables ---
  {
    name: 'create_receivable',
    description: 'Registra um novo recebivel (valor que um cliente deve ao usuario). Politica flow-first: prefira fluxo nativo; use direto apenas se usuario pedir explicitamente. Se client_id nao for fornecido mas client_name sim, o cliente sera criado automaticamente.',
    input_schema: {
      type: 'object' as const,
      properties: {
        client_id: { type: 'string', description: 'UUID do cliente (opcional se client_name fornecido)' },
        client_name: { type: 'string', description: 'Nome do cliente (cria automaticamente se nao existir)' },
        contract_id: { type: 'string', description: 'UUID do contrato (opcional; se ausente, cria contrato singleton automaticamente)' },
        description: { type: 'string', description: 'Descricao do recebivel (ex: "consultoria janeiro")' },
        amount: { type: 'number', description: 'Valor em reais (ex: 1500.00)' },
        due_date: { type: 'string', description: 'Data de vencimento YYYY-MM-DD' },
        notification_policy: {
          type: 'string',
          enum: ['manual_only', 'whatsapp_reminder', 'whatsapp_pix'],
          description: 'Preferencia de notificacao para este recebivel (padrao: manual_only)',
        },
        notes: { type: 'string', description: 'Observacoes (opcional)' },
      },
      required: ['description', 'amount', 'due_date'],
    },
  },
  {
    name: 'create_recurring_receivables',
    description: 'Cria recebiveis recorrentes mensais para um cliente. Para recorrencia indeterminada, use indefinite=true (gera uma janela longa de meses e evita duplicados existentes).',
    input_schema: {
      type: 'object' as const,
      properties: {
        contract_id: { type: 'string', description: 'UUID do contrato recorrente (opcional; se ausente tenta reutilizar contrato recorrente compativel)' },
        client_id: { type: 'string', description: 'UUID do cliente (opcional se client_name fornecido)' },
        client_name: { type: 'string', description: 'Nome do cliente (cria automaticamente se nao existir)' },
        description: { type: 'string', description: 'Descricao base do recebivel recorrente' },
        amount: { type: 'number', description: 'Valor em reais (ex: 30000.00)' },
        start_month: { type: 'string', description: 'Mes inicial no formato YYYY-MM (opcional; padrao mes atual)' },
        due_rule: { type: 'string', enum: ['day_of_month', 'last_day', 'last_business_day'], description: 'Regra de vencimento mensal' },
        due_day: { type: 'number', description: 'Dia do mes (1-31), usado quando due_rule=day_of_month' },
        occurrences: { type: 'number', description: 'Quantidade de meses a criar (quando indefinite nao for true)' },
        indefinite: { type: 'boolean', description: 'Recorrencia sem prazo final; cria janela longa de meses' },
        seed_months: { type: 'number', description: 'Quantidade de meses para pre-gerar quando indefinite=true (padrao 120)' },
        notification_policy: {
          type: 'string',
          enum: ['manual_only', 'whatsapp_reminder', 'whatsapp_pix'],
          description: 'Preferencia de notificacao para todos os recebiveis criados',
        },
        notes: { type: 'string', description: 'Observacoes (opcional)' },
      },
      required: ['description', 'amount'],
    },
  },
  {
    name: 'list_receivables',
    description: 'Lista recebiveis do usuario. Pode filtrar por status e/ou cliente.',
    input_schema: {
      type: 'object' as const,
      properties: {
        status: { type: 'string', enum: ['pending', 'overdue', 'paid', 'cancelled'], description: 'Filtrar por status (opcional)' },
        client_id: { type: 'string', description: 'Filtrar por cliente (opcional)' },
        contract_id: { type: 'string', description: 'Filtrar por contrato (opcional)' },
      },
    },
  },
  {
    name: 'update_receivable',
    description: 'Atualiza um recebivel. Politica flow-first: prefira fluxo nativo; use direto apenas se usuario pedir explicitamente. Use para marcar como pago, cancelar, ou alterar dados.',
    input_schema: {
      type: 'object' as const,
      properties: {
        receivable_id: { type: 'string', description: 'UUID do recebivel' },
        status: { type: 'string', enum: ['pending', 'overdue', 'paid', 'cancelled'] },
        description: { type: 'string' },
        amount: { type: 'number' },
        due_date: { type: 'string' },
        notification_policy: {
          type: 'string',
          enum: ['manual_only', 'whatsapp_reminder', 'whatsapp_pix'],
          description: 'Atualiza preferencia de notificacao do recebivel',
        },
      },
      required: ['receivable_id'],
    },
  },

  // --- Payables ---
  {
    name: 'create_payable',
    description: 'Registra uma conta a pagar (despesa do usuario).',
    input_schema: {
      type: 'object' as const,
      properties: {
        description: { type: 'string', description: 'Descricao da conta a pagar (ex: "Aluguel escritorio")' },
        amount: { type: 'number', description: 'Valor em reais (ex: 3500.00)' },
        due_date: { type: 'string', description: 'Data de vencimento YYYY-MM-DD' },
        notification_policy: {
          type: 'string',
          enum: ['manual_only', 'whatsapp_reminder'],
          description: 'Preferencia de lembrete para esta conta a pagar',
        },
        notes: { type: 'string', description: 'Observacoes (opcional)' },
      },
      required: ['description', 'amount', 'due_date'],
    },
  },
  {
    name: 'list_payables',
    description: 'Lista contas a pagar do usuario.',
    input_schema: {
      type: 'object' as const,
      properties: {
        status: { type: 'string', enum: ['pending', 'overdue', 'paid', 'cancelled'], description: 'Filtrar por status (opcional)' },
      },
    },
  },
  {
    name: 'update_payable',
    description: 'Atualiza uma conta a pagar. Use para marcar como paga, cancelar ou alterar dados.',
    input_schema: {
      type: 'object' as const,
      properties: {
        payable_id: { type: 'string', description: 'UUID da conta a pagar' },
        status: { type: 'string', enum: ['pending', 'overdue', 'paid', 'cancelled'] },
        description: { type: 'string' },
        amount: { type: 'number' },
        due_date: { type: 'string' },
        notification_policy: {
          type: 'string',
          enum: ['manual_only', 'whatsapp_reminder'],
          description: 'Atualiza preferencia de lembrete da conta a pagar',
        },
      },
      required: ['payable_id'],
    },
  },
  {
    name: 'send_payable_reminder',
    description: 'Envia lembrete de conta a pagar para o proprio usuario no WhatsApp.',
    input_schema: {
      type: 'object' as const,
      properties: {
        payable_id: { type: 'string', description: 'UUID da conta a pagar' },
        force: { type: 'boolean', description: 'Se true, envia mesmo que ja tenha enviado hoje ou notification_policy seja manual_only' },
      },
      required: ['payable_id'],
    },
  },

  // --- Cobrancas ---
  {
    name: 'create_cobranca',
    description: 'Dispara uma comunicacao de cobranca para um recebivel existente e registra o evento em notifications. Tipo "reminder" envia template WhatsApp. Tipo "pix_link" gera payload PIX e pode enviar por WhatsApp (send_whatsapp=true, ou automaticamente quando o recebivel estiver com notification_preference=whatsapp_pix).',
    input_schema: {
      type: 'object' as const,
      properties: {
        receivable_id: { type: 'string', description: 'UUID do recebivel a cobrar' },
        type: { type: 'string', enum: ['reminder', 'pix_link'], description: 'Tipo da cobranca' },
        send_whatsapp: {
          type: 'boolean',
          description: 'Quando type=pix_link, envia template WhatsApp com o codigo PIX para o cliente (requer telefone cadastrado).',
        },
      },
      required: ['receivable_id', 'type'],
    },
  },
  {
    name: 'list_cobrancas',
    description: 'Lista eventos de comunicacao de cobranca (notifications) do usuario, opcionalmente filtrados por recebivel.',
    input_schema: {
      type: 'object' as const,
      properties: {
        receivable_id: { type: 'string', description: 'Filtrar por recebivel (opcional)' },
        status: { type: 'string', enum: ['queued', 'pending', 'sent', 'failed', 'skipped'], description: 'Filtrar por status do evento de comunicacao (opcional)' },
      },
    },
  },
];

const NFSE_TOOLS: Anthropic.Tool[] = [
  {
    name: 'nfse_certificate_status',
    description: 'Mostra o status do certificado digital A1 associado ao usuario para emissao de NFS-e.',
    input_schema: {
      type: 'object' as const,
      properties: {},
    },
  },
  {
    name: 'nfse_upload_certificate',
    description: 'Salva/atualiza certificado A1 para emissao de NFS-e (base64 + senha).',
    input_schema: {
      type: 'object' as const,
      properties: {
        certificate_base64: { type: 'string', description: 'Conteudo do .pfx em base64' },
        certificate_password: { type: 'string', description: 'Senha do certificado' },
        certificate_alias: { type: 'string', description: 'Apelido opcional do certificado' },
        cpf_cnpj: { type: 'string', description: 'CPF/CNPJ do emissor (opcional)' },
      },
      required: ['certificate_base64', 'certificate_password'],
    },
  },
  {
    name: 'nfse_issue_invoice',
    description: 'Emite NFS-e de servico via backend fiscal externo.',
    input_schema: {
      type: 'object' as const,
      properties: {
        service_description: { type: 'string', description: 'Descricao do servico' },
        service_amount: { type: 'number', description: 'Valor do servico em reais' },
        issue_date: { type: 'string', description: 'Data de emissao YYYY-MM-DD (opcional)' },
        customer_name: { type: 'string', description: 'Nome/Razao social do tomador' },
        customer_cpf_cnpj: { type: 'string', description: 'CPF/CNPJ do tomador' },
        customer_email: { type: 'string', description: 'Email do tomador (opcional)' },
        service_code: { type: 'string', description: 'Codigo de servico (opcional)' },
        municipal_service_code: { type: 'string', description: 'Codigo municipal de servico (opcional)' },
        city_code: { type: 'string', description: 'Codigo IBGE do municipio (opcional)' },
        reference: { type: 'string', description: 'Referencia interna (opcional)' },
        notes: { type: 'string', description: 'Observacoes (opcional)' },
      },
      required: ['service_description', 'service_amount', 'customer_name', 'customer_cpf_cnpj'],
    },
  },
  {
    name: 'nfse_cancel_invoice',
    description: 'Cancela uma NFS-e previamente emitida.',
    input_schema: {
      type: 'object' as const,
      properties: {
        invoice_id: { type: 'string', description: 'ID interno da nota no Lev (preferencial)' },
        external_invoice_id: { type: 'string', description: 'ID externo no backend fiscal (alternativo)' },
        reason: { type: 'string', description: 'Motivo de cancelamento (opcional)' },
      },
    },
  },
  {
    name: 'nfse_list_invoices',
    description: 'Lista NFS-e do usuario.',
    input_schema: {
      type: 'object' as const,
      properties: {
        status: { type: 'string', enum: ['processing', 'issued', 'cancelled', 'failed'], description: 'Filtrar por status (opcional)' },
        limit: { type: 'number', description: 'Quantidade maxima (opcional, padrao 50)' },
      },
    },
  },
  {
    name: 'nfse_get_invoice',
    description: 'Consulta uma NFS-e especifica.',
    input_schema: {
      type: 'object' as const,
      properties: {
        invoice_id: { type: 'string', description: 'ID interno da nota no Lev (preferencial)' },
        external_invoice_id: { type: 'string', description: 'ID externo no backend fiscal (alternativo)' },
      },
    },
  },
  {
    name: 'nfse_send_certificate_flow',
    description: 'Dispara no WhatsApp o flow para subir certificado digital A1.',
    input_schema: {
      type: 'object' as const,
      properties: {},
    },
  },
  {
    name: 'nfse_send_issue_flow',
    description: 'Dispara no WhatsApp o flow para preencher e emitir NFS-e.',
    input_schema: {
      type: 'object' as const,
      properties: {},
    },
  },
];

export const FINANCIAL_TOOLS: Anthropic.Tool[] = nfseConfig.enabled
  ? [...BASE_FINANCIAL_TOOLS, ...NFSE_TOOLS]
  : BASE_FINANCIAL_TOOLS;

export const FINANCIAL_READONLY_TOOLS: Anthropic.Tool[] = FINANCIAL_TOOLS.filter(
  (tool) => !FINANCIAL_MUTATION_TOOL_NAMES.has(tool.name)
);
