import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

type Role = 'user' | 'assistant';

interface ChatMeta {
  sessionId: string;
  isNewSession: boolean;
  flowState: string;
  replyFlowState: string;
  flowStateBefore: string;
  onboardingStateBefore: string;
  onboardingState: string;
  onboardingAdvanced: boolean;
  mutationIntentDetected: boolean;
  directMutationRequested: boolean;
  shouldLaunchFinancialFlow: boolean;
}

interface ChatResponse {
  success: boolean;
  message: string;
  meta: ChatMeta;
}

interface ConversationMessage {
  role: Role;
  content: string;
  flowState: string;
  createdAt: string;
}

interface ReceivableListItem {
  amount?: unknown;
  clientName?: unknown;
}

interface DebugStateResponse {
  success: boolean;
  data?: {
    recentMessages: ConversationMessage[];
  };
}

interface ScenarioContext {
  baseUrl: string;
  phone: string;
  debugToken?: string;
}

interface ScenarioResult {
  name: string;
  passed: boolean;
  details: string[];
}

interface ScenarioDefinition {
  name: string;
  run: (ctx: ScenarioContext) => Promise<ScenarioResult>;
}

interface ScenarioExecution {
  name: string;
  phone: string;
  passed: boolean;
  details: string[];
  transcriptFile: string;
}

interface CliArgs {
  baseUrl: string;
  phone: string;
  outputDir: string;
  happyOnly: boolean;
}

const ONBOARDING_FLOW_CONFIGURED = Boolean(process.env.ONBOARDING_WHATSAPP_FLOW_ID);

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const debugToken = process.env.DEBUG_API_TOKEN;
  await mkdir(args.outputDir, { recursive: true });

  const allScenarios: ScenarioDefinition[] = [
    { name: 'onboarding_rejects_pix_as_name', run: onboardingRejectsPixAsName },
    { name: 'onboarding_happy_path', run: onboardingHappyPath },
    { name: 'financial_direct_create_client', run: financialDirectCreateClient },
    { name: 'financial_update_client_phone_short_message', run: financialUpdateClientPhoneShortMessage },
    { name: 'financial_recurring_indefinite_monthly', run: financialRecurringIndefiniteMonthly },
    { name: 'financial_intent_signals', run: financialIntentSignals },
  ];

  const scenarios = args.happyOnly
    ? allScenarios.filter((scenario) => scenario.name === 'onboarding_happy_path')
    : allScenarios;

  const executions: ScenarioExecution[] = [];

  for (let i = 0; i < scenarios.length; i += 1) {
    const scenario = scenarios[i];
    const scenarioPhone = deriveScenarioPhone(args.phone, i + 1, ONBOARDING_FLOW_CONFIGURED);
    const ctx: ScenarioContext = {
      baseUrl: args.baseUrl,
      phone: scenarioPhone,
      ...(debugToken ? { debugToken } : {}),
    };

    console.log(`\n=== Scenario ${i + 1}: ${scenario.name} (${scenarioPhone}) ===`);

    let result: ScenarioResult;
    try {
      result = await scenario.run(ctx);
    } catch (error) {
      result = {
        name: scenario.name,
        passed: false,
        details: [`FAIL: ${error instanceof Error ? error.message : String(error)}`],
      };
    }

    for (const line of result.details) {
      console.log(line);
    }

    const messages = await fetchConversation(ctx);
    const transcript = formatConversation(messages);
    console.log('--- Conversation ---');
    console.log(transcript || '(empty)');

    const transcriptFile = resolve(args.outputDir, `${String(i + 1).padStart(2, '0')}-${scenario.name}.md`);
    await writeFile(transcriptFile, buildTranscriptMarkdown(scenario.name, scenarioPhone, transcript), 'utf8');

    executions.push({
      name: scenario.name,
      phone: scenarioPhone,
      passed: result.passed,
      details: result.details,
      transcriptFile,
    });
  }

  const passedCount = executions.filter((item) => item.passed).length;
  const failed = executions.filter((item) => !item.passed);

  const happyPath = executions.find((item) => item.name === 'onboarding_happy_path');

  const summary = {
    baseUrl: args.baseUrl,
    basePhone: args.phone,
    outputDir: args.outputDir,
    passed: passedCount,
    total: executions.length,
    allPassed: failed.length === 0,
    happyPathTranscript: happyPath?.transcriptFile ?? null,
    scenarios: executions,
  };

  const summaryFile = resolve(args.outputDir, 'summary.json');
  await writeFile(summaryFile, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');

  console.log('\n=== Summary ===');
  console.log(`Passed: ${passedCount}/${executions.length}`);
  console.log(`Summary file: ${summaryFile}`);
  if (happyPath?.transcriptFile) {
    console.log(`Happy path transcript: ${happyPath.transcriptFile}`);
  }

  if (failed.length > 0) {
    for (const scenario of failed) {
      console.log(`- FAIL: ${scenario.name}`);
    }
    process.exit(1);
  }

  console.log('All use cases passed.');
}

