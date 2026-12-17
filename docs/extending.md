# Extensions

Start with the integration you already have. For an existing Sandclave operation, check the [standard tools catalog](standard-tools.md) before writing a handler.

| What you have | Where to start |
| --- | --- |
| An HTTP endpoint | [Describe its parameters and credentials](#1-declarative-http-tools) |
| A service that speaks MCP | [Connect an MCP server](#2-mcp-servers) |
| Code shared by several loops | [Create a script package](#3-script-packages) |
| A new host capability or driver | [Check the Go integration points](#4-what-still-needs-go) |

Before enabling an extension, check [tenant permissions](#5-tenant-controls) and [test the behavior](#6-test-before-deploying).

## 1. Declarative HTTP tools

An external API becomes a model-visible tool with no custom script and no Go:

```yaml
tools:
  http:
    - name: crm_lookup
      description: Look up a customer by email address.
      method: GET
      url: https://api.example.com/v1/customers
      query:
        email: "{email}"
      auth:
        service: crm
      params:
        type: object
        properties:
          email: {type: string}
        required: [email]
      response: customer
      timeout: 15s
      hosts: [api.example.com]
```

The tool is registered as `http:crm_lookup`. The runtime owns:

- the JSON Schema the model sees;
- `{arg}` templating in the URL, query and JSON body;
- per-tenant credential resolution (`auth.service`; the value never reaches
  the model or the journal);
- the unified `net:` / `profiles.net` ACLs (defaulting to private/loopback refusal) and the optional host
  allow-list;
- the response cap and optional dotted-path selection (`customer.id`,
  `items[0].name`).

A non-GET tool defaults to `needs_confirm: true`; set it explicitly to change
that. Body templates preserve JSON types when a value is exactly `{arg}`.

Import an OpenAPI 3 document instead of writing every operation by hand:

```bash
sandclave tools import-openapi openapi.yaml -out tools.yaml \
  -base-url https://api.example.com -auth crm -prefix crm
```

The importer emits a `tools:` block for review; it does not fetch the spec at
runtime. Add `-read-only` to import only GET/HEAD.

## 2. MCP servers

MCP remains the arbitrary external-tool boundary. A stdio child or a
Streamable HTTP endpoint is declared under `mcp.servers`; its tools appear as
`<server>/<tool>`. In `self_hosted` mode, stdio (`command:`) servers are
rejected at validation unless they configure `sandbox:` (`env`, `image`, or
`rootfs`) or explicitly set `unsafe_host: true`; in `runtime.mode: hosted`, stdio
MCP servers are disabled and only Streamable HTTP (`url:`) is permitted. HTTP
servers accept a `token:` that may be a literal, `${VAR}`, or `cred:<service>`,
require the agent to hold `net.http`, and are subject to the same `net` ACLs
as `http.request` and `tools.http`.

## 3. Script packages

A package is a directory of version-gated TypeScript/JS source. Declare it and import it
from a loop:

```yaml
packages:
  greeting: ./packages/greeting
```

```ts
// af-prelude-version: 2
// af-import: greeting

function loop() {
  while (true) {
    const msg = session.inbox();
    session.send(Greeting.hello(msg.text));
  }
}
```

A package may contain `manifest.yaml` (or `manifest.yml`):

```yaml
name: greeting
version: "1"
prelude_api: 2
entry: index.ts
files: [greeting.ts, index.ts]
```

Without a manifest, `*.ts` and `*.js` files load recursively in lexical order
(skipping dotfiles and `node_modules`). Packages and multi-file loop
directories (`agents.<name>.loop: ./loops/my-agent`, with automatic `entry`
inference when `entry:` is omitted) share the same bundle loader and support
relative imports (`// af-import: ./helper`) and ES import syntax
(`import { a } from './helper'`, `import type { ... } from './types'`; `* as ns`
is not supported). They are source composition sharing the session's
QuickJS-NG VM state and capability set. `package:<name>` is also accepted
directly as an agent's `loop:` reference. Editing a package or any file in a
multi-file bundle restarts the sessions that use it.

The runtime also ships two built-in embedded packages: `sandclave:loops/v1` (ES-imported via `import { loops } from "sandclave:loops/v1"`, see [Script loops](standard-loops.md)) and `standard_tools` (loaded by `tool.use(...)` / `tool.set(...)` / `tool.builtin(...)`, or `// af-import: standard_tools`, see [Standard tools](standard-tools.md)).

## 4. What still needs Go

Compiled drivers remain compiled: a new LLM wire protocol, a new memory/vector
backend, a new search engine or shell provider, a new native chat channel driver,
and new native Go *kinds* of safety filter. Model-backed moderation uses `safety.classifiers` (`classifier:<name>`), and
scripted filters use `safety.script_filters` (`script:<name>`). The other workarounds are:

- OpenAI-compatible endpoints for a new model vendor (`provider: openai` +
  `base_url`);
- MCP or a declarative HTTP tool for a new search/API provider;
- the `webhook` channel (sync or async) for custom HTTP integrations;
- TypeScript/JS packages for shared policy;
- a classifier prompt plus label policy or a `safety.script_filters` hook for moderation without recompiling.

A `safety.script_filters` hook runs in a bare QuickJS-NG ES VM **without** the
session prelude (`session.*`, `llm.*`, `http.*`, `files.*`, `log.*`, and `json.*`
are unavailable) and exports `ingress(input: SafetyIngressInput): SafetyIngressResult`
and/or `egress(input: SafetyEgressInput): SafetyEgressResult` (see
[Types reference](types-reference.md#safetyingressinput)):

```ts
function ingress(input: SafetyIngressInput): SafetyIngressResult {
  if (/secret-token/i.test(input.message)) {
    return { drop: true, skip: true, refusal: "Blocked by policy.", reason: "token leak" };
  }
  return { text: input.message };
}

function egress(input: SafetyEgressInput): SafetyEgressResult {
  if (/secret-token/i.test(input.text)) {
    return { drop: true, fallback: "Response redacted.", reason: "token leak" };
  }
  return { text: input.text };
}
```

## 5. Tenant controls

Four deployment-level switches close the product-level gaps without changing
the inference path:

```yaml
runtime:
  identity:
    unregistered: reject        # drop unlinked handles instead of the service stratum
  users:
    push_same_tenant: true      # session.push_user may only target the current tenant
  credentials:
    engine_wide: maintenance    # credential.get() only in engine-fired turns
  admin:
    operators:                  # named admin tokens; X-Operator attributes actions
      alice: "${ALICE_ADMIN_TOKEN}"
```

The tenant lifecycle endpoints are `GET /admin/api/usage`,
`GET /admin/api/users/{id}/export`, `GET /admin/api/users/{id}/bundle`,
`POST /admin/api/users/import`, and
`DELETE /admin/api/users/{id}?confirm=<id>` (or `?confirm=true`). The delete
path removes the profile, handles, tokens, credentials, media grants, usage,
journal and file metadata; memory rows follow their store retention and
content-addressed blobs are reclaimed by the file GC. The admin API is still one authority level: the
operator names attribute actions, but they do not split read/write
permissions.

## 6. Test before deploying

```bash
sandclave validate -config sandclave.yaml
sandclave loop check loops/support.ts
sandclave loop test scenarios/refund.yaml
```

A scenario YAML declares the loop under test, mocked operations (`llm`, `tools`,
`shell`, `http`), inbound `messages`, and assertions (`expect_contains`,
`expect_not_contains`, `expect_tools`):

```yaml
agent: support
loop: ../loops/support.ts
llm:
  - match: refund
    text: "I can help with that."
tools:
  - name: http:crm_lookup
    result: { tier: "pro" }
messages:
  - from: alice
    text: "I need a refund"
expect_contains: ["help"]
expect_not_contains: ["error"]
```

`loop test` runs the real actor against fake LLM/tool/channel dependencies, so
it needs no credentials and no network. You can also run and diff scenarios interactively in Studio's **Playground → Replay & Eval** tab, or run zero-write **Test draft** directly from the **Projects** editor. See `internal/looptest` and `examples/ts-loop-starter` (`chat`, `file_reader`, `file_reader_expanded`, `bundle`) for the full scenario schema and starter examples.

## Hooks and extension points

There is no hook registry. The engine dispatches three points itself, and everything else is a **naming convention the script calls**: a plugin contributes a global with the name its caller looks for, and that is the whole contract. The difference decides where a plugin's code has to live, so both are listed here.

### Dispatched by the core

These run on every turn whatever the loop does. Replacing the loop handler cannot uninstall them — that is the point of the first two.

| Point | Kind | Implemented by | Notes |
| --- | --- | --- | --- |
| `safety.ingress` | filter | Go, core-owned | Runs before the loop sees a message; may drop it, skip the turn, or rewrite the text. The baseline filters do not drop on ingress (`affect-guard` is egress-only); `classifier:<name>` and `script:<name>` filters can block, skip, or redirect. |
| `safety.egress` | filter | Go, core-owned | Runs before the reply reaches the channel; may drop it (with an optional core-authored fallback). |
| `gateway.route` | handler | a script chunk named by `gateway.route`, default `plugin:per_chat` | Sharded QuickJS-NG VMs (`gateway.router_workers`, default 4). Reads `session.inbox(): RouterInboxItem` and delivers via `af.op({ type: "deliver", agent, key, message, kind?, identity_group? })`. Exposed globals are `router.state`, `session.inbox`, `af`, `log`, `runtime`, and `json` (see [RouterGlobals](types-reference.md#routerglobals)); anything else is refused by name. |

### Naming conventions the script calls

These are ordinary globals, not entry points the engine invokes. The prelude or the loop calls them by name when the deployment configures that behaviour, and shadowing a builtin means defining the same global in `plugins/<name>.ts`.

| Configured as | Global the script must define | Called by |
| --- | --- | --- |
| memory profile `write: [plugin:routing_table]` | `memory_routing_table(record: MemoryRecord \| null): MemoryRouteTarget[]` | the prelude's `memory.write` |
| memory profile `recall: plugin:recency` | `memory_recall_handler(query: MemoryRecallQuery \| null, opts?: MemoryRecallOpts \| null): StoreRecord[]` | the prelude's `memory.recall` |
| memory profile `recall: plugin:semantic` | `memory_semantic_recall_handler(query: MemoryRecallQuery \| null, opts?: MemoryRecallOpts \| null): StoreRecord[]` | the prelude's `memory.recall` |
| support chunk `plugin:token_budget` | `token_budget(messages: ChatMessage[], budget?: number): ChatMessage[]` (default `6000`) | the loop, when it wants prompt trimming |
| `gateway.route` `plugin:per_chat` | `loop()` | the router (`gateway.route` handler, not an agent session loop) |

> **Note**: Only `safety.ingress`, `safety.egress`, and `gateway.route` are dispatched directly by the core. Local shell commands are gated by `shell.exec` and remote SSH by `net.ssh` (there is no command-policy hook); use `session.state.*` for state that must survive crashes or hot reloads.
