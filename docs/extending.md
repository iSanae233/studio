# Extending Sandclave without rebuilding Go

Sandclave has four extension planes. The first three are configuration or TypeScript/JS;
only the last one changes the binary.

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
- the shared address guard (`net.http.allow_private`) and the optional host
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
require the agent to hold `net.http`, and are subject to the same address guard
as `http.request` and `tools.http`.

## 3. Channel bridge

A chat platform that Sandclave does not compile in can be added as an external
adapter. The adapter translates the platform's events into this protocol and
receives replies; Sandclave needs no Go change:

```yaml
gateway:
  channels:
    - name: teams
      type: bridge
      agent: support
      path: /bridge/teams/
      deliver_url: http://127.0.0.1:9100/deliver
      secret: "${TEAMS_BRIDGE_SECRET}"
      token: "${TEAMS_BRIDGE_TOKEN}"   # optional bearer for deliver_url
```

Inbound (adapter → runtime):

```http
POST /bridge/teams/
X-Sandclave-Signature: sha256=<hex HMAC-SHA256 of the raw body>

{"from":"U123","chat_id":"C456","text":"hello","attachments":[]}
```

Outbound (runtime → adapter, with `media:` handles materialized to presigned `url` or inline base64 `data`):

```json
{"to":"C456","text":"...","attachments":[{"type":"image","mime":"image/png","url":"https://..."}]}
```

The HMAC is required. The adapter is trusted to relay the platform's sender
identity, but bridge handles are recorded as asserted; linking still requires
the normal in-channel `/link` challenge before a handle gets a profile scope.

## 4. Script packages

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
files: [greeting.ts]
```

Without a manifest, `*.ts` and `*.js` files load recursively in lexical order
(skipping dotfiles and `node_modules`). Packages and multi-file loop
directories (`agents.<name>.loop: ./loops/my-agent`, with automatic `entry`
inference) share the same bundle loader and also support relative imports
(`// af-import: ./helper`) and ES import sugar (`import { a } from './helper'`,
`import type ...`; `* as ns` is not supported). They are source composition
sharing the session's QuickJS-NG VM state and capability set. `package:<name>`
is also accepted directly as an agent's `loop:` reference. Editing a package
restarts the sessions that may import it.

## 5. What still needs Go

Compiled drivers remain compiled: a new LLM wire protocol, a new memory/vector
backend, a new search engine or shell provider, and new native Go *kinds* of safety
filter. Model-backed moderation uses `safety.classifiers` (`classifier:<name>`), and
scripted filters use `safety.script_filters` (`script:<name>`). The other workarounds are:

- OpenAI-compatible endpoints for a new model vendor (`provider: openai` +
  `base_url`);
- MCP or a declarative HTTP tool for a new search/API provider;
- the bridge for a new chat platform;
- TypeScript/JS packages for shared policy;
- a classifier prompt plus label policy or a `safety.script_filters` hook for moderation without recompiling.

## 6. Tenant controls

Four deployment-level switches close the product-level gaps without changing
the inference path:

```yaml
runtime:
  users:
    unregistered: reject        # drop unlinked handles instead of the service stratum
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

## 7. Test before deploying

```bash
sandclave validate -config sandclave.yaml
sandclave loop check loops/support.ts
sandclave loop test scenarios/refund.yaml
```

A scenario is data:

```yaml
agent: support
loop: ../loops/support.ts
llm:
  - match: refund
    text: "I can help with that."
messages:
  - from: alice
    text: "I need a refund"
expect_contains: ["help"]
```

`loop test` runs the real actor against fake LLM/tool/channel dependencies, so
it needs no credentials and no network. See `internal/looptest` for the full
scenario shape.

## Hooks and extension points

There is no hook registry. The engine dispatches three points itself, and everything else is a **naming convention the script calls**: a plugin contributes a global with the name its caller looks for, and that is the whole contract. The difference decides where a plugin's code has to live, so both are listed here.

### Dispatched by the core

These run on every turn whatever the loop does. Replacing the loop handler cannot uninstall them — that is the point of the first two.

| Point | Kind | Implemented by | Notes |
| --- | --- | --- | --- |
| `safety.ingress` | filter | Go, core-owned | Runs before the loop sees a message; may drop it, skip the turn, or rewrite the text. The baseline filters do not drop on ingress (`affect-guard` is egress-only); `classifier:<name>` and `script:<name>` filters can block, skip, or redirect. |
| `safety.egress` | filter | Go, core-owned | Runs before the reply reaches the channel; may drop it (with an optional core-authored fallback). |
| `gateway.route` | handler | a script chunk named by `gateway.route`, default `plugin:per_chat` | Sharded QuickJS-NG VMs (`gateway.router_workers`, default 4). Reads the message and returns a session address. A route handler may call only `inbox`, `deliver`, `runtime.triggers`, `router.state.*` and `log`; anything else is refused by name. |

### Naming conventions the script calls

These are ordinary globals, not entry points the engine invokes. The prelude or the loop calls them by name when the deployment configures that behaviour, and shadowing a builtin means defining the same global in `plugins/<name>.ts`.

| Configured as | Global the script must define | Called by |
| --- | --- | --- |
| memory profile `write: plugin:routing_table` | `memory_routing_table(record)` | the prelude's `memory.write` |
| memory profile `recall: plugin:recency` | `memory_recall_handler(query, opts)` | the prelude's `memory.recall` |
| memory profile `recall: plugin:semantic` | `memory_semantic_recall_handler(query, opts)` | the prelude's `memory.recall` |
| support chunk `plugin:token_budget` | `token_budget(messages, budget)` | the loop, when it wants prompt trimming |
| `gateway.route` `plugin:per_chat` | `route(msg)` / `loop()` | the router (`gateway.route` handler, not an agent session loop) |

> **What this section used to say**: It listed 26 hooks — `gateway.ingress`, `loop.before_turn`, `session.migrate`, `shell.before_exec`, `agent.start`, `core.on_reload` and others — with kinds, signatures and defaults, and stated that the core dispatched them. No dispatcher exists, so a plugin defining one of those names was silently never called. Two of them named builtins (`plugin:exec_policy` for `shell.before_exec`, `plugin:ttl` for `shell.teardown`) that were loaded into every session state and invoked by nothing; both are now removed. **Local shell commands are gated by the `shell.exec` capability and remote SSH sessions by `net.ssh` — there is no command policy filter.** Loops are restarted on a crash and hot-reloaded on a file change, which is what `session.resume` and `core.on_reload` were reaching for; a loop that needs to carry state across either uses `session.state.*`.