async function onboardingRejectsPixAsName(ctx: ScenarioContext): Promise<ScenarioResult> {
  const details: string[] = [];
  await resetUser(ctx);

  const step = await sendChat(ctx, 'joao.teste@example.com');

  const pass =
    step.success === true &&
    step.meta.onboardingState === 'needs_name' &&
    step.meta.flowState === 'onboarding';

  details.push(pass
    ? 'PASS: onboarding rejected PIX-like input as name.'
    : `FAIL: expected needs_name, got ${step.meta.onboardingState}`);

  return {
    name: 'onboarding_rejects_pix_as_name',
    passed: pass,
    details,
  };
}

async function onboardingHappyPath(ctx: ScenarioContext): Promise<ScenarioResult> {
  const details: string[] = [];
  await resetUser(ctx);

  if (ONBOARDING_FLOW_CONFIGURED) {
    await sendMockOnboardingFlowReply(ctx);
    const state = await waitForUserState(ctx, (candidate) =>
      candidate.user?.onboardingState === 'completed' &&
      candidate.user?.flowState === 'financial_assistant'
    );
    const onboardingState = state?.user?.onboardingState;
    const flowState = state?.user?.flowState;
    const pass = onboardingState === 'completed' && flowState === 'financial_assistant';

    details.push(pass
      ? 'PASS: onboarding flow reply completed and moved to financial assistant.'
      : `FAIL: expected completed/financial_assistant, got ${String(onboardingState)}/${String(flowState)}`);

    return {
      name: 'onboarding_happy_path',
      passed: pass,
      details,
    };
  }

  const step1 = await sendChat(ctx, 'Joao da Silva');
  const step2 = await sendChat(ctx, 'joao.teste@example.com');
  const step3 = await sendChat(ctx, 'MEI');

  const pass =
    step1.meta.onboardingState === 'needs_pix_key' &&
    step2.meta.onboardingState === 'needs_profession' &&
    step3.meta.onboardingState === 'completed' &&
    step3.meta.flowState === 'financial_assistant';

  details.push(pass
    ? 'PASS: onboarding happy path reached financial assistant.'
    : `FAIL: states=${step1.meta.onboardingState} -> ${step2.meta.onboardingState} -> ${step3.meta.onboardingState}, flow=${step3.meta.flowState}`);

  return {
    name: 'onboarding_happy_path',
    passed: pass,
    details,
  };
}

