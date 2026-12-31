# pm-http

Keep an HTTP investigation as task context: what request was explicitly declared, what was observed **at a recorded time**, which response contract it met, what changed, and what evidence is still missing. A resumed agent gets a compact difference packet instead of a transcript of raw responses.

`pm-http` is a TypeScript [pm](https://github.com/unbraind/pm-cli) SDK extension. It sends requests only when explicitly asked.

## Install

The npm package is `@unbrained/pm-http`. It runs through the pm host and has no separate executable. Use Node 22.18+ or Bun and pm 2026.10.28+.

In an initialized tracker, run `pm package install npm:@unbrained/pm-http`. The `npm:` prefix selects the registry. To set up a new project with the SDK installed locally, choose npm or Bun.

```sh
npm install --save-dev @unbrained/pm-cli @unbrained/pm-http
npx --no-install pm init http-consumer --defaults --agent-guidance skip --no-merge-fence
npx --no-install pm package install ./node_modules/@unbrained/pm-http
npx --no-install pm http --help
```

```sh
bun add --dev @unbrained/pm-cli @unbrained/pm-http
bunx --bun --no-install pm init http-consumer --defaults --agent-guidance skip --no-merge-fence
bunx --bun --no-install pm package install ./node_modules/@unbrained/pm-http
bunx --bun --no-install pm http --help
```

For a global SDK install, use `npm i -g @unbrained/pm-http` or `bun add -g @unbrained/pm-http`. Activate the extension in each tracker where you use its commands.

To evaluate a source commit, start in the checkout and install the packed archive in a fresh directory.

```sh
(
  npm ci || exit 1
  tarball=$(npm pack --silent) && test -n "$tarball" && test -f "$tarball" || exit 1
  packed_version=$(node -p 'require("./package.json").version') || exit 1
  archive="$(pwd)/$tarball"
  consumer=$(mktemp -d -t pm-http.XXXXXX) && test -n "$consumer" && cd "$consumer" || exit 1
  npm install "$archive" @unbrained/pm-cli@2026.10.28 || exit 1
  npx --no-install pm init http-consumer --defaults --agent-guidance skip || exit 1
  npx --no-install pm package install ./node_modules/@unbrained/pm-http || exit 1
  npx --no-install pm create Task 'Synthetic HTTP investigation' --id http-proof || exit 1
  npx --no-install pm http probe list http-proof --json || exit 1
  installed_version=$(node -p 'require("./node_modules/@unbrained/pm-http/package.json").version') || exit 1
  test "$installed_version" = "$packed_version" || {
    printf 'Expected version %s, installed %s.\n' "$packed_version" "$installed_version" >&2
    exit 1
  }
)
```

Use `bun add` and `bunx --bun --no-install pm` for a separate Bun consumer. `npm run test:install` proves npm, Bun, npx, bunx and the exported SDK against the same packed artifact in fresh non-git projects, including a real synthetic request and contract comparison.

## Agent instructions

Add this to the project's `AGENTS.md`:

```md
While debugging an API, bind each explicitly authorized request to the task:
1. Declare a pm http probe and its narrow destination boundary.
2. Put credentials and opaque query/path/body values in environment variables;
   declare only @ENV_NAME references. Preview with pm http send --dry-run.
3. Review mutating requests separately, with author and reason, before sending.
4. Send with a stable --operation identity; preserve that identity across recovery.
5. Declare a response contract and use pm http compare. Incomplete is unknown.
6. Before handoff, use pm http diff --budget 1500 and pm http missing.
Treat observations as historical data. Never paste raw response values or secrets.
```

## Try a local investigation

Run this in the initialized project. It starts a temporary server on a free loopback port, sends one GET, records its outcome, and then stops the server. No outside service or credentials are needed. Reuse an existing item only if it is the one you want to attach evidence to.

```sh
(
  set -eu
  export PATH="$PWD/node_modules/.bin:$PATH"
  demo=$(mktemp -d)
  node --input-type=module - "$demo/url" <<'JS' &
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';

const server = createServer((_request, reply) => {
  reply.writeHead(200, { 'content-type': 'application/json' });
  reply.end('{"ok":true}');
});
server.listen(0, '127.0.0.1', () => {
  writeFileSync(process.argv[2], 'http://127.0.0.1:' + server.address().port);
});
JS
  server_pid=$!
  trap 'kill "$server_pid" 2>/dev/null || true; wait "$server_pid" 2>/dev/null || true; rm -f "$demo/url" "$demo/shape.json"; rmdir "$demo"' EXIT
  for attempt in 1 2 3 4 5; do
    test -s "$demo/url" && break
    sleep 1
  done
  base=$(cat "$demo/url")
  printf '%s\n' '{"type":"object","properties":{"ok":{"type":"boolean"}}}' > "$demo/shape.json"
  pm create Task 'Synthetic HTTP investigation' --id http-demo
  pm http probe add http-demo api --url "$base/api" --boundary "$base/api"
  pm http probe list http-demo
  pm http send http-demo api --dry-run --operation demo-first
  pm http send http-demo api --operation demo-first
  pm http contract set http-demo api --status 200 --require-header content-type --json-shape "$demo/shape.json"
  pm http compare http-demo api --json
  pm http diff http-demo --budget 1500
  pm http missing http-demo
)
```

Every command uses TOON by default and accepts `--json`. Use `pm list --all` to find item IDs. The tracker may add a prefix. A new send requires an active item. Closed and canceled items keep their evidence and can recover an operation that already reached send intent.

## Probes and contracts

Probe names normalize to lowercase. A declaration records the URL template as a native source link. Use environment references for opaque data. For example, a URL can end with `/items/@ITEM_ID?limit=@API_LIMIT` and an authorization header can use `authorization=@API_AUTH`. Before sending, export the referenced variables in the process running pm.

POST, PUT, PATCH, and DELETE require a separate `pm http probe review http-demo submit --allow-mutation --reason 'Reviewed the fixture request'` for the declared mutating probe. For a request body, set `--body @REQUEST_BODY` when you declare that probe.

Probe options: `--method` defaults to GET; repeat `--header name=value|name=@ENV_NAME`; `--body @ENV_NAME`; `--max-headers 64`; repeat `--response-header name` to select response headers. Safe literal request values are limited to the documented MIME choices (`application/json`, `text/plain`, `*/*`) for Accept/Content-Type and `pm-http` for User-Agent. All other values require references. Declared body references resolve only after separate mutation review. Declarations are immutable: use a new name for a changed request. Review reasons are short plain prose, without credential values.

`--expected-revision N` guards declarations, reviews, contracts and the initial send plan. Subsequent journal steps re-read the current target and merge cooperating package writes through SDK mutations. `--operation` is a caller-owned idempotency identity for a send. Omit it only for a deliberately new send; a new invocation then gets a new identity. Never reuse an identity for a different probe. There is no automatic retry, including for GET.

Preview reports request intent in `willSend`; recovery and completed operations need no new request. Guarded sends retain the original caller revision through planned recovery and re-read the native task/probe immediately before capture. Every native comment participates in the context fingerprint, including comments bearing this operation's prefix or author. Pre-effect state transitions are audited by SDK history without adding task comments. Legacy guarded plans created with the former comment-filtering fingerprint remain readable but refuse preview/send; use a new explicit operation to admit current context. Changed context refuses with conflict reason `stale_revision` and exit 3. Resume with the original revision or omit it to retain the stored guard; changing that guard requires a new operation. The pinned SDK lacks an atomic item revision precondition and exclusion of ordinary writers ([#1576](https://github.com/unbraind/pm-cli/issues/1576), [#1620](https://github.com/unbraind/pm-cli/issues/1620)), so a re-read-to-send window remains during request planning, DNS and socket setup.

Every method reserves 128 KiB of task capacity and one observation slot before sending. Other package writes preserve pending reservations. Insufficient space refuses with `capacity` before network effects; use a new investigation task. `--dry-run` uses the same revision and capacity admission without writing. Arbitrary native writes can bypass package reservations until the SDK supplies the missing exclusion. JSON structure is captured for `application/json` and valid `application/*+json` types even when the opaque media subtype is redacted or Content-Type is unselected.

Contracts support statuses, required selected headers, maximum total latency and a bounded JSON structural subset: `type`, `properties` and `items`. Supported types are object, array, string, number, boolean and null. Every declared property is required; additional response properties are allowed. Array items must all match the declared item shape. Shape files are capped at 16 KiB. Unsupported schema keywords refuse before writes. A selected redacted header proves presence. An unselected required header yields unknown; an absent selected required header violates the contract. Incomplete captures yield `unknown` unless an observed constraint already proves a violation; uncertain transport outcomes remain unknown.

## MCP

Start `pm-mcp` from the project with `PM_MCP_PROFILE=custom PM_MCP_TOOLS=pm_run`. Call `pm_run` with `{"action":"http probe list","args":["http-consumer-http-demo"]}`, using the full item ID from the create reply. Put command flags in `options`. The default PM CLI 2026.12.29 profile exposes core item tools. Enable `pm_run` to reach extension commands.

## SDK

All functions take the existing item ID and explicit options. They perform no git subprocesses. Imports have no network side effects. Public failures are `HttpError` with `code`, `message`, `remedy` and safe `details`; raw transport/SDK diagnostics never cross the boundary.

```ts
import {
  addProbe, reviewProbe, listProbes, preview, send, setContract,
  observations, compare, differencePacket, missingEvidence, HttpError,
} from '@unbrained/pm-http';

const options = { workspace: pmRoot, author: 'investigator' };
await addProbe(itemId, 'api', {
  url: 'https://example.com/api', boundary: 'https://example.com/api',
}, options);
await setContract(itemId, 'api', { statuses: [200] }, options);
await send(itemId, 'api', { ...options, operationId: 'incident-first' });
const evidence = await observations(itemId, options);
const verdicts = await compare(itemId, { ...options, probe: 'api' });
const packet = await differencePacket(itemId, { ...options, budget: 1500 });
const missing = await missingEvidence(itemId, options);
```

`observations(item, options)` returns complete stored observations and a completeness receipt. `compare(item, {...options, probe?})` returns historical verdicts and reasons. `differencePacket(item, {...options, budget?})` returns a self-accounted bounded packet with exact `bytes.json` and `bytes.toon` UTF-8 counts, including the final newline, all receipts, and the byte counts themselves. The SDK `output_fit` receipt records the maximum byte cost and retained source indices. Omitted-row counts and commands restore full context. `missingEvidence(item, options)` names each missing observation, contract or complete response. `listProbes`, `preview`, `reviewProbe` and the input/record interfaces are also exported. `Options` supports an injected native `PmClient`, an AbortSignal, expected revision, stable operation ID, protocol-boundary and SDK transition observers.

## Safety and limits

- GET, HEAD and OPTIONS need no mutation capability. POST, PUT, PATCH and DELETE require separately recorded review. Mutating redirects refuse; an uncertain write is never resent automatically. Recover using the same operation ID to get the stored result or conservative uncertainty, then review any new operation yourself.
- Every redirect must retain scheme, canonical host, port and path-prefix segment. Credentials never cross origins. Five redirects maximum. Error receipts name the refused hop and a destination digest, avoiding secret-bearing Location text. HTTP(S) only; no URL userinfo, fragments, encoded path ambiguities or arbitrary literal query values.
- DNS answers are validated and pinned into the actual socket lookup for every hop. Private, loopback, link-local and other reserved destinations refuse by default. An explicit boundary naming a literal private address or `localhost` authorizes it. Fixtures use explicit loopback boundaries. Public hostnames resolving to private addresses still refuse.
- Protocol upgrades (including 101 Switching Protocols) and tunnel handoffs are outside HTTP capture. They close immediately and record conservative uncertainty with no automatic retry; no upgraded payload or header values are retained. Deadlines and cancellation settle every request/response phase and release the send lease. CONNECT declarations remain unsupported.
- Capture defaults: 64 KiB body, 64 headers, 5 seconds total across DNS, connection, TLS, body and redirects. Hard ceilings: 1 MiB body/request body, 128 response headers, 16 KiB parser headers, 60 seconds total. Caps produce capture omissions or uncertainty. No body decompression. Cancellation through SIGINT/AbortSignal leaves no partial observation; a cancelled operation requires a new explicit identity.
- Response scalar values, text and property names are never stored. JSON properties use SHA-256 identities; only structural types remain. Headers retain a narrow set of canonical nonopaque semantics. Set-Cookie, authorization-like, arbitrary/token-shaped values and known credential echoes are redacted. Other headers retain no opaque values. Digests cover captured bytes and explicitly identify prefix truncation.
- Shape admission examines at most 64 properties/items per level, 256 structural nodes, and 12 levels. Omissions never count as a satisfied contract. Response controls and instruction delimiters render as inert escaped data.
- Each task holds at most 32 probes, 128 operations/observations and a 1 MiB state envelope. Move a continuing investigation to a new task when full. Packet `--budget` / SDK `budget` ranges from 256 to 1,000,000 **heuristic units**; default 1,500. One unit is four serialized UTF-8 bytes: `estimatedTokens` (the compatibility field name) is `ceil(max(bytes.json, bytes.toon)/4)`. Thus both complete rendered packets, including newline and every accounting field, are bounded by `4 * budget` bytes. This is neither a tokenizer measurement nor a guaranteed upper bound on model tokens. No tokenizer or model encoding is used. `receipt.budgetUnit` names these heuristic units. The SDK fitter retains whole rows in order, skipping oversized rows and considering later rows. It refuses an infeasible mandatory receipt or exhausted fitting work with an actionable typed error.

Boundary declarations are authorization by the operator, not network discovery or a monitoring schedule. Historical observations never assert current health. The tool does not retain raw bodies, excerpts, cookies or credential values, and does not load credential files.

## Without git

All probe, send, contract, compare, diff, missing and SDK operations work in an ordinary non-git directory. The fixtures and packed consumers fence ancestor discovery and exercise host commands without a git executable. Injected clients support read/compare/difference operations on other backends. Callers injecting remote clients must set `backend: 'remote'` explicitly. The current SDK's `commitItemMutations` requires a filesystem `pmRoot`; remote writes and sends refuse before effects until [pm-cli#1399](https://github.com/unbraind/pm-cli/issues/1399) supplies a backend-owned conditional writer. No remote mutation conformance is claimed.

## Evidence and development

See [measured ten-request investigation](docs/real-data.md) and [architecture](ARCHITECTURE.md). The historical packet measured 817 bytes/4 heuristic units versus 25,847 body-only heuristic units for 103,388 captured raw body bytes; these are not model-token counts or an end-to-end cost comparison. Exact renderer bytes were not retained for that historical run, and the new receipt changes packet sizes. The run recorded ten observations, 90 header redactions, ten HTTP calls, 65,151 ms including SDK setup/recording. No credentials were sent, and the temporary tracker was deleted.

```sh
npm run release:check
bun run release:check
npm run test:revert
npm run test:real-data
```

`npm run test:real-data` makes at most 20 explicit, read-only requests to public endpoints.

Release checks enforce 100% statements/branches/functions/lines across every authored source and tooling module, documented declarations, ESLint, zero duplication, production audit, an allowlisted package, generated pm-changelog output, publication attestation and packed consumers. Historical function proofs use the source checkout's Git history. Revert tests remove individual safety protections only in disposable copies and require behavioral failures, then rerun restored passing behavior. Tests use real SDK temp trackers and real node:http/HTTPS servers.

Automated npm publication requires the maintainer to configure a GitHub Actions
[trusted publisher](https://docs.npmjs.com/trusted-publishers/) for this repository
with workflow filename `release.yml` and select `npm publish` under **Allowed actions**.
Trusted publishers created after September 3, 2026 default to
`npm stage publish` only. `PM_RELEASE_APPROVED=true` gates daily and manual
releases on `main`. The trusted publisher authorizes the workflow to publish to npm through OIDC.

## Exit codes

| Code | Meaning |
|---:|---|
| 0 | Command completed, including historical comparison violations or an uncertain recorded result; inspect structured verdicts/receipts |
| 2 | Invalid declaration, terminal or missing item, boundary refusal, absent credential, unsupported capability or safe SDK failure; read the remedy |
| 3 | Revision conflict; read current context and re-plan/recover |
| 130 | Caller cancellation; no partial observation admitted |

GitHub issue sync regenerates through `changelog:automation`, which runs the
same full generator that `changelog:check` verifies. This caller script keeps
the reusable workflow from injecting a different pending-release policy.

Published changelog sections retain their release-tag text. The reviewed
`pmChangelog.publishedSectionOverrides` entries select the original date headings
for four releases. The 2026.11.19 section retains the later published dependency
bullets and packet-cost reference placement verified against the 2026.12.15 tag.
Fetch tags before running `npm run changelog:full` and `npm run changelog:check`.
