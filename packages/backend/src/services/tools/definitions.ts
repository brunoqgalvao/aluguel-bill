import Anthropic from '@anthropic-ai/sdk';

export const FINANCIAL_TOOLS: Anthropic.Tool[] = [
  // --- Clients ---
  {
    name: 'create_client',
    description: 'Cria um novo cliente. Use quando o usuario mencionar um cliente novo.',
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

  // --- Receivables ---
  {
    name: 'create_receivable',
    description: 'Registra um novo recebivel (valor que um cliente deve ao usuario). Se client_id nao for fornecido mas client_name sim, o cliente sera criado automaticamente.',
    input_schema: {
      type: 'object' as const,
      properties: {
        client_id: { type: 'string', description: 'UUID do cliente (opcional se client_name fornecido)' },
        client_name: { type: 'string', description: 'Nome do cliente (cria automaticamente se nao existir)' },
        description: { type: 'string', description: 'Descricao do recebivel (ex: "consultoria janeiro")' },
        amount: { type: 'number', description: 'Valor em reais (ex: 1500.00)' },
        due_date: { type: 'string', description: 'Data de vencimento YYYY-MM-DD' },
        notes: { type: 'string', description: 'Observacoes (opcional)' },
      },
      required: ['description', 'amount', 'due_date'],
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
      },
    },
  },
  {
    name: 'update_receivable',
    description: 'Atualiza um recebivel. Use para marcar como pago, cancelar, ou alterar dados.',
    input_schema: {
      type: 'object' as const,
      properties: {
        receivable_id: { type: 'string', description: 'UUID do recebivel' },
        status: { type: 'string', enum: ['pending', 'overdue', 'paid', 'cancelled'] },
        description: { type: 'string' },
        amount: { type: 'number' },
        due_date: { type: 'string' },
      },
      required: ['receivable_id'],
    },
  },

  // --- Cobrancas ---
  {
    name: 'create_cobranca',
    description: 'Cria uma cobranca para um recebivel. Tipo "reminder" envia lembrete WhatsApp ao cliente. Tipo "pix_link" gera payload PIX.',
    input_schema: {
      type: 'object' as const,
      properties: {
        receivable_id: { type: 'string', description: 'UUID do recebivel a cobrar' },
        type: { type: 'string', enum: ['reminder', 'pix_link'], description: 'Tipo da cobranca' },
      },
      required: ['receivable_id', 'type'],
    },
  },
  {
    name: 'list_cobrancas',
    description: 'Lista cobrancas do usuario, opcionalmente filtradas por recebivel.',
    input_schema: {
      type: 'object' as const,
      properties: {
        receivable_id: { type: 'string', description: 'Filtrar por recebivel (opcional)' },
        status: { type: 'string', enum: ['pending', 'sent', 'paid', 'failed'], description: 'Filtrar por status (opcional)' },
      },
    },
  },
];