async function financialDirectCreateClient(ctx: ScenarioContext): Promise<ScenarioResult> {
  const details: string[] = [];
  await resetToFinancialAssistant(ctx);

  const step = await sendChat(ctx, 'faz direto, cria um cliente chamado Ana Runner');
  const clients = await listClients(ctx);

  const clientFound = clients.some((client) => {
    const clientRecord = client as { name?: unknown };
    const name = typeof clientRecord.name === 'string' ? clientRecord.name.toLowerCase() : '';
    return name.includes('ana runner');
  });

  const pass =
    step.meta.flowState === 'financial_assistant' &&
    step.meta.mutationIntentDetected === true &&
    step.meta.directMutationRequested === true &&
    clientFound;

  details.push(pass
    ? 'PASS: direct create client worked and persisted.'
    : `FAIL: meta(intent=${step.meta.mutationIntentDetected}, direct=${step.meta.directMutationRequested}) clientFound=${clientFound}`);

  return {
    name: 'financial_direct_create_client',
    passed: pass,
    details,
  };
}

async function financialUpdateClientPhoneShortMessage(ctx: ScenarioContext): Promise<ScenarioResult> {
  const details: string[] = [];
  await resetToFinancialAssistant(ctx);

  await sendChat(ctx, 'faz direto, cria um cliente chamado Tela');
  await sendChat(ctx, 'legal, me mostre a lista dos clientes?');
  const updateStep = await sendChat(ctx, 'telefone +5511991625959');
  const clients = await listClients(ctx);

  const updatedClient = clients.find((client) => {
    const record = client as { name?: unknown; phone?: unknown };
    const name = typeof record.name === 'string' ? record.name.toLowerCase() : '';
    const phone = typeof record.phone === 'string' ? record.phone : '';
    return name.includes('tela') && phone === '+5511991625959';
  });

  const pass =
    updateStep.meta.flowState === 'financial_assistant' &&
    Boolean(updatedClient);

  details.push(pass
    ? 'PASS: short message updated client phone and persisted.'
    : `FAIL: flow=${updateStep.meta.flowState} updatedClient=${Boolean(updatedClient)}`);

  return {
    name: 'financial_update_client_phone_short_message',
    passed: pass,
    details,
  };
}

async function financialRecurringIndefiniteMonthly(ctx: ScenarioContext): Promise<ScenarioResult> {
  const details: string[] = [];
  await resetToFinancialAssistant(ctx);

  await sendChat(ctx, 'faz direto, cria um cliente chamado Tela');
  const step = await sendChat(
    ctx,
    'faz direto, cria recebiveis recorrentes de 30000 para Tela no ultimo dia util de cada mes de forma indeterminada'
  );
  const receivables = await listReceivables(ctx);

  const matching = receivables.filter((item) => {
    const clientName = typeof item.clientName === 'string' ? item.clientName.toLowerCase() : '';
    const amountRaw = typeof item.amount === 'string' || typeof item.amount === 'number'
      ? Number(item.amount)
      : NaN;
    return clientName.includes('tela') && Number.isFinite(amountRaw) && Math.abs(amountRaw - 30000) < 0.0001;
  });

  const pass =
    step.meta.flowState === 'financial_assistant' &&
    matching.length >= 24;

  details.push(pass
    ? `PASS: recurring indefinite flow created ${matching.length} receivables for Tela.`
    : `FAIL: flow=${step.meta.flowState} matching_receivables=${matching.length}`);

  return {
    name: 'financial_recurring_indefinite_monthly',
    passed: pass,
    details,
  };
}

async function financialIntentSignals(ctx: ScenarioContext): Promise<ScenarioResult> {
  const details: string[] = [];
  await resetToFinancialAssistant(ctx);

  const step = await sendChat(ctx, 'cria um cliente chamado Carla Runner');

  const pass =
    step.meta.flowState === 'financial_assistant' &&
    step.meta.mutationIntentDetected === true &&
    step.meta.directMutationRequested === false;

  details.push(pass
    ? 'PASS: mutation intent signal works for non-direct request.'
    : `FAIL: meta(intent=${step.meta.mutationIntentDetected}, direct=${step.meta.directMutationRequested})`);

  return {
    name: 'financial_intent_signals',
    passed: pass,
    details,
  };
}

