import 'dotenv/config';
import { access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { provisionFlow, publishFlow, uploadFlowJson, type FlowCategory } from '../services/meta-flows.js';

interface Args {
  flowId?: string;
  name: string;
  categories: FlowCategory[];
  flowJsonPath?: string;
  publish: boolean;
  endpointUri?: string;
  cloneFlowId?: string;
}

async function main() {
  if (process.argv.includes('--help')) {
    printHelp();
    return;
  }

  const args = parseArgs(process.argv.slice(2));

  if (args.publish && !args.flowJsonPath) {
    if (!args.flowId) {
      throw new Error('--publish requires --flow-json <path> when creating a new flow.');
    }
  }

  if (args.flowJsonPath) {
    const absolutePath = resolve(process.cwd(), args.flowJsonPath);
    await ensureFileExists(absolutePath);
    args.flowJsonPath = absolutePath;
  }

  if (args.flowId) {
    console.log(`[Flows] Using existing flow: ${args.flowId}`);
    if (args.flowJsonPath) {
      const upload = await uploadFlowJson(args.flowId, args.flowJsonPath);
      console.log('[Flows] Flow JSON uploaded');
      const errors = upload.validation_errors;
      if (errors && errors.length > 0) {
        console.log('[Flows] Validation errors returned by Graph API:');
        for (const error of errors) {
          console.log(`- ${error.message || error.error || 'Unknown validation error'}`);
        }
      }
    }

    if (args.publish) {
      const response = await publishFlow(args.flowId);
      if (response.success) {
        console.log('[Flows] Flow published');
      } else {
        console.log('[Flows] Publish response did not return success=true');
      }
    } else {
      console.log('[Flows] Flow left as draft');
    }
  } else {
    console.log('[Flows] Creating flow draft...');
    const result = await provisionFlow({
      name: args.name,
      categories: args.categories,
      flowJsonPath: args.flowJsonPath,
      publish: args.publish,
      endpointUri: args.endpointUri,
      cloneFlowId: args.cloneFlowId,
    });

    console.log(`[Flows] Flow created: ${result.flowId}`);

    if (result.uploaded) {
      console.log('[Flows] Flow JSON uploaded');
      const errors = result.uploadResponse?.validation_errors;
      if (errors && errors.length > 0) {
        console.log('[Flows] Validation errors returned by Graph API:');
        for (const error of errors) {
          console.log(`- ${error.message || error.error || 'Unknown validation error'}`);
        }
      }
    }

    if (result.published) {
      console.log('[Flows] Flow published');
    } else {
      console.log('[Flows] Flow left as draft');
    }
  }

  console.log('[Flows] Done');
}

function parseArgs(argv: string[]): Args {
  const args: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      continue;
    }

    const key = token.slice(2);
    const next = argv[i + 1];

    if (!next || next.startsWith('--')) {
      args[key] = true;
      continue;
    }

    args[key] = next;
    i += 1;
  }

  const name = asString(args.name) || `CarCap Onboarding ${new Date().toISOString().slice(0, 10)}`;
  const categoriesRaw = asString(args.categories) || 'SIGN_UP';
  const categories = categoriesRaw
    .split(',')
    .map((item) => item.trim().toUpperCase())
    .filter(Boolean);

  const invalidCategories = categories.filter((category) => !FLOW_CATEGORIES.has(category as FlowCategory));
  if (invalidCategories.length > 0) {
    throw new Error(
      `Invalid category value(s): ${invalidCategories.join(', ')}. Allowed: ${Array.from(FLOW_CATEGORIES).join(', ')}`
    );
  }

  return {
    flowId: asString(args['flow-id']),
    name,
    categories: categories as FlowCategory[],
    flowJsonPath: asString(args['flow-json']),
    publish: Boolean(args.publish),
    endpointUri: asString(args['endpoint-uri']),
    cloneFlowId: asString(args['clone-flow-id']),
  };
}

function asString(value: string | boolean | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

async function ensureFileExists(path: string): Promise<void> {
  try {
    await access(path);
  } catch {
    throw new Error(`Flow JSON file not found: ${path}`);
  }
}

const FLOW_CATEGORIES = new Set<FlowCategory>([
  'SIGN_UP',
  'SIGN_IN',
  'APPOINTMENT_BOOKING',
  'LEAD_GENERATION',
  'CONTACT_US',
  'CUSTOMER_SUPPORT',
  'SURVEY',
  'OTHER',
]);

function printHelp() {
  console.log(`Usage:
  pnpm --filter backend flow:onboarding:provision -- [options]

Options:
  --flow-id <id>                Existing Flow ID (skip create, only upload/publish)
  --name <text>                 Flow name (default: "CarCap Onboarding YYYY-MM-DD")
  --categories <a,b,c>          Comma-separated categories (default: SIGN_UP)
  --flow-json <path>            Path to Flow JSON asset file
  --publish                     Publish flow after upload (requires --flow-json)
  --endpoint-uri <url>          Optional data exchange endpoint URI
  --clone-flow-id <id>          Optional existing flow ID to clone
  --help                        Show this help message
`);
}

main().catch((error) => {
  console.error('[Flows] Failed:', error instanceof Error ? error.message : String(error));
  process.exit(1);
});
