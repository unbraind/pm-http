import { readFile } from 'node:fs/promises';
import { createPmCliExpectedError } from '@unbrained/pm-cli/sdk';
import { defineCommand } from '@unbrained/pm-cli/sdk/authoring';
import type { CommandHandlerContext, ExtensionApi, FlagDefinition } from '@unbrained/pm-cli/sdk/authoring';
import { addProbe, listProbes, preview, reviewProbe, send, setContract } from './api.ts';
import { compare, differencePacket, missingEvidence } from './derive.ts';
import { HttpError, failure, requireInput, wire } from './core.ts';
import { FIELDS } from './store.ts';

/** Reject absent or array operands without echoing untrusted data; a refusal names the operand. */
function text(value: unknown, name: string): string { requireInput(typeof value === 'string' && value.trim().length > 0, `${name} needs one value that is not empty`); return value; }
/** Preserve repeated header flags and status sets. */
function texts(value: unknown, name: string): string[] { return value === undefined ? [] : (Array.isArray(value) ? value : [value]).map(entry => text(entry, name)); }
/** Parse an optional integral flag without silently accepting empty inputs; a refusal names the flag. */
function number(value: unknown, name: string): number | undefined { if (value === undefined) return undefined; requireInput(typeof value === 'string' && /^\d+$/.test(value), `${name} needs a nonnegative integer`); const parsed = Number(value); requireInput(Number.isSafeInteger(parsed), 'Numeric flag exceeds the safe integer range'); return parsed; }
/** Read a contract shape without exposing the source path or malformed content. */
async function readShapeFile(path: string): Promise<unknown> {
  let bytes: Buffer;
  try { bytes = await readFile(path); }
  catch { throw new HttpError('shape_read', 'Contract shape file could not be read', 'Supply a readable JSON file with --json-shape'); }
  requireInput(bytes.length <= 16384, 'Contract shape file exceeds 16384 bytes');
  try { return JSON.parse(bytes.toString('utf8')) as unknown; }
  catch { throw new HttpError('shape_json', 'Contract shape file is not valid JSON', 'Correct the JSON file supplied with --json-shape'); }
}
/** Convert one refusal into the native host's safe expected-error contract. */
function expected(error: unknown) {
  const refusal = failure(error);
  return createPmCliExpectedError(`http ${refusal.code}: ${refusal.message}. Remedy: ${refusal.remedy}`, { exitCode: refusal.code === 'cancelled' ? 130 : refusal.code === 'conflict' ? 3 : 2, context: { code: refusal.code, ...refusal.details, required: refusal.remedy, recovery: { attempted_command: 'pm http [arguments omitted]', normalized_args: [], provided_fields: [] } } });
}
/** Execute through the native host renderer and structured expected-error boundary. */
export async function runCommand(command: string, ctx: CommandHandlerContext): Promise<unknown> {
  const controller = new AbortController();
  /** Make SIGINT a cancellation that cannot leave a partial observation. */
  const cancel = (): void => controller.abort();
  process.once('SIGINT', cancel);
  try {
    const flags = ctx.options; const item = text(ctx.args[0], 'The task id');
    const options = { workspace: ctx.pm_root, author: ctx.global.author, client: ctx.sdk?.client, operationId: flags.operation === undefined ? undefined : text(flags.operation, '--operation'), expectedRevision: number(flags.expectedRevision, '--expected-revision'), signal: controller.signal };
    if (command === 'probe add') return await addProbe(item, text(ctx.args[1], 'The probe name'), { url: text(flags.url, '--url'), method: flags.method === undefined ? undefined : text(flags.method, '--method'), headers: texts(flags.header, '--header'), body: flags.body === undefined ? undefined : text(flags.body, '--body'), boundary: flags.boundary === undefined ? undefined : text(flags.boundary, '--boundary'), maxBytes: number(flags.maxBytes, '--max-bytes'), timeoutMs: number(flags.timeoutMs, '--timeout-ms'), maxHeaders: number(flags.maxHeaders, '--max-headers'), responseHeaders: flags.responseHeader === undefined ? undefined : texts(flags.responseHeader, '--response-header') }, options);
    if (command === 'probe review') { requireInput(flags.allowMutation === true, 'Review requires --allow-mutation'); return await reviewProbe(item, text(ctx.args[1], 'The probe name'), text(flags.reason, '--reason'), options); }
    if (command === 'probe list') return await listProbes(item, options);
    if (command === 'send') return await (flags.dryRun === true ? preview : send)(item, text(ctx.args[1], 'The probe name'), options);
    if (command === 'contract set') {
      const shape = flags.jsonShape === undefined ? undefined : await readShapeFile(text(flags.jsonShape, '--json-shape'));
      return await setContract(item, text(ctx.args[1], 'The probe name'), { statuses: texts(flags.status, '--status').map(value => number(value, '--status')!), shape, headers: texts(flags.requireHeader, '--require-header'), maxLatencyMs: number(flags.maxLatencyMs, '--max-latency-ms') }, options);
    }
    if (command === 'compare') return await compare(item, { ...options, probe: ctx.args[1] });
    if (command === 'diff') return await differencePacket(item, { ...options, budget: number(flags.budget, '--budget') });
    if (command === 'missing') return await missingEvidence(item, options);
  } catch (error) {
    throw expected(error);
  } finally { process.removeListener('SIGINT', cancel); }
  throw expected(new HttpError('invalid', 'Unknown HTTP command'));
}
/** What each option means. A name that ends in "?" in the list of a command marks an option that it can go without. */
const OPTIONS = {
  url: 'Absolute http or https URL to request, up to 4096 characters, without user info or a fragment',
  method: 'GET, HEAD, OPTIONS, POST, PUT, PATCH or DELETE, default GET; a mutating method needs a review before a send',
  header: 'Request header as name=value, or name=@ENV_NAME for an opaque value; at most 32 of them',
  body: 'Request body as @ENV_NAME, the name of an environment variable; needs a mutating method and a review',
  boundary: 'Origin and path prefix that every request and redirect must stay in; default the origin of the URL',
  'max-bytes': 'Largest response body to read in bytes, 1 to 1048576, default 65536',
  'timeout-ms': 'Longest time to wait for the response in milliseconds, 1 to 60000, default 5000',
  'max-headers': 'Most response headers to read, 1 to 128, default 64',
  'response-header': 'Name of a response header to keep; repeat up to 32 times, default content-type, content-length, cache-control and retry-after',
  'expected-revision': 'Revision from your last read of the task; a newer one refuses the write',
  reason: 'Why the probe may change the target: 8 to 256 characters of letters, space and . , ; : -',
  operation: 'Your name for this send, 1 to 64 letters, digits, _ or -; the same name is never sent twice',
  status: 'Expected HTTP status code, 100 to 599; repeat it for 1 to 16 codes',
  'json-shape': 'Path of a JSON file of at most 16384 bytes whose structure the response body must have',
  'require-header': 'Name of a response header that the contract requires, in lowercase; repeat up to 32 times',
  'max-latency-ms': 'Longest allowed response time in milliseconds, 1 to 60000; without it there is no limit',
  budget: 'Most heuristic units of the packet, 256 to 1000000, default 1500; one unit is four serialized bytes',
} as const;
/** What each switch does. */
const SWITCHES = {
  'allow-mutation': 'Confirm that this probe may change the target; needed with --reason',
  'dry-run': 'Show the request that would be sent, and send nothing',
} as const;
/** What each argument means. */
const ARGUMENTS = {
  item: 'Id of the task that holds the probes, contracts and observations',
  name: 'Name of the probe, 1 to 48 letters, digits, _ or -, starting with a letter',
  probe: 'Name of the probe; without it every probe is compared',
} as const;
/** Register all commands, scalar fields and native output renderers. */
export function register(api: ExtensionApi): void {
  api.registerItemFields(FIELDS);
  const definitions = [
    ['probe add', ['item', 'name'], ['url', 'method?', 'header?', 'body?', 'boundary?', 'max-bytes?', 'timeout-ms?', 'max-headers?', 'response-header?', 'expected-revision?'], [], 'Declare a bounded request', 'pm http probe add task-id api --url https://example.com/api'],
    ['probe review', ['item', 'name'], ['reason', 'expected-revision?'], ['allow-mutation'], 'Record a separate mutation review', 'pm http probe review task-id api --allow-mutation --reason "Reviewed controlled fixture mutation"'],
    ['probe list', ['item'], [], [], 'List request declarations', 'pm http probe list task-id'],
    ['send', ['item', 'probe'], ['operation?', 'expected-revision?'], ['dry-run'], 'Explicitly send or preview one probe', 'pm http send task-id api --dry-run'],
    ['contract set', ['item', 'probe'], ['status', 'json-shape?', 'require-header?', 'max-latency-ms?', 'expected-revision?'], [], 'Set a bounded response expectation', 'pm http contract set task-id api --status 200 --json-shape shape.json'],
    ['compare', ['item', 'probe'], [], [], 'Compare historical observations', 'pm http compare task-id'],
    ['diff', ['item'], ['budget?'], [], 'Build a bounded historical difference packet', 'pm http diff task-id --budget 1500'],
    ['missing', ['item'], [], [], 'Name exact outstanding evidence', 'pm http missing task-id'],
  ] as const;
  for (const format of ['toon', 'json'] as const) api.registerRenderer(format, ctx => wire(ctx.result, format), { commands: definitions.map(([name]) => `http ${name}`) });
  for (const [name, args, strings, booleans, description, example] of definitions) {
    const flags: FlagDefinition[] = [...strings.map(entry => {
      const flag = entry.replace('?', ''), repeatable = ['header', 'response-header', 'require-header', 'status'].includes(flag);
      return { long: `--${flag}`, description: repeatable ? `${OPTIONS[flag as keyof typeof OPTIONS]}; can be repeated` : OPTIONS[flag as keyof typeof OPTIONS], value_type: 'string' as const, value_name: flag, repeatable, required: flag === entry };
    }), ...booleans.map(flag => ({ long: `--${flag}`, description: SWITCHES[flag], value_type: 'boolean' as const, required: flag === 'allow-mutation' }))];
    api.registerCommand(defineCommand({ name: `http ${name}`, description, intent: 'Context management for explicit HTTP investigations; observations are historical', arguments: args.map((arg, index) => ({ name: arg, description: ARGUMENTS[arg], required: name !== 'compare' || index === 0 })), flags, examples: [example], run: ctx => runCommand(name, ctx) }));
  }
}