async function resetToFinancialAssistant(ctx: ScenarioContext): Promise<void> {
  await resetUser(ctx);
  if (ONBOARDING_FLOW_CONFIGURED) {
    await sendMockOnboardingFlowReply(ctx);
    const state = await waitForUserState(ctx, (candidate) =>
      candidate.user?.onboardingState === 'completed' &&
      candidate.user?.flowState === 'financial_assistant'
    );
    const onboardingState = state?.user?.onboardingState;
    const flowState = state?.user?.flowState;
    if (onboardingState !== 'completed' || flowState !== 'financial_assistant') {
      throw new Error(
        `Flow bootstrap failed: expected completed/financial_assistant, got ${String(onboardingState)}/${String(flowState)}`
      );
    }
    return;
  }

  await sendChat(ctx, 'Joao da Silva');
  await sendChat(ctx, 'joao.teste@example.com');
  await sendChat(ctx, 'MEI');
}

async function resetUser(ctx: ScenarioContext): Promise<void> {
  const url = `${ctx.baseUrl}/api/debug/users/${ctx.phone}/reset-onboarding`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(ctx.debugToken ? { 'x-debug-token': ctx.debugToken } : {}),
    },
    body: JSON.stringify({ clearProfile: true, clearHistory: true }),
  });

  if (response.status === 404) {
    return;
  }

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Reset failed [${response.status}]: ${body}`);
  }
}

async function sendChat(ctx: ScenarioContext, message: string): Promise<ChatResponse> {
  const url = `${ctx.baseUrl}/api/chat`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: ctx.phone, message }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Chat failed [${response.status}]: ${body}`);
  }

  const parsed = await response.json() as ChatResponse;
  if (!parsed.success) {
    throw new Error(`Chat returned success=false for message: ${message}`);
  }

  return parsed;
}

async function sendMockOnboardingFlowReply(ctx: ScenarioContext): Promise<void> {
  const url = `${ctx.baseUrl}/api/mock/turn`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      phone: ensureMockPhone(ctx.phone),
      kind: 'flow_reply',
      responseJson: {
        name: 'Joao da Silva',
        pix_key: 'joao.teste@example.com',
        pix_confirmed: true,
        selfie_token: 'selfie_ok_001',
        profession: 'MEI',
        objective: 'organizar cobrancas',
      },
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Mock flow reply failed [${response.status}]: ${body}`);
  }
}

async function listClients(ctx: ScenarioContext): Promise<unknown[]> {
  const url = `${ctx.baseUrl}/api/clients?phone=${encodeURIComponent(ctx.phone)}`;
  const response = await fetch(url);
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`List clients failed [${response.status}]: ${body}`);
  }

  const parsed = await response.json() as { success: boolean; data?: unknown[] };
  return parsed.data ?? [];
}

async function listReceivables(ctx: ScenarioContext): Promise<ReceivableListItem[]> {
  const url = `${ctx.baseUrl}/api/receivables?phone=${encodeURIComponent(ctx.phone)}`;
  const response = await fetch(url);
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`List receivables failed [${response.status}]: ${body}`);
  }

  const parsed = await response.json() as { success: boolean; data?: ReceivableListItem[] };
  return parsed.data ?? [];
}

async function fetchUserState(ctx: ScenarioContext): Promise<{
  user?: { onboardingState?: string; flowState?: string };
} | null> {
  const url = `${ctx.baseUrl}/api/debug/users/${encodeURIComponent(ctx.phone)}/state?sessions=1&messages=1`;
  const response = await fetch(url, {
    headers: {
      ...(ctx.debugToken ? { 'x-debug-token': ctx.debugToken } : {}),
    },
  });

  if (!response.ok) {
    return null;
  }

  const parsed = await response.json() as { success: boolean; data?: { user?: { onboardingState?: string; flowState?: string } } };
  return parsed.data ?? null;
}

async function waitForUserState(
  ctx: ScenarioContext,
  predicate: (state: { user?: { onboardingState?: string; flowState?: string } }) => boolean
): Promise<{ user?: { onboardingState?: string; flowState?: string } } | null> {
  const maxAttempts = 15;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const state = await fetchUserState(ctx);
    if (state && predicate(state)) {
      return state;
    }
    await sleep(500);
  }
  return fetchUserState(ctx);
}

async function fetchConversation(ctx: ScenarioContext): Promise<ConversationMessage[]> {
  const url = `${ctx.baseUrl}/api/debug/users/${ctx.phone}/state?sessions=1&messages=40`;
  const response = await fetch(url, {
    headers: {
      ...(ctx.debugToken ? { 'x-debug-token': ctx.debugToken } : {}),
    },
  });

  if (!response.ok) {
    return [];
  }

  const parsed = await response.json() as DebugStateResponse;
  return parsed.data?.recentMessages ?? [];
}

function formatConversation(messages: ConversationMessage[]): string {
  if (messages.length === 0) {
    return '';
  }

  return messages
    .map((msg) => {
      const role = msg.role === 'user' ? 'USER' : 'BOT ';
      const when = new Date(msg.createdAt).toISOString();
      return `[${when}] ${role}: ${singleLine(msg.content)}`;
    })
    .join('\n');
}

function buildTranscriptMarkdown(scenarioName: string, phone: string, transcript: string): string {
  return [
    `# ${scenarioName}`,
    '',
    `- phone: ${phone}`,
    `- generated_at: ${new Date().toISOString()}`,
    '',
    '## Transcript',
    '',
    transcript || '(empty)',
    '',
  ].join('\n');
}

function singleLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function parseArgs(argv: string[]): CliArgs {
  let baseUrl = 'http://127.0.0.1:3015';
  let phone = '5511997000000';
  let outputDir = '';
  let happyOnly = false;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--base-url' && argv[i + 1]) {
      baseUrl = argv[i + 1];
      i += 1;
      continue;
    }

    if (token === '--phone' && argv[i + 1]) {
      phone = parsePhoneArg(argv[i + 1]);
      i += 1;
      continue;
    }

    if (token === '--output-dir' && argv[i + 1]) {
      outputDir = argv[i + 1];
      i += 1;
      continue;
    }

    if (token === '--happy-only') {
      happyOnly = true;
      continue;
    }
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const resolvedOutput = outputDir
    ? resolve(process.cwd(), outputDir)
    : resolve(process.cwd(), 'test-reports', 'chat-use-cases', stamp);

  return {
    baseUrl,
    phone,
    outputDir: resolvedOutput,
    happyOnly,
  };
}

function deriveScenarioPhone(basePhone: string, index: number, useMockPrefix: boolean): string {
  const derived = derivePhone(basePhone, index);
  if (!useMockPrefix) {
    return derived;
  }
  return ensureMockPhone(derived);
}

function derivePhone(basePhone: string, index: number): string {
  const withoutMockPrefix = basePhone.startsWith('mock:') ? basePhone.slice('mock:'.length) : basePhone;
  const digits = normalizeDigits(withoutMockPrefix);
  if (!digits) {
    return `55119970000${String(index).padStart(2, '0')}`;
  }

  if (digits.length < 2) {
    return `${digits}${String(index).padStart(2, '0')}`;
  }

  return `${digits.slice(0, -2)}${String(index).padStart(2, '0')}`;
}

function parsePhoneArg(value: string): string {
  if (value.startsWith('mock:')) {
    return value;
  }
  return normalizeDigits(value);
}

function ensureMockPhone(phone: string): string {
  return phone.startsWith('mock:') ? phone : `mock:${phone}`;
}

function normalizeDigits(value: string): string {
  return value.replace(/\D/g, '');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

main().catch((error) => {
  console.error('[UseCases] Failed:', error instanceof Error ? error.message : String(error));
  process.exit(1);
});
