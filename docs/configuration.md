# Configuration

Start with the setting you want to change. When a value surprises you, [inspect the effective settings](#inspect-effective-settings) before editing the file.

- **Reply behavior** — [Agents](#agents) choose a loop, [model](#models--named-llm-providers) and [profiles](#profiles--reusable-configs).
- **Connections** — [Channels](#gateway--one-shared-http-listener) receive messages. [Admin API](#admin-api) and [Studio](#studio--agent-builder-playground-and-trace) control management access and traces.
- **Storage and execution** — Choose [memory backends](#memorybackends--backend-instances), a [shell profile](#shell-profile) and a [sandbox](#runtimesandbox--how-shell-jobs-run).
- **Deployment** — Start with a [single file](#file-skeleton) or a [directory](#config-directories--config-dir). Check [topology](#topology) before scaling out.

## Inspect effective settings

Run these commands in the directory created by [Quick start](quick-start.md), with `sandclave` on your path. Replace `assistant` with your agent’s name.

```bash
sandclave config explain -config . -agent assistant
sandclave config explain -config . -field runtime.sessions.idle_unload
```

To compare environments, run `sandclave config diff -config . -against ../staging -agent assistant`. Reports cover session and egress limits plus the agent’s model, history budget, capabilities, shell profile and persistent flag. A source of `resolved` means the decoded value cannot distinguish an omitted field from an explicit zero.

In Studio, **Limits & Presets** shows host startup limits separately from saved YAML. Omitting `runtime.limits.ephemeral_per_tenant` selects 16 and omitting `runtime.sessions.idle_unload` selects 30 minutes. Explicit zero disables the corresponding cap or unload timer. Virtual cells have separate limits.

## Configuration Guide

Define agents and their connections in `sandclave.yaml` or a [configuration directory](#config-directories--config-dir). Leave out `agents` to start with an empty instance. Every agent referenced by a channel or trigger must exist.

### Secrets: env references, the credential store, and honest degradation

Secret-bearing fields (such as `models.*.api_key`, `search.engines.*.api_key`, `gateway.channels[].token`/`secret`/`encrypt_key`, `memory.backends.*.config.url`/`password`/`api_key`, `media.s3.*`, `files.s3.*`, `profiles.ssh.*.password`, `mcp.servers.*.token`, `runtime.admin.operators.*`, `runtime.cells.telegram_manager.*`, `runtime.sandbox.signing_key`, and `observability.tracing.*`) accept three forms:

- a literal value,
- `${VAR}` (or `${VAR:-default}`) — resolved from the process environment, with the credential store (by the same name) as fallback,
- `cred:<service>` — resolved from the credential store only.

On the **configdir** path these stay as lazy references and resolve at consumer construction; on the single-file `-config` path the whole document is byte-expanded at load (legacy behavior, unchanged). Resolution order is env → credential store → unresolvable. The degradation policy is uniform: an unresolvable credential on an *optional* component (a search engine, a telegram/github channel, a memory backend, the S3 media store) **skips that component with a warning naming the credential** — never a boot failure. A model `api_key` is *not* optional: the model stays configured and the first LLM call fails with a clear error naming the unresolved credential. `runtime.credentials.enabled=false` (or no store) makes `cred:` references unresolvable, feeding the same policy.

### File skeleton

```
version: "1"

runtime:      { ... }   # instance-wide: persistence, admin, cluster, log_plane,
                        #   identity, credentials, users, region, timezone_offset_hours
models:       { ... }   # named LLM providers
memory:       { ... }   # instance-wide backend instances
profiles:     { ... }   # reusable configs: memory/, safety/, shell/, ssh/, net/, agent/
safety:       { ... }   # model-backed classifiers & sandboxed script_filters
gateway:      { ... }   # one shared listener + its channels
mcp:          { ... }   # MCP servers
tools:        { ... }   # global tool policy + declarative tools.http
search:       { ... }   # web-search engines
browser:      { ... }   # Playwright headless browser (browser.*)
net:          { ... }   # unified outbound connection ACL policy
media:        { ... }   # blob store backend: fs (default) | s3
files:        { ... }   # user-scoped file store: fs (default) | s3, scratch TTL
audit:        { ... }   # message journal: enabled, retention_days
usage:        { ... }   # per-user token ledger: quota, events, retention
pricing:      { ... }   # per-model & worker cost rates for usage accounting
observability: { ... }  # OTLP / Langfuse trace export
environments: { ... }   # declared sandbox toolchains (image/rootfs/packages)
triggers:     [ ... ]   # scheduled / event tasks the engine fires
prompts:      { ... }   # deployment-wide prompt registry
agents:       { ... }   # the agents themselves
plugins:      { ... }   # plugin dir, capability ceiling
packages:     { ... }   # named script package directories (package:<name>)
```

### Philosophy

YAML defines *topology* — what exists and how it's wired. Behavior lives in TypeScript/JS plugins. Parameters live in YAML. This separation means a working chatbot is a ~12-line YAML with zero code, while every point in the pipeline remains overridable.

> **Strict parsing**: `KnownFields(true)` means every unknown key is a boot error. There are no "ignored" typos.

### Config directories (`-config <dir>`)

As an alternative to the single file, pass a directory to `-config <dir>` to load the directory layout; a directory that holds only an `sandclave.yaml` (what `sandclave init DIR` writes) loads that file. Every fragment decodes under the same strict validation, and validation runs *after* the merge, so cross-file references check exactly as they do in the single file. The config source — the file's directory or the directory itself — is the resolution base for every relative path (loops, instructions, prompt `file:` paths, the router route, persistence, sqlite backend paths, shell `key_file`, `plugins.dir`, `media.dir`). This is true for a single file too: `sandclave run -config deploy/sandclave.yaml` resolves `./loops/x.ts` beside that file, regardless of the shell's working directory.

```
<dir>/
  system.yaml       # required: top-level config minus agents/channels
  channels.yaml     # optional: channels: [...]
  profiles/*.yaml   # optional: one agent per file (sorted glob)
  triggers/*.yaml   # optional: triggers: [...] (merged sorted, later file wins)
```

A `profiles/*.yaml` file is an agent config plus a `name` and a `spawn` flag: `spawn: false` (or absent) routes it to `agents`, `spawn: true` routes it to `profiles.agent` (a spawn template, including its `extras` and `credentials` allow-list — spawned children see both). Agent-only fields (`persistent`) on a spawn profile are boot errors. A trigger is `{name, kind, event{channel, match} | cron | every, run_on_boot, target{profile}, payload}` — `every:` and `cron:` triggers are executed *by the engine* (see `triggers` below), and the merged list is served to loops as data via `runtime.triggers()`. A directory deployment re-reads `triggers/*.yaml` on a poll, so editing a schedule takes effect without a restart.

## Full Config Reference

### `runtime` — instance-wide tuning

| Key | Type | Default | Description |
| --- | --- | --- | --- |
| `vm.memory_limit` | string | 64MiB | Soft per-state memory guard (`b`/`kb`/`mb`/`gb`/`MiB`/`GiB`; empty = `64MiB`, explicit `"0"` disables) for the embedded QuickJS-NG/wazero JS/TS VM. Caps oversized string and collection allocations, surfacing as a script out-of-memory error |
| `vm.instr_budget` | int | 5000000 | Per-resume CPU watchdog instruction tick limit for QuickJS-NG VM states (`0` disables) |
| `scheduler.workers` | int | 8 | Op-pool size. This is the only place it is set |
| `persistence` | string | sqlite://./data/sandclave.db | Where the message journal, the token ledger and its per-call detail, and the engine’s key/value rows (file trees, session state, route state, shell handles) live. When `persistence` is set (or `topology: regional`), session timers are also persisted in `scheduled_timers`; otherwise timers live in memory only |
| `config_store` | string | file | Where Studio mutations persist config: `file` (default, writes YAML) or `database` (stores mutable config in the runtime DB for clustered fleets) |
| `topology` | string | single | The deployment tier: `single` (one process) or `regional` (several instances in one region sharing one PostgreSQL). Unset means `single`. The tier decides which other settings are valid; boot refuses one it cannot honour. See [Topology](#topology) |
| `mode` | string | self_hosted | Execution security posture: `self_hosted` or `hosted`. `hosted` mandates `plugins.enforce_capabilities: true`, rejects stdio `mcp.servers.*.command`, and denies unclassified actions (`kind: ""`) by default |
| `zone` | string | "" | Availability-zone label inside the region (letters, digits and `. _ -`, at most 32 characters). Reported in metrics and `/admin/api/state`; it is a label, never a routing decision |
| `shutdown_grace` | duration | 5s regional · 0 single | How long a shutdown first reports unready and keeps serving before the listeners close, so a load balancer can drain and an in-flight turn can finish. `0` disables the wait |
| `sessions.idle_unload` | duration | 30m | Unload a conversation after this long without activity. Its VM locals are gone; `session.state.*` survives, and the next message recreates the session. The session id is not retired and its lease is released. `0` disables unloading |
| `admin.cors_origins` | list | \[\] | Exact browser origins allowed to call `/admin/api/*` (a custom frontend or another browser client). Studio does not need it: the desktop app and the web app's local proxy call the API same-origin. Empty keeps the API same-origin only; `"*"` is refused. Preflight is answered before the bearer check |
| `admin.socket` | string | "" | Adds a local-only admin listener: a unix socket path on Unix (relative paths resolve against the config directory) or a named pipe such as `\\.\pipe\sandclave-admin` on Windows. The bearer token is still required |
| `admin.tcp` | bool | true | Serve the admin plane on the HTTP listener (`gateway.listen`), under `/admin/` plus `/healthz`, `/readyz` and `/metrics`. `false` serves it only on `admin.socket`; at least one transport must remain. There is no `admin.listen`: the admin plane has no port of its own, and a config that sets one is refused |
| `admin.operators` | map | {} | Named admin tokens (`name: token`), each with the same authority as `ADMIN_TOKEN`. Requests are attributed to the name in logs. Values may be `${VAR}` or `cred:<service>` references, resolved at boot; an unresolvable one is skipped with a warning |
| `limits.sessions_per_tenant` | int | 0 | Caps live sessions per tenant at the supervisor's spawn boundary (routed first contact and `agent.spawn`). 0 disables |
| `limits.ephemeral_per_tenant` | int | 16 | Caps concurrent one-turn sessions per user (the OpenAI channel's default session kind). Separate from `sessions_per_tenant`, so stateless traffic cannot consume conversation slots. It needs a user to count against, so requests with no user (an `openai` channel with `auth: key` or `none`) are not limited by it. 0 disables |
| `limits.egress_per_minute` | int | 0 | Caps `http.request` and mail ops per tenant per minute (fixed window). 0 disables. Op-pool fairness between tenants is always on and not configurable |
| `studio.enabled` | bool | true | Expose `/admin/api/studio/*` (builder, playground, trace). The API is inert without the admin token; `false` answers 503 |
| `studio.workspace` | string | <config dir>/studio | Where a single-file deployment writes studio loops and prompts. A directory deployment writes its own `loops/`, `prompts/` and `profiles/` instead |
| `studio.trace_events` | int | 2000 | Events retained per session for the trace timeline (bounded ring, oldest dropped) |
| `studio.trace_sessions` | int | 200 | Session trace rings retained; the least recently active is evicted beyond this |
| `studio.local_trace_details` | bool | true | Default operation details for bundled desktop workspaces only. Set to `false` for metadata only unless a Playground message requests details. Standalone servers ignore this setting. |
| `studio.trace_payloads` | bool | false | Record messages, replies, operation inputs and results across sessions. Can expose secrets. Leave off for [local debugging](testing.md#read-a-trace). Exit codes, timeouts, HTTP status, latency and token counts remain available by default |
| `studio.chat_timeout` | duration | 120s | How long one playground turn may wait before it returns with partial replies and `timed_out` |
| `identity.enabled` | bool | false | Mint a stable user UUID per inbound; rewrites `from` to `user:<uuid>`, enabling `session.push_user`. Turning it on re-scopes existing state — see the note below the table |
| `identity.persistence` | string | <persistence dir>/identity.db | SQLite path or PostgreSQL DSN for the identity registry (defaults to `runtime.persistence`) |
| `identity.require_registration` | bool | true | Keep an unlinked handle in the shared service stratum (no personal scope, no quota identity) until it is linked to a profile. `false` auto-claims a profile on first contact |
| `identity.unregistered` | string | allow | What happens to a sender with no profile: `allow` keeps serving them in the shared stratum; `reject` drops the inbound and asks them to register or link |
| `credentials.enabled` | bool | false | Encrypted per-tenant credential store backing `auth: { service: "..." }` |
| `credentials.persistence` | string | <persistence dir>/credentials.db | SQLite path or PostgreSQL DSN for the credential store (defaults to `runtime.persistence`) |
| `credentials.master_key_env` | string | CREDENTIALS\_MASTER\_KEY | Env var holding the master key (read at boot, never from the file) |
| `credentials.engine_wide` | string | allow | Gates `credential.get()`, the op that returns a raw secret to scripts. `allow` (or empty) lets an agent read what its `credentials:` list names; `maintenance` restricts it to engine-fired turns (boot, scheduler, triggers), so a tenant turn never sees an engine-wide secret. The per-tenant path, `auth: { service: "..." }` on `http.request` and `tools.http`, never returns the value |
| `users.enabled` | bool | false | Serve the public `/v1/users` API on the gateway listener (requires `identity.enabled`) |
| `users.registration` | string | open | `open` or `invite` (single-use codes from `POST /admin/api/users/invites`) |
| `users.link_ttl` | duration | 10m | How long a channel-link code stays valid |
| `users.push_same_tenant` | bool | false | Make `session.push_user` refuse targets other than the current turn's tenant. Set it for a multi-tenant chat product |
| `users.jit_provisioning` | bool | true | Create a profile on a verified first OIDC login; `false` refuses unknown subjects until an operator provisions them |
| `users.cors_origins` | list | \[\] | Exact browser origins allowed to call `/v1/users/*` |
| `users.oidc.issuer` · `audience` · `jwks_url` | string | — | Identity provider verification (see *Identity provider* below) |
| `users.oidc.subject_claim` · `email_claim` · `name_claim` | string | sub · email · name | Token claims that carry the identity and the provisioned profile's fields |
| `cluster.session_ttl` | duration | 30s | How long a session claim survives without renewal |
| `cluster.poll_interval` | duration | 250ms | How often an instance looks for messages waiting for the sessions it owns — the added latency of a message that arrives on the wrong instance |
| `region` | string | "" | Names the region this instance serves: a metric label `region`, a field in `/admin/api/state`, and part of the instance registry. A region is one independent cell, not a shard of a global deployment |
| `log_plane.persistence` | string | "" | A directory for the append-only planes — the message journal and the per-call usage detail — written as one JSONL file per UTC day. Empty keeps both in the runtime store |
| `timezone_offset_hours` | float | 0 | UTC offset cron triggers are matched in (e.g. `8`, `-5.5`); `every:` is unaffected |
| `cells.*` | object | — | Virtual-cell multi-tenancy (`enabled`, `persistence`, `telegram_webhook_prefix`, `shared_models`, `shared_shell_profiles`, `default_shell_profile`, `default_max_agents/channels/sessions/storage/memory/task_memory`, `default_daily_cpu_time_ms/memory_mb_min/bandwidth`, `default_worker_labels`, `plan_worker_labels`, `default_egress_profile`, `plan_egress_profiles`, `max_demo_cells`, `demo_cell_ttl`) |
| `cells.telegram_manager.*` | object | — | Shared Telegram bot manager (`enabled`, `bot_token`, `mode: webhook \| polling`, `webhook_path`, `webhook_secret`) |

> **Turning the identity layer on re-scopes everything**: `identity.enabled` is not a cosmetic switch. With it on, every inbound `from` is rewritten from the channel-native sender to a stable `user:<identity>`. The personal scope comes later: once a handle is linked to a profile — or claims one on first contact, which happens only when `runtime.identity.require_registration: false` — the engine stamps `user_uuid` on the message’s core-owned `provenance` (the field a loop reads; it is never written into the payload, which a delegation hop rebuilds from script), and that stamp is what the user-scoped subsystems resolve against. The file store's scope then moves from `agent:<agent>` to `user:<uuid>`, a turn's memory moves from the shared service stratum to the interactive one, and per-user quotas have an account to charge. Until a handle is linked it keeps no personal scope at all: only `from` has changed. Anything a loop keys on `from` or composes into a scope of its own moves with it.
>
>  **Nothing migrates, and the engine cannot tell what moved.** Rows written under the old head — files, memory, whatever a loop keyed itself — are not adopted, because there is no way to know that yesterday's `agent:bot` belonged to the person who is now `user:u_xxxx`. So turn the layer on before real traffic, or write the adoption yourself: a loop that copies the old head's rows to the new one, run once, at the switch. The same holds in reverse — turning it off, or unlinking a handle, leaves the personal scope behind.

The admin server exposes `GET /healthz`, `GET /readyz`, `GET /metrics` (Prometheus text format), `GET /admin/sessions`, and `/admin/api/credentials`. (The session listing was `/v1/sessions` before: that prefix belongs to the public user API, which this private listener does not serve.) Live counters include `sandclave_sessions_active`, `sandclave_children_spawned`/`died`, `sandclave_llm_calls`, `sandclave_llm_tokens`, `sandclave_budget_denied`, and `sandclave_trigger_fires`.

### Topology

`runtime.topology` picks the deployment shape, and the shape decides which
settings are valid. It is one setting rather than a dozen because the alternative
is a deployment that is half-configured and looks healthy: a regional fleet with
a local blob directory gives every instance its own copy of the data with no
error. Boot refuses those combinations, and `sandclave validate` refuses them
before boot.

#### `single`

The default, and every configuration written before the setting existed. One
process; anything valid before stays valid:

| Backend | `single` |
| --- | --- |
| Runtime, identity, credentials, leases, inbox | SQLite or PostgreSQL |
| Memory: `sqlite`, `postgres`, `pgvector`, `qdrant`, `redis`, `redisvector`, `volatile` | All allowed |
| Blobs (`media`, `files`) | Local directory or S3 |
| `runtime.log_plane.persistence` | Allowed |

A second live process on the same store is refused at boot with the peer's id
and last-seen time. `-force-single` starts anyway; use it only after a crash,
or wait out the 30-second liveness window.

A single instance installs no session hub: there is no second owner to hand a
conversation to, so no `session:` lease row and no shared-inbox row are written.
`-force-single` keeps the hub — an operator using it is saying two processes may
share the store, and then the lease is the only thing keeping one conversation
from running twice.

#### `regional`

Several instances across availability zones in one region, sharing one
PostgreSQL. Boot refuses:

| Setting | Refusal |
| --- | --- |
| `runtime.persistence` not PostgreSQL | Every instance would keep its own database |
| `runtime.identity.persistence` / `runtime.credentials.persistence` / `runtime.cells.persistence` set to SQLite | Each instance would keep its own identities, credentials, or virtual cells. Unset them to follow the runtime store, or point them at PostgreSQL |
| Any `memory.backends` entry with provider `sqlite` | Each instance would keep its own conversation history |
| `media.backend` or `files.backend` not `s3` | Each instance would keep its own blobs (unset `files.backend` inherits `media.backend`) |
| `runtime.log_plane.persistence` set | A local directory belongs to one process |
| `ADMIN_TOKEN` unset and `runtime.admin.operators` empty | A per-boot token is unknown to every peer, so none is minted (checked at boot, since it is an environment setting) |
| Missing shared signing secrets | Required in `regional`: `runtime.sandbox.signing_key` (when `provider: remote`), Telegram `secret_token`, `media.temp_url.secret` (when `temp_url.enabled: true`), and `runtime.cells.telegram_manager.webhook_secret` (when webhook enabled) |

```
runtime:
  topology: regional
  region: eu-west
  zone: eu-west-1a
  persistence: postgres://sandclave:${PG_PASSWORD}@db.internal:5432/sandclave?sslmode=require
  admin:
    operators: { alice: ${ALICE_ADMIN_TOKEN} }

media: { backend: s3, s3: { bucket: sandclave-media, region: eu-west-1 } }
files: { backend: s3, s3: { bucket: sandclave-files, region: eu-west-1 } }
```

Redis is one region-wide cluster (locality `region`); `volatile` stays
instance-local. Each instance writes a heartbeat row to the `instances` table
every 10 seconds and is live while its last heartbeat is within 30 seconds;
`/admin/api/state` reports `topology`, `zone` and every live `instances` entry,
flagging a peer whose `config_epoch` differs. Studio's Overview shows the same
list.

A multi-region deployment is one independent `regional` cell per region — there
is no global tier. See [Multi-region](multi-region.md).

`sandclave doctor -online` (the default for a regional config) checks the live
side: it opens the runtime store, confirms the `vector` extension on every
pgvector backend, puts/gets/deletes a probe object in each S3 bucket, and pings
Redis and Qdrant. Each line is PASS/FAIL with the fix.

### Command line

`sandclave help` lists the commands, and `sandclave help <command>` (or
`<command> -h`) prints a command's flags. That help is generated from the
binary's own flag definitions, so it is the reference that is always current.

`sandclave run [flags]`, or `sandclave [flags]` with no command, runs the engine:

| Flag | Default | Meaning |
|---|---|---|
| `-config PATH` | `system.yaml`, then `sandclave.yaml`, then `config.yaml` | A file, a config directory, or a directory holding a `system.yaml` or `sandclave.yaml` |
| `-log-level` | `info` | `dev`, `debug`, `info`, `warn` or `error` |
| `-log-format` | `text` | `text` or `json` |
| `-log-file PATH` | | Also append logs to this file |
| `-force-single` | off | Start even if another instance looks live on the store (`single` only; after a crash) |

Every command follows the same conventions:

- Flags may come after positional arguments (`sandclave cred set NAME -user u_1`),
  and `-config` may come before the command (`sandclave -config deploy/ validate`).
- The thing a command acts on is a positional argument: `init [DIR]`,
  `user export USER`, `user import BUNDLE.zip`, `user keygen [PREFIX]`,
  `migrate blobs DIR`, `cred set NAME`.
- `-out FILE` writes to a file; without it the output goes to stdout. The one
  exception is `support-bundle`, which writes a timestamped zip by default.
- `-json` prints machine-readable output on `doctor`, `config show`, `cred get`
  and `cred list`.
- A flag that does not apply to a command is an error, never silently ignored.
- `user export` and `user import` find the admin API from `-url`, then
  `$SANDCLAVE_URL`, then the config's `gateway.listen`, then
  `http://127.0.0.1:8080`; the token is `-token` or `$ADMIN_TOKEN`.

The worker pool size is `runtime.scheduler.workers` (there is no flag for it).
Removed flags (`-configdir`, `-workers`, `-log-json`, `-no-tui`, `-no-console`, `-no-webui`, `init -dir`,
`user export -id`, `user keygen -out`, `migrate blobs -from`, `cred -format`)
are refused with a message that names the replacement.

### Credential CLI

`sandclave cred set|get|list|delete <name>` manages engine-wide credentials in the store named by the loaded config (`-config`). `set` reads the value from an interactive prompt or stdin — never argv (pipe it: `printf %s "$TOKEN" | sandclave cred set github_token`). The master key comes from the env var named by `credentials.master_key_env` (default `CREDENTIALS_MASTER_KEY`); an unset key is a clear error. `list` prints names only, never values. These are the same records `credential.get()` and `cred:<service>` config references resolve against.

### Migrating a deployment

The tier change from a single instance to a regional cell is a data move, and
`sandclave migrate` does it without a transform: both backends speak the same
SQL dialect and blobs are content-addressed.

```
sandclave migrate store -from sqlite://./data/sandclave.db -to postgres://...
sandclave migrate store -from <src> -to <dst> -tables files_meta -append
sandclave migrate blobs ./data/media -kind media -config sandclave.yaml
```

`migrate store` copies the runtime planes, the identity registry and the
credential store. It refuses a non-empty destination unless `-append` is
passed, and it reports which tables were copied or absent. Credentials are
copied as ciphertext: the destination must use the same master key, or every
secret fails to decrypt. `migrate blobs` walks a local media or files directory
and PUTs each blob into the S3 bucket named by `-kind`; content addressing
means a rerun HEADs what is already there and uploads only what is missing.
Both commands are safe to interrupt and rerun.

## Access and diagnostics

### User API

The engine ships **no user interface**. Instead it exposes a JSON-only profile API on the same public listener the HTTP channels use (`runtime.users.enabled`, requires `runtime.identity.enabled`), so a frontend can live in its own repository and deploy on its own cadence. The contract is published as OpenAPI at [openapi/users.yaml](openapi/users.yaml).

- **Registration** — `POST /v1/users/register` creates a profile and returns its API token *once*. `runtime.users.registration: invite` makes it invite-only, with codes an operator issues from the admin API (`POST /admin/api/users/invites`).
- **Channel linking** — `POST /v1/users/me/links` returns a single-use code; the user sends `/link <code>` *from the handle being linked*, and the engine completes the link when that message arrives. Only the profile owner sees the code and only the handle's owner can send from the handle, so neither half alone links anything. A message carrying a code never reaches a loop. Channels whose sender identity the platform authenticates (`telegram`, `qq`, `feishu`, `wecom`, `discord`, `slack`) are recorded as verified, and channels with asserted handles (`onebot11`, `onebot12`, `email`) are also linkable via `/link <code>`; only `webhook` and `github` cannot be linked.
- **Self-service** — `/me` (profile and handles), `/me/usage` (today, a seven-day window, and the quota standing), `/me/projects` (the caller's file projects), `/me/links/{id}` to unlink, and `/me/token/rotate` to retire a leaked token.
- **Authentication is a bearer token, always** — either an access token from the deployment's identity provider, or an `afu_…` API token from `POST /register`. There is no cookie and no server-side session, so there is nothing ambient for another site to replay and no CSRF token to carry.
- **Cross-origin** — CORS is **off until an operator lists an origin** in `runtime.users.cors_origins`; only a listed origin is answered, and `Access-Control-Allow-Credentials` is deliberately never sent: requests carry a bearer token, never a cookie, so a browser has no ambient authority to lend to another origin. `GET /v1/users/config` is public and tells a frontend whether registration is open, which channels it can offer, and which region (`runtime.region`) this cell serves.

**Identity provider.** Set `runtime.users.oidc.issuer` (plus `audience`, and `jwks_url` when discovery is unavailable) and the engine verifies tokens minted there: signature against the issuer's JWKS, then `iss`/`aud`/`exp`, then the subject claim as the identity — keyed by `<issuer>|<sub>` so two issuers cannot collide. Login, passwords, MFA and session lifetime live in that provider; the engine only verifies. A verified first login provisions a profile from the token's `email`/`name` claims unless `jit_provisioning: false`, in which case an unknown subject is refused until an operator provisions them. Only asymmetric algorithms are accepted, and the issuer must be reachable at boot.

**Deployment note.** `POST /register` is rate limited per client address, so a frontend behind a reverse proxy must rate limit there too — every caller otherwise shares one address.

### Admin API

The runtime itself ships no embedded browser UI or terminal dashboard — it exposes a headless JSON and SSE control plane under `/admin/api/` that **Sandclave Studio** (and automation scripts) connect to.

**One port.** The admin plane shares `gateway.listen` with the channels: `/admin/api/*`, `/admin/sessions`, `/healthz`, `/readyz` and `/metrics`. Channel paths under `/admin/`, `/healthz`, `/readyz`, `/metrics`, `/health`, `/worker/`, `/v1/users/`, and `/v1/` (reserved for `openai`) are refused.

**Auth:** every admin API route (as well as `/metrics` and `/admin/sessions`) requires a bearer token — even from loopback. Set `ADMIN_TOKEN` (or name `runtime.admin.operators`) to pin it; otherwise a random per-boot token is generated and printed once to the log. A per-boot token is not a secret from anyone who can read that log, so while the token is minted the admin plane answers **only local clients**: a request from another machine, or one that carries `Forwarded`, `X-Forwarded-For` or `X-Real-IP` (so a reverse proxy on the same host does not count as local), gets `403`; `/healthz` and `/readyz` stay open for load balancers. A configured credential opens the admin plane to remote clients, guarded by the token alone, so put TLS in front of it. A regional cell must configure one: a per-boot token is unknown to the other instances. Secrets are write-only throughout: list endpoints return metadata and fingerprints, never values, and the config view masks sensitive keys while preserving `${VAR}` placeholders.

**Local transport:** `runtime.admin.socket` adds a second, local-only admin listener — a unix domain socket on Unix or a named pipe on Windows — and `runtime.admin.tcp: false` takes the admin plane off the HTTP listener. The socket is owner-only (0600; the pipe DACL grants the owner, Administrators and SYSTEM), the bearer token is still required, and the Studio desktop app accepts `unix:///path` or `npipe://name` URLs.

**Routes.** Everything Sandclave Studio does is backed by a JSON or SSE route under `/admin/api/`, so operators can also script it directly. All routes require the same bearer token.

| Route | Does |
| --- | --- |
| `GET /admin/api/state` | Instance identity, uptime, config epoch, live sessions, agents and channels. Host responses also report `identity`, `users_api`, `registration`, `tenancy` and `bundles` under `administration`. Virtual cells omit these fields. |
| `GET /admin/api/config` | The raw config text, a masked structured view, and the file's mtime. |
| `POST /admin/api/config/validate` | Boot-equivalent validation of posted text (strict fields, env expansion, cross-references). |
| `POST /admin/api/config/save` | Validate, back up to `.bak`, atomically replace. Refuses with 409 if the file changed under you. |
| `GET /admin/api/models` | Live ∪ file model set; keys masked to a last-4 fingerprint. |
| `PUT/DELETE /admin/api/models/{name}` | Hot-apply a model to *this process* (or across a `regional` cluster when `runtime.config_store: database`). |
| `POST /admin/api/models/{name}/test` | A 1-token call through the live manager, classified (auth / not\_found / unreachable / …). |
| `POST /admin/api/models/persist` · `/revert` | Write the live set into the file, or reload the file's set into the live manager. |
| `GET /admin/api/metrics` | Sampled counter series (~2h at 5s) for the sparklines. |
| `GET /admin/api/logs` | SSE log tail: the ring replayed, then live. |
| `GET /admin/api/users` · `/{id}` | Profiles with today's usage and quota standing; one profile with its recent calls, audit tail and projects. |
| `POST /admin/api/users/{id}/limit` | Set a profile's daily token limit (0 inherits the deployment default). |
| `PUT /admin/api/users/{id}/settings` | A profile's model and instruction layer — the only way to set them, since which model a person runs on is a cost decision rather than a self-service one. |
| `POST /admin/api/users/{id}/unlink` | Detach one channel handle (the last one is refused). |
| `POST /admin/api/users/invites` | Mint a single-use registration invite. |
| `GET /admin/api/agents` · `PUT/DELETE /admin/api/agents/{name}` | Install, replace or remove an agent at runtime from a definition (no files written; Studio's agent routes are the persisting variant). |
| `GET/POST /admin/api/groups` · `GET/DELETE /{id}` | Tenancy groups: list, create, inspect with members, disband. |
| `POST /admin/api/groups/{id}/members` · `DELETE /{id}/members/{user}` · `PUT /{id}/master` | Add or remove a member, or hand the group to a new master. |
| `GET/POST /admin/api/pools` · `GET/PUT/DELETE /{id}/grants` | Named shared memory pools and the grants (tenant → read/write) that decide who may use them. Stores bind to a pool with `pool: <name>`. |
| `GET /admin/api/users/{id}/export` · `DELETE /admin/api/users/{id}` | Export everything held for a profile (privacy export), or purge it. |
| `GET /admin/api/users/{id}/bundle?public_key=…` | Full-fidelity migration bundle: profile, memory rows, file bytes, groups and credentials sealed to the caller's X25519 key. `POST /admin/api/users/import` takes it on the destination cell with the private key. See [Multi-region](multi-region.md). |
| `GET /admin/api/usage?day=YYYY-MM-DD` | The day's token rollup per tenant, with totals. |
| `GET /admin/api/credentials/users` | The user buckets that hold credentials. |
| `GET/POST /admin/api/credentials` · `DELETE /admin/api/credentials?service=&user=` | The credential store: list metadata, provision a per-tenant key, revoke one. Write-only — a value is never returned. |
| `GET/POST /admin/api/cells` · `GET/PUT/DELETE /admin/api/cells/{id}` · `/tokens` | Root operator only: virtual cell CRUD, token mint/revoke, and per-cell quotas (`daily_tokens_cap`, `daily_micro_usd_cap`, `max_storage_bytes`). |

Everything in this table (users, invites, quotas, tenancy, usage, workers, events, logs and the raw config) has a screen in Sandclave Studio, or can be scripted with `curl`.

### Studio — agent builder, playground and trace

**Sandclave Studio** is a desktop and web app for building and operating agents: write a loop and its instructions, validate them, apply the definition live, chat with it, inspect traces, flow graphs, and channel events, manage remote workers, and persist the result into the deployment config. It lives in its own repository, `sandclave/studio` — not embedded in the binary — and talks to `/admin/api/` with the admin bearer token.

- **Overview** opens a [text assistant draft](built-in-loops.md) or an existing agent. Expand **Runtime details** for sessions, channels, storage, instance information and counters.
- **Projects** — unified **Agents**, **Editor**, **Compose**, and **Topology** workbench: list, filter, create from standard assistant (`personal-assistant-v1`, `standard-chat-v1`, `standard-file-reader-v1`) or group chatbot templates or blank, chat, or delete agents and spawn profiles, compose `sandclave:loops/v1` loops with diff preview and undoable edits (or expand to `loops.turn`), browse **Standard tools** (with preset member checkboxes) and entry-targeted **Recipes**, run zero-write **Test draft** (`Unasserted` when 0 assertions, with model/instructions source chips), jump to symbols via `QuickOpen`, edit multi-file loop bundles/instructions/shared packages, and inspect the live topology graph (`/admin/api/studio/projects*`).
- **Loop** shows **Compose** alongside editable TypeScript for new and saved static agents. Add commands and tools, edit the code or choose **Test draft**. Open **Config** for the name, model, profiles, capabilities, skills and budgets. Use **Instructions** for the prompt and **YAML** for the raw definition. Spawn profiles open in **Config**. Use **Files** for the explorer and shared packages. Open **Results** for diagnostics and test history. *Validate* checks the prelude directive and agent definition; *Apply* installs it in the runtime; *Apply & save* (default) persists it to config.
- **Playground** — three-pane workspace with session list on the left, the main **Trace / Flow CFG / Replay & Eval / Compare** inspection pane in the center (rendering `loops.chat` / `loops.onText` / `loops.turn` flow nodes and marking 0-assertion runs `Unasserted`), and the **Chat** prompt on the right. Each thread is its own session (`<agent>|studio:<thread>`), with optional *act as user* UUID scoping.
- **Channels** — manage `webhook`, `telegram`, `qq`, `feishu`, `wecom`, `discord`, `slack`, `onebot11`, `onebot12`, `email`, `github`, and `openai` channels; secrets stay write-only. Polling, WebSocket, Gateway, Socket, and Email channels hot-reload on save; HTTP webhook routes bind at the next restart.
- **Configuration** — unified hub covering **Models** (`sandclave` Router, `anthropic`, `openai`, `openai-responses`, `gemini`, `rerank`, `openai-decisions`, `gemini-decisions`, `systemone`), **Memory** (`memory.backends` and `profiles.memory`), **Safety** (`profiles.safety`, `safety.classifiers`, and `safety.script_filters`), **Credentials** (engine-wide and per-user), **Limits & Presets**, **Plugins** (TypeScript plugin packages & overrides at `/admin/api/studio/plugins*`), and **Raw YAML** (`/admin/api/config*`).
- **Configuration → User identities** lets you choose how people obtain profiles. Choose **Review YAML changes**, check and save the draft, then restart the runtime. **Profiles only** keeps the public user API off.
- Under **Administration**, **Users** manages linked accounts, quotas and migration for people using your agents. **Invite** appears for invite-only API registration. **Groups** manages membership and ownership. **Shared memory** controls which agents can read and write pools for each user. Studio operator credentials are configured separately.
- **Event Center** — inbound and outbound channel events (`received`, `answered`, `ignored` via `session.skip()`, `dropped`, `failed`) with per-turn op drill-down (`/admin/api/studio/events`).
- **Usage** — daily token, sandbox CPU / memory-time / bandwidth, storage ceiling vs usage, and micro-USD cost ledger grouped by tenant, agent, model, or `slice` (`/admin/api/usage`).
- **Workers** — monitor remote worker nodes (`sandclave worker`), capability labels, active jobs, and mint/revoke worker bearer tokens (`/admin/api/workers*`).
- **Logs** — live log tail with level and text filters (`/admin/api/logs`).
- **Docs** & **Settings** — embedded documentation (English / 简体中文), language toggle, and theme switcher.

`Ctrl+K` opens a palette over every screen, agent and action.

**Language.** Studio defaults to **Automatic** under *Settings → Language*, following the desktop OS display language or the browser's language preferences (mapping any Chinese locale such as `zh-CN`, `zh-SG` or `zh-Hans` to Simplified Chinese and falling back to English). Choosing **English** or **简体中文** applies at once with no restart or reload and saves an override in local storage (the browser's, or in the desktop app its webview's); choosing **Automatic** clears the override. These guides follow the same switch, with English shown for any guide not yet translated. Config keys, identifiers, model and profile names, YAML, scripts, and anything the runtime returns — error messages included — appear exactly as the runtime wrote them.

**Where Apply & save writes files.** A directory config uses `profiles/<name>.yaml`, `loops/<name>.ts` and `prompts/<name>.md`. Studio asks before overwriting a profile without the `# managed by sandclave studio` marker.

With a single `sandclave.yaml`, Studio updates `agents.<name>` and saves loops and prompts under `runtime.studio.workspace`. New desktop workspaces and `sandclave init` set it to `.`, so editing `assistant` updates `loops/assistant.ts` in place. If you omit this setting in a standalone config, Studio uses `studio/` beside the config file. When Studio asks to save a copy, the agent will use the new path after you confirm. Tests that specify `agent: assistant` follow the agent. Tests that open the old file directly keep reading that file.

**Running it.** The client is a separate Go module in its own repository:

```
cd ../studio
make desktop
./desktop/sandclave-studio
```

Enter the instance URL (`http://127.0.0.1:8080`, the `gateway.listen` address) and the admin token. As a native client it sends the token directly, so no `runtime.admin.cors_origins` entry is needed. To connect from another machine the runtime needs a configured `ADMIN_TOKEN` (a per-boot token answers local clients only); put TLS in front of it. That allow-list remains for *browser* clients of the admin API, and exact origins only (`http://localhost:5173` and `http://127.0.0.1:5173` are different origins); `"*"` is refused.

| Studio route | Does |
| --- | --- |
| `POST /admin/api/runtime/restart` | Host only when `can_restart` is true. Confirm with `{"confirm":true}`. HTTP 202 means accepted. Verify a later start time on the same instance. |
| `GET /admin/api/studio/catalog` | Models, tools, capabilities, safety/memory profiles, prompt keys, prelude version, `standard_tools_digest`, `standard_loops_digest`, and templates (`personal-assistant-v1`, `standard-chat-v1`, `standard-file-reader-v1`, plus group chatbot starters). |
| `GET /admin/api/studio/agents` · `/{name}` | Agent list; one agent with its YAML, loop, instructions and persisted-file metadata. |
| `POST /admin/api/studio/agents/validate` | Side-effect-free validation of a posted definition and loop. |
| `PUT /admin/api/studio/agents/{name}` | When supplied, echo `files.revision` as `expect_revision` on persistence. A changed managed profile, loop or prompt yields 409 before staging. Validate, install live (`apply`), optionally persist (`persist`); returns what applied and any persist error. |
| `DELETE /admin/api/studio/agents/{name}` | Stop its sessions, remove it, and remove only Studio-managed files. `force` overrides live sessions and hand-written profiles. |
| `POST /admin/api/studio/chat` | One playground turn. Streams SSE (`trace`, `reply`, then `done` or `error`) or returns JSON with `stream: false`. A turn ends with `done` (finished, timed out, or refused by safety); a message that could not be delivered or a loop that failed mid-turn ends with `error` instead, and `stream: false` then answers `ok: false` with the trace. A request that can never start a turn (unknown agent, an `act_as_user` that is not a profile) is refused with 4xx before any stream. |
| `GET /admin/api/studio/threads` · `POST /threads/{thread}/stop` | Observed threads and a stop request for one live session. |
| `GET /admin/api/studio/trace/{agent}/{thread}` · `/trace/stream` · `/session-trace` | The buffered trace (`?stream=true`), multi-session live SSE stream, and persisted session trace lookup. |
| `GET/POST /admin/api/studio/channels` · `PUT/DELETE /{index}` | The persisted channel set; validate a draft, create, replace or remove one. Live modes hot-reload; HTTP routes apply on restart. |
| `GET /admin/api/studio/safety` | Safety profiles, classifiers, script filters, their usage, and the builtin filter and model sets an editor can reference. |
| `POST /admin/api/studio/safety/validate` | Boot-equivalent dry run of a profile or classifier draft. |
| `POST/PUT/DELETE /admin/api/studio/safety/profiles` · `/classifiers` · `/script-filters` | Create, replace or remove a profile, classifier, or script filter (`/{name}`). An in-use entry is refused; writes validate, keep a `.bak`, and are restart-required. |
| `GET /admin/api/studio/memory` | Memory backends (secrets as references or masked URLs) and profiles, their usage, and the providers, models and plugins an editor can offer. |
| `POST /admin/api/studio/memory/validate` | Boot-equivalent dry run of a profile or backend draft. |
| `POST/PUT/DELETE /admin/api/studio/memory/profiles` · `/backends` | Create, replace or remove a profile or backend. Names are immutable; an empty URL or API key keeps the stored one; an in-use entry is refused; writes validate, keep a `.bak`, and are restart-required. |
| `GET/POST/DELETE /admin/api/credentials` | List one bucket's metadata (`?user=`; empty is engine-wide), create or update a secret (empty secret keeps the stored value), revoke one (`?service=&user=`). Never returns a value. |
| `GET/POST/PUT/DELETE /admin/api/studio/projects` · `/{name}` | Manage Studio workspace projects and multi-file loop bundles. |
| `GET /admin/api/studio/events` | Query recent inbound and outbound channel events for Event Center. |
| `GET /admin/api/studio/plugins` · `POST .../validate` · `PUT/DELETE .../builtins/{name}` · `POST/DELETE .../packages[/{name}]` | Inspect, validate, and edit builtin plugin overrides and custom TypeScript plugin packages. |
| `GET /admin/api/workers` · `GET/POST /admin/api/worker-tokens` · `DELETE /admin/api/worker-tokens/{id}` | List remote worker nodes and active leases/jobs, and list/mint/revoke worker bearer tokens. |
| `POST /admin/api/studio/loop/test` | Run deterministic `sandclave loop test` scenarios against mocked ops (powers **Replay & Eval** and zero-write **Test draft** with precedence request > YAML > saved > default). |
| `GET /admin/api/studio/approvals` · `POST /admin/api/studio/approvals/{id}/decision` | Inspect pending tool approvals and submit allow/deny decisions. |

**Limits.** In a regional fleet, `replyrelay` relays both playground replies and live traces back to the connected pod even when a session is owned by another instance. Studio does not store chat history — the agent’s memory is the source of truth — and the trace rings are in memory, reset by a restart.

### Logging

Logs use five **additive** levels — selecting one prints it and everything above. Choose with `-log-level` (default `info`):

| Level | What goes here | Examples |
| --- | --- | --- |
| `ERR` | The runtime exits or cannot continue | config load failure, memory backend open failure, port bind failure |
| `WARN` | Degraded but continuing | upstream 429/502 + retry, channel delivery error, loop crash (restarting), reload compile failure (keeping old) |
| `INFO` | Lifecycle | runtime launch, channel registered, telegram webhook set, session spawned/exited, hot reload accepted |
| `DEBUG` | Every interaction | LLM API request, memory put/get/query (redis round-trip, pgvector lookup), telegram update received, webhook/github inbound, op dispatch, imap fetch / smtp send |
| `DEV` | Temporary development logs | scratch instrumentation added while debugging — `llog.Dev(log, ...)`; never committed on purpose |

The same records feed Sandclave Studio's live log tail (`/admin/api/logs`, short tags `ERR/WRN/INF/DBG/DEV`).

## Models and profiles

### `models` — named LLM providers

```
models:
  default:
    provider: anthropic        # sandclave | anthropic | openai | openai-responses | gemini | rerank | openai-decisions | gemini-decisions | systemone
    model: claude-sonnet-5
    api_key: ${ANTHROPIC_API_KEY}
    base_url: ~                # override endpoint host
    timeout: 60s
    retry: 2
    max_tokens: 4096
    max_tokens_cap: 0          # optional hard cap on per-call max_tokens
    stream: true               # set false to force non-streaming transport
    key_source: config         # config | user
    credential: ""             # service name when key_source: user
    thinking: medium         # off | low | medium | high | xhigh | max; empty = provider default
    server_tools: []           # provider-native server-side tools
```

`provider` selects the request/response shape. For `provider: sandclave`, requests target Sandclave Router (default `https://api.sandclave.cloud/v1`, falling back to `SANDCLAVE_CLOUD_KEY` when `api_key` is omitted) and `llm.embed` uses `{base_url}/embeddings` (defaulting to `bge-m3`). `base_url` selects a compatible host. For OpenAI-compatible endpoints (Ollama, vLLM, LiteLLM), include `/v1` in `base_url`; `openai` appends `/chat/completions` and `openai-responses` appends `/responses`. For Anthropic-compatible endpoints, set `base_url` to the host root; the runtime appends `/v1/messages`. For `gemini`, point `base_url` at the version prefix (default `https://generativelanguage.googleapis.com/v1beta`); the runtime appends `/interactions` and sends the key in the `x-goog-api-key` header. Gemini Interactions API is non-streaming and does not accept a token cap, so `llm.stream` yields one buffered delta and `max_tokens` is not sent. `provider: rerank` is a cross-encoder endpoint speaking `POST {base_url}/rerank` (TEI, vLLM, Jina, Cohere) and is used via `llm.rerank` / memory `rerank_model`, not as a chat model. `openai-decisions`, `gemini-decisions`, and `systemone` are decision-provider shapes used by `llm.decide`.

`server_tools` lists provider-native server-side tools to enable on every request (e.g. `google_search` on gemini, `web_search`/`x_search` on openai-responses). Unlike client-side function tools passed per-call via `opts.tools`, these execute inside the provider; the runtime only injects the native `{type: <name>}` entry, forwarded under the name you wrote. Values are provider-specific strings, keeping the runtime generic. On the OpenAI shapes that bare entry has no variant in the SDK's tool union (its tool type is pinned to `"function"`), so it is built with `param.Override`; on `gemini`, `google_search` maps to the native tool and any other name is passed through as a raw entry.

### `memory.backends` — backend instances

Every backend below is a real provider — no stubs. Storage backends carry KV/prefix/text/TTL; vector backends (plus SQLite brute-force cosine search and PostgreSQL with `pgvector`) carry semantic recall. Plain `redis` intentionally rejects vector queries with an explicit error rather than returning silent empty results.

| Provider | Kind | Features |
| --- | --- | --- |
| `sqlite` | storage | kv, prefix\_scan, text\_search, ttl, transaction, vector (brute-force cosine over a BLOB column; no extension, capped by `vector_scan_limit`, default 50000 rows) |
| `redis` | storage | kv, prefix\_scan, ttl |
| `postgres` | storage | kv, prefix\_scan, text\_search, transaction — plus vector when the database has the pgvector extension (detected at boot; same table) |
| `volatile` | storage | kv, prefix\_scan, ttl — in-memory, non-persistent; bound by `max_entries` |
| `pgvector` | vector | vector (cosine k-NN; embedding dim configurable via `dim`, default 1536). Kept as an alias/compatibility provider; `postgres` now serves vectors when the extension is present |
| `qdrant` | vector | vector (cosine k-NN over Qdrant's gRPC API — `url`'s port is read as a REST one, so `:6333` becomes gRPC's `:6334`; `dim` default 1536, `collection` default `sandclave`, optional `api_key`) |
| `redisvector` | vector | kv, prefix\_scan, ttl, vector (needs the RediSearch module, e.g. Redis Stack; cosine k-NN, `dim` default 1536) |

Each backend has a **locality**, derived from its provider and `runtime.topology`
and exposed to loops as `agent.info().memory.stores[*].locality`:

| Provider | `single` | `regional` |
| --- | --- | --- |
| `postgres`, `pgvector`, `qdrant` | `deployment` | `deployment` |
| `sqlite` | `deployment` (the one instance is the deployment) | refused |
| `redis`, `redisvector` | `deployment` | `region` (one cluster per cell) |
| `volatile` | `instance` | `instance` |

In a regional cell a durable conversation store — `dialogue`, `facts`, or
`semantic` under `recall: plugin:semantic` — must be on a `deployment` or
`region` backend. Validation refuses a durable store on `volatile` (a session
that moves to another instance would lose its history) unless the store sets
`locality_ok: true`. Volatile memory is also bounded in every tier: either the
backend sets `config.max_entries` (oldest entries are evicted) or every store
bound to it sets a `retention` TTL.

```yaml
memory:
  backends:
    cache:
      provider: volatile
      config: { max_entries: 10000 }

profiles:
  memory:
    p:
      stores:
        dialogue: { backend: main_db, table: dialogue, retention: 30d }
        scratch:  { backend: cache, table: scratch, retention: 1h }
```

```
memory:
  backends:
    main_db:
      provider: sqlite
      config:
        path: ./data/sandclave.db
    vec:                                # any one vector store serves the semantic profile
      provider: pgvector
      config: { url: "postgres://user:pw@host/db", dim: 1536 }
    # provider: qdrant          # gRPC; the url keeps its REST shape, :6333 dials gRPC's :6334
    # config: { url: "http://localhost:6333", dim: 1536, collection: sandclave, api_key: "${QDRANT_KEY}" }
    # provider: redisvector      # Redis Stack (RediSearch), not plain Redis
    # config: { url: "redis://localhost:6379", dim: 1536 }
```

All three vector stores are vector-query-only, like `pgvector`: any other query kind is an explicit error, never a silent empty iterator. `dim` is fixed when the store is first created, so it must match the embedding model; changing it later needs a manual migration. `redisvector` stores the value beside the vector, so it also serves kv, prefix\_scan and ttl; `redis` is unchanged and remains the plain-KV option (both `redis` and `redisvector` also support `sentinel_addrs`, `sentinel_master`, `sentinel_username`, `sentinel_password`, and `db` in `config`).

`qdrant` speaks gRPC, but its `url` keeps the shape every deployment already has — a REST one. The scheme picks the transport (`https` dials with TLS) and the port is translated: an explicit `6333`, Qdrant's REST default, becomes gRPC's `6334`; any other explicit port is dialled as given, so a gRPC proxy still works; a URL with no port gets `6334`. A deployment that reached Qdrant through a REST-only proxy has to point at the gRPC listener instead. The points themselves are addressed by the same deterministic ids as before, so an existing `sandclave` collection is read and written unchanged.

With no `memory.backends` block at all, the engine registers `main_db` on the runtime store: provider `sqlite` with `path` for a file, provider `postgres` with `url` for a DSN. That is what makes the built-in `memory: conversational` profile work in a minimal config, and it means a single-instance deployment needs no second database to have durable memory. A `postgres` runtime store therefore needs no `memory:` section either; its database serves vectors when the pgvector extension is installed.

A backend whose `config.url`/`config.password`/`config.api_key` secret reference cannot be resolved is **skipped with a warning** rather than failing the boot: stores bound to it rebind to a surviving backend (preferring one whose provider offers `text_search`, so a vector store degrades to full-text search; loops feature-detect from the binding's features) with `requires` lowered to what the fallback offers, or are dropped when no backend survives. A genuinely unknown backend name is still a boot error.

### `profiles` — reusable configs

Profiles are grouped by kind under `profiles:` — `memory`, `safety`, `shell`, `ssh`, `net`, and `agent` — and agents reference them by name (`memory: chat`, `safety: strict`, `shell: python`).

#### Memory profile

[Memory](memory.md) is the full guide: how backends, profiles and stores fit together, how a loop writes and recalls, isolation, recipes, and the validation messages. This section is the reference.

```yaml
profiles:
  memory:
    chat:                                 # "conversational" is reserved for the built-in profile
      stores:
        dialogue: { backend: main_db, table: dialogue, window: 1000, retention: 30d }
        facts: { backend: main_db, table: facts, requires: [kv, text_search] }
      write: [plugin:routing_table]
      recall: plugin:recency

    semantic:                             # embedding + rerank recall
      stores:
        semantic: { backend: vec, table: semantic, requires: [vector] }
      write: [plugin:routing_table]
      recall: plugin:semantic
      embed_model: embed                  # models: entry; auto-embeds writes to vector stores
      rerank_model: rerank                # optional provider:"rerank" entry
      oversample: 4                       # fetch k*4 vector hits, rerank down to k
```

`write` is passed to loops as `agent.info().memory.write`; `memory.write` always runs the routing table (`plugin:routing_table`, or a `plugins/routing_table.ts` that shadows it).

With `recall: plugin:semantic`, `memory.recall({ text: "...", k: 5 })` embeds the query, runs cosine k-NN over the vector store, and reranks when `rerank_model` is set. Queries without text fall back to recency recall.

| Store key | Description |
| --- | --- |
| `backend` | Required. References a backend instance name. |
| `table` | The physical table (or collection) this store binds to. |
| `retention` | A duration in `ms`, `s`, `m`, `h`, `d` units (compound and fractional allowed, e.g. `2d12h`), or the literal `forever`. **It is a write TTL, not a sweep:** it becomes the default TTL of any `store.put` with no explicit TTL, so a record expires that long after it is *written* and rows written before the setting existed never age out. A value that does not parse is a boot error. |
| `window` | Max records kept per physical table, trimmed by the periodic GC. Applies to the KV backends; **the vector backends (pgvector, Qdrant, Redis) implement no trimming**, so a window or retention on one of those declares a bound nothing enforces — the engine warns at boot and the table grows without limit. |
| `requires` | Feature list validated against provider at boot. |
| `pool` | Binds the store to a named shared pool (created via the tenancy admin API). Grants decide which tenants read or write it; a pool-bound store takes no `scope`, and the pool must exist at boot. `shared: true` is a boot error — pools replaced it. |
| `scope` | `agent` opts a private store back into one pool per agent instead of the engine's per-user key scope. |
| `collection` / `policy` | **Removed.** A store is bound by backend and table; setting `collection` or `policy` on a store is rejected at load under strict YAML validation. |

> **Isolation change**: memory stores are **private per agent by default** — two agents on the same profile (or `conversational`) no longer share physical tables; each binds `<agent>.<table>` (e.g. `writer.dialogue`). Loops keep using the profile's table names; the prefix is applied at bind time. **Deliberate sharing:** bind the store to a named pool (`pool: <name>`) and grant tenants access through the tenancy admin API; `shared: true` is now a boot error. Existing rows written before the per-agent change stay under the old unprefixed table and need an explicit migration.

#### Safety profile

```
profiles:
  safety:
    strict:
      filters: [source-attribution, signal-gate, steady-directive, support-offer, affect-guard]
```

`safety: none` is an explicit opt-out. The dispatcher is core-owned and runs regardless of the loop handler.

#### Model-backed classifiers

`safety.classifiers` defines moderation or classification policies backed by a dedicated model. A profile opts in with `classifier:<name>`:

```
models:
  moderation:
    provider: openai
    model: gpt-4.1-mini
    api_key: ${MODERATION_API_KEY}
    timeout: 3s
    retry: 0
    max_tokens: 64

safety:
  classifiers:
    moderation:
      model: moderation
      prompt: safety/moderation          # prompts: registry key; default embedded
      mode: enforce                      # enforce | shadow
      directions: [ingress, egress]
      sources: [channel, agent]
      threshold: 0.7
      categories:
        safe: allow
        self_harm: block
        violence: block
        harassment: review
        prompt_injection: block
      timeout: 2s
      on_error: block                    # block | pass
      on_saturated: block                # block | pass
      on_budget_exhausted: block         # block | pass
      max_tokens: 64
      max_input_chars: 8000
      max_concurrency: 8
      cache: { size: 10000, ttl: 5m }
      budget: { tokens_per_day: 500000 }
      refusal: ""                        # optional ingress refusal text
      fallback: ""                       # optional egress fallback text

profiles:
  safety:
    strict:
      filters: [source-attribution, classifier:moderation, affect-guard]
```

The model returns only a label and a score; the runtime applies `categories` and `threshold`, so model output cannot choose its own action (`allow`, `review`, `block`, or `redirect:<model>`). `safe: allow` (or another `allow` label) is required. The classifier model must be engine-keyed (`key_source: config`, the default); a `key_source: user` model is rejected at boot because a user without a key could otherwise disable moderation. The model is called with no tools and no server tools.

Failures follow explicit policy instead of silently passing: `on_error` (provider error, invalid output, timeout), `on_saturated` (concurrency limit full), and `on_budget_exhausted` (dedicated moderation budget). Each accepts `block` (default) or `pass` (`redirect:<model>` is valid under `categories.*`). Set `mode: shadow` to record verdicts without enforcing them; the model call still happens (and its latency still applies), only the action is suppressed. `sources` uses the normalized vocabulary `channel`, `agent`, `scheduler`, `system` (channel drivers stamp `user`, timers stamp `timer` internally).

An ingress block skips the turn: the loop never sees the message, and `refusal` is sent if configured. An egress block suppresses the reply and sends `fallback` if configured. Refusals and fallbacks are rate-limited to one per session per 30 seconds so blocked-message floods cannot become outbound floods. Classifier spend is recorded under a synthetic `__moderation_<name>` ledger bucket, so it does not drain an agent's `tokens_per_day` budget or a user's LLM quota. A spawn profile with no `safety:` inherits the spawning session's chain; set `safety:` on `profiles.agent.*` to give children a different profile.

`safety.script_filters` defines sandboxed TypeScript/JS ingress and egress filters (`source` or `file`, `directions`, `sources`, `timeout`, `instr_budget`, `on_error: pass | block`, `refusal`, `fallback`), referenced as `script:<name>` in `profiles.safety.*.filters`. Scripts export `ingress(input: SafetyIngressInput): SafetyIngressResult` and/or `egress(input: SafetyEgressInput): SafetyEgressResult` (see [Types reference](types-reference.md#safetyingressinput)).

#### Shell profile

A shell profile configures an agent's local sandboxed workspace. Bind one with `agents.<name>.shell` (the agent also needs the `shell.exec` capability).

```
profiles:
  shell:
    code:
      provider: sandbox          # sandbox only (default)
      environment: python        # an entry of environments (required)
      packages: ["jq"]           # optional Nix/nova-nix declarative packages
      project: workspace         # the files-store project jobs run in (default workspace)
      workdir: app               # where a command starts, relative to the project
      timeout: 90s               # a job's time limit, capped by runtime.sandbox.max_timeout
      mem_limit: 512MiB          # may lower runtime.sandbox.memory, never raise it
      cpu_limit: 1.0
      env: { CI: "1" }
      ignore: ["node_modules/", "__pycache__/"]   # created by jobs, never stored
      network: none              # none (default, offline) | public (isolated netns + netguard netstack)
```

**`provider: sandbox`** runs each command as a one-off sandbox job using either [gVisor](https://gvisor.dev) (`provider: gvisor`, default on Linux) or [microsandbox](https://github.com/superradcompany/microsandbox) (`provider: microsandbox`, hardware-isolated microVM over KVM on Linux, Apple Silicon HVF on macOS, or WHP on Windows): the environment provides the root toolchain, the project is mounted read-write at `/workspace`, and what the command wrote into the project is stored when it ends. Nothing else survives a command, so there is nothing to keep track of and any instance can run the next one. `ignore` uses a small subset of `.gitignore`: `node_modules/` (a directory with that name anywhere), `*.pyc` (a name anywhere), `build/out` (a path from the project root); a trailing slash restricts a pattern to directories. Ignored paths are neither stored nor cleaned up — they stay on the instance as a best-effort cache.

A project can customise its agent's profile with a `.sandclave/shell.yaml` file in its working tree. It may set `environment` (one the deployment declares), `packages`, `env`, `workdir`, `timeout` and `ignore`. It has no field for an image, a network policy or a resource limit, and an unknown field is an error rather than a silent no-op.

`provider: docker` and `provider: ssh` under `profiles.shell` were removed (`provider: ssh` moved to `profiles.ssh`). Configs that still set them fail at load with a message naming the replacement.

#### SSH profile

An SSH profile configures a persistent remote SSH target independently of `profiles.shell`. Bind one with `agents.<name>.ssh` (the agent also needs the `net.ssh` capability).

```
profiles:
  ssh:
    box:
      host: build.example.com:22
      user: dev
      key_file: /etc/sandclave/id_ed25519      # or password: (a secret reference)
      workdir: /srv/work
      allow_host_override: false               # allow script ssh.spawn({ host }) to override host
```

An SSH profile keeps one connection per session to a machine that already exists; nothing here provisions it. The connection lives in the instance that dialled it and closes with the session. An agent may bind both `shell:` and `ssh:` — `shell.*` and `files.*` ops still target the sandbox project while `ssh.*` ops target the remote host.

#### `environments` — declared toolchains

An environment is the root filesystem and variables a sandbox job starts with. Environments are declared by the operator; a shell profile picks one, and a project may pick another.

```
environments:
  python:
    image: docker.io/library/python:3.12-slim@sha256:<64 hex digits>
    env: { PYTHONUNBUFFERED: "1" }
    # packages: [jq]
  tools:
    rootfs: /srv/sandclave/envs/tools
```

Set exactly one of:

- **`image`** — an OCI image **pinned by digest**. A tag alone is refused: a tag can be moved to different content, and then two instances would run different toolchains under one name. Under `gvisor`, the image is pulled on first use and unpacked under `<runtime.sandbox.data_dir>/images/<digest>` (public/anonymous-pull registries with gzip-compressed layers). Under `microsandbox`, `msb` pulls and caches the OCI image natively on first use. In both cases the image's own `Env` is applied, with `env` here on top.
- **`rootfs`** — a directory on the host that already holds a root filesystem (for example an exported container, or a `debootstrap` tree). It needs a `/bin/sh`.

By default (`network: none`), jobs have no network so packages must already live in the image. Setting `network: public` routes jobs through a per-job isolated Linux network namespace and userspace gVisor netstack enforcing `netguard` (blocking private/RFC1918/loopback/metadata IPs and filtering DNS replies) plus optional per-job egress byte caps (`sandclave worker -egress-max-bytes`).

#### `runtime.sandbox` — how shell jobs run

Every setting has a default; a deployment that declares an environment and a shell profile needs none of this.

| Key | Default | Meaning |
|---|---|---|
| `provider` | `gvisor` | Sandbox runtime backend: `gvisor` (`runsc`, Linux), `microsandbox` (`msb`, Linux KVM / macOS Apple Silicon / Windows WHP), or `remote` (queue for `sandclave worker`) |
| `runsc` | `runsc` on `PATH` | The gVisor runtime binary when `provider: gvisor`. Keep the release's `gvisor-bin/` directory beside it |
| `microsandbox` | `msb` on `PATH` | The microsandbox CLI binary when `provider: microsandbox` |
| `data_dir` | `<data dir>/sandbox` | Workspaces, unpacked images and runtime state. A cache: everything in it is rebuilt from the files store and the registry |
| `concurrency` | 4 | Jobs running at once on this instance |
| `per_user` | 2 | How many of those one user may hold |
| `queue_timeout` | 30s | How long a job waits for its turn before failing |
| `timeout` | 60s | A job's time limit when nothing else sets one |
| `max_timeout` | 10m | The most a call, a project or a profile may ask for |
| `background_max_timeout` | 2h | The limit for `shell.start` jobs |
| `output_limit` | 256KiB | Cap on each of stdout and stderr; the rest is dropped and `truncated` is set |
| `tmp_limit` | 256MiB | Size of a job's `/tmp` and home directory |
| `memory` | 1GiB | Memory limit for a whole sandbox. A job that exceeds it is killed and the call raises |
| `cpus` | none | CPU limit in cores |
| `pids` | 512 | Processes inside a sandbox (`gvisor`) |
| `write_back.max_files` | 10000 | Changed files one job may store |
| `write_back.max_bytes` | 1GiB | Total size of the files one job may store |
| `signing_key` | "" | HMAC secret used by `workerapi` to sign/verify blob grants in `regional` deployments |
| `tenant_memory` · `max_task_memory` | — | Per-tenant and per-task memory ceilings for remote/sandboxed execution |
| `daily_bandwidth` · `daily_cpu_time_ms` · `daily_memory_mb_min` | — | Daily egress bandwidth, vCPU-ms, and memory-MB-min budgets per tenant |
| `intercept_apt` | true | Mount read-only `apt`/`apt-get`/`dpkg` shims inside sandboxes that fail fast with `shell.packages` hints |
| `nix.enabled` | Detect at startup | Omit to enable packages when the evaluator passes `--version` and, for ordinary Nix, the store directory exists. Studio bundles Nova-Nix on Windows and on Apple Silicon with macOS 26 or newer. Set `false` to disable or `true` to enable explicitly. Remote workers have their own `-nix` flag. |
| `nix.*` | — | Declarative Nix/nova-nix package resolution (`enabled`, `backend: auto \| nix \| nova-nix`, `nix_bin`, `guest_system`, `nixpkgs_ref`, `nixpkgs_url`, `nixpkgs_sha256`, `nixpkgs_dir`, `substituters`, `trusted_public_keys`, `allow_source_build`, `allow_packages`, `deny_packages`, `max_packages`, `max_profiles`, `store_dir`, `resolve_timeout`; caches per-package eval results in memory and `<cache_dir>/eval-cache/`) |

**Requirements.** **`gvisor`** runs on Linux only (x86_64 and ARM64, kernel 5.6 or newer, with unprivileged user namespaces; works inside cloud VMs/containers without `/dev/kvm`). **`microsandbox`** runs on Linux (`/dev/kvm`), macOS (Apple Silicon Hypervisor.framework), and Windows (WHP) via the `msb` CLI (out-of-process — Sandclave remains pure Go `CGO_ENABLED=0`) and enforces unified `net` ACLs via `--net-rule`. When the configured runtime cannot run on the host, the engine still starts and every shell call fails with one sentence saying what is missing.

**Memory and CPU limits.** Under `gvisor`, limits are enforced by the kernel through a systemd scope when the host has a systemd manager (otherwise jobs run without those two limits, while PIDs, tmpfs sizes, time limit and output cap still apply). Under `microsandbox`, memory (`--memory`) and CPU (`--cpus`) limits are enforced directly by the microVM hypervisor. `sandclave doctor` reports the active provider, its version, whether limits are enforced, and whether each environment is usable.

**One host, one data directory.** Two engines sharing a `data_dir` would clear each other's job state at start.

#### Agent profile (spawnable)

```
profiles:
  agent:
    coder:
      model: default
      loop: ./loop.ts
      skills: [mcp:github/search_code]
      capabilities: [llm.chat, tools]
      can_contact: []
      credentials: [deploy_token]   # credential.get allow-list for children
      extras:                       # read-only via agent.config() in the child
        workflow: release-train
        goal: { type: autonomous, max_turns: 12 }
      budget:
        tokens_per_day: 100000
        window: 168h            # optional rolling window; omit for daily reset
```

A spawn profile that declares `budget.tokens_per_day` gets a metered LLM pool **shared by every child spawned from it**, so a project type (manager + workers) draws from one budget. With `window` set, usage drains continuously as commits age past the window instead of resetting at the day boundary.

`extras` and `credentials` carry over to every child, so a spawned loop calling `agent.config()` sees its own profile options and its credential allow-list — the same shape a static agent sees.

## Channels and network

### `gateway` — one shared HTTP listener

All HTTP channels (`webhook`, `github`, `telegram` webhook/auto, `qq` webhook, `feishu` webhook, `wecom`, `discord` interactions, `slack` events, `onebot11`/`onebot12` `ws_reverse` & `webhook`, `openai`) mount paths on **one shared HTTP server** — there is no per-channel `listen`. Inbound polling/WebSocket/Gateway/Socket/Email channels connect outward and hot-reload live from Studio. The listener is set once at `gateway.listen` (default `:8080`), and the server also serves `GET /health` → `200 {"ok":true}` for probes and reverse-proxy health checks. `gateway.public_url` is the externally-reachable base (e.g. `https://bot.example.com`) used when the runtime should register webhooks for you.

| Key | Type | Default | Description |
| --- | --- | --- | --- |
| `gateway.listen` | string | :8080 | The single shared HTTP listener for every HTTP channel |
| `gateway.public_url` | string | — | External base URL; required for telegram `webhook`/`auto` |
| `gateway.route` | string | `plugin:per_chat` | Router loop script or plugin controlling message-to-session delivery |
| `gateway.trusted_proxies` | list | \[\] | CIDR blocks or IPs allowed to supply `X-Forwarded-For` / `X-Real-IP` |
| `gateway.router_workers` | int | 4 | Number of parallel router QuickJS-NG VM shards |
| `gateway.router_mailbox_size` | int | 2048 | Total ingress queue capacity across all router shards |
| `gateway.route_state_cache_ttl` | duration | 5s | Cache TTL for `router.state.get` (`"0"` / `"off"` disables caching) |
| `gateway.channels` | list | — | Channel definitions (below) |

#### Channel types

| Type | Description |
| --- | --- |
| `webhook` | POST → router → session → reply. **Sync** (default): the response parks until the agent replies or `timeout` (default `55s`) → 504. **Async** (`async: true`): 202 + a job id immediately; the reply is collected via `GET <path>result/<id>` (202 while pending) or POSTed to a caller-supplied `callback_url` — async jobs are never cut off by the sync timeout and expire after 15 minutes. Default path `/webhook/` |
| `github` | GitHub webhook intake: verifies the `X-Hub-Signature-256` HMAC with `secret`, acks 200 immediately, and forwards the event as an agent-typed message (payload `{type: project_event, source: github, event, data}`). No reply path. Default path `/hooks/github/` |
| `telegram` (`mode: polling`) | Default. Long-poll `getUpdates`, `allow_users` enforced. Clears any stale Telegram-side webhook first — getUpdates 409s while one is registered (e.g. reverting from webhook mode) |
| `telegram` (`mode: webhook`) | Receives POST updates at `path` (default `/webhook/telegram/`); requires `gateway.public_url`. Every delivery must carry the `secret_token` header (401/403 otherwise, checked before parsing); configured per channel, generated per boot when absent |
| `telegram` (`mode: auto`) | Probes `<public_url>/health` at startup: registers `setWebhook` when reachable, else `deleteWebhook` + long-poll. A `setWebhook` failure also clears the webhook before polling. Needs `gateway.public_url` |
| `qq` (`mode: websocket`) | Default. Tencent's official QQ Bot API v2 (QQ Open Platform). The runtime connects out to the QQ gateway with the app access token (fetched from `app_id` + `secret`, refreshed before it expires), subscribes to the intents for its `scenes`, heartbeats, and resumes the session after a dropped connection; nothing needs to be reachable from the internet. A close for disallowed intents or a banned bot stops the channel with an error |
| `qq` (`mode: webhook`) | The platform POSTs events to `path` (default `/webhook/qq/<name>/`); set `<public https url><path>` as the callback URL in the console (ports 80, 443, 8080 or 8443). Every request, the URL-validation handshake included, must carry a valid Ed25519 signature made with the key derived from `secret` (401/403 otherwise, checked before parsing) |
| `feishu` | Feishu / Lark bot (`app_id`, `secret`, WebSocket long connection or `webhook` with `encrypt_key`/`token`) |
| `wecom` | WeCom (Enterprise WeChat) bot/app (`corp_id`, `agent_id`, `secret`, `token`, `encrypt_key` on `path`) |
| `discord` | Discord bot (`token`, Gateway WebSocket or Interactions webhook `public_key` on `path`) |
| `slack` | Slack app (`token`, `app_token` Socket Mode or `secret` Events API on `path`) |
| `onebot11` | OneBot v11 (`ws`, `ws_reverse`, or `webhook`, optional `token`, `secret` HMAC-SHA1 on webhook; linkable via `/link`) |
| `onebot12` | OneBot v12 (`ws`, `ws_reverse`, or `webhook`, optional `token`, `private`/`group`/`channel` scenes; linkable via `/link`) |
| `email` | IMAP + SMTP reply channel (`mode: idle` default or `poll`, `imap_host`/`port`, `smtp_host`/`port`, credentials, `poll_interval`; linkable via `/link`) |
| `openai` | Serves the OpenAI Chat Completions API at `<path>chat/completions` and the model list at `<path>models`. `model` names one of the exposed `agents`, each of which runs its own `loop:`; point an agent at a pass-through loop calling `llm.forward()` to forward the client's messages, tools and sampling parameters to its model unchanged. `auth` is `user_token` (per-user bearer, needs `runtime.identity.enabled`), `key` (a shared key from `keys`) or `none` (loopback listeners only). `journal` defaults to `metadata` for this type, so conversation text never enters the audit journal. See [the OpenAI-compatible API](openai-api.md) |

Every HTTP channel `path` must end in `/` (a subtree mount). A UUID-style path segment is a recommended unguessable secret prefix. Two channels mounting the same path are a boot error, and so is an `openai` channel whose endpoints overlap another channel's subtree. Channel credentials (`telegram` `token`/`secret_token`, `github` `secret`, `qq` `secret`, `feishu` `secret`/`token`/`encrypt_key`, `wecom` `secret`/`token`/`encrypt_key`, `discord` `token`/`public_key`, `slack` `token`/`app_token`/`secret`, `onebot11`/`onebot12` `token`/`secret`, `email` `username`/`password`, and `openai` `keys`) are secrets (see the registry): env-interpolated on the single-file path, lazy references on the configdir path — and an unresolvable one skips the channel with a warning, never a boot failure.

**QQ Bot** (`type: qq`) details:

- **Scenes and intents.** `c2c` (private chats with the bot) and `group` (@-mentions of the bot in QQ groups; `group_all` receives all group messages) share the `GROUP_AND_C2C_EVENT` intent; `guild` (@-mentions in guild channels) uses `PUBLIC_GUILD_MESSAGES`; `dm` (guild direct messages) uses `DIRECT_MESSAGE`, which the platform grants on application, so it is not in the default set.
- **Sessions.** Each message's reply target, and its `payload.chat_id` for the router, is `c2c:<user_openid>`, `group:<group_openid>`, `guild:<channel_id>` or `dm:<guild_id>`, so a group or channel is one conversation and each private chat is its own. The sender is `user:qq:<openid>` (`member_openid` in groups, the author id in guilds); the payload also carries the scene, message id, event id, `union_openid` and the nickname when the platform sends them. QQ authenticates senders, so the identity layer treats them as verified and linkable.
- **Replies.** Within the platform's passive-reply window (60 minutes for private chats, 5 for groups and guilds) a reply references the latest inbound message with `msg_id` and an increasing `msg_seq`, up to 4 replies per message in private chats and 5 in groups. After that, or when the platform answers that the window has closed, the reply goes out as a proactive message, which the platform rate-limits and a user can turn off. Long text is split into chunks of at most 1800 characters.
- **Markdown.** With `markdown: true`, text replies in private chats and groups go out as markdown messages (`msg_type: 2`), still passive within the reply window; guild channels and DMs stay plain text. Markdown is a capability the platform grants per bot. If it refuses a markdown message, the same text is resent as plain text and markdown pauses for 10 minutes, so nothing is lost while the bot lacks it. A fenced code block cut by chunking is closed at the end of one chunk and reopened at the start of the next.
- **Media.** Inbound attachments are downloaded under the channel's `media` policy; a voice message with no text uses the platform's speech-recognition text. Outbound, QQ fetches media exclusively by public URL: the channel requires either `media.backend: s3` (short-lived SigV4 presigned GET URLs) or `media.temp_url.enabled: true` with `gateway.public_url` (HMAC-SHA256 temporary HTTP URLs), and is skipped with a boot warning when neither is configured. Blob-store handles and inline images (such as WebP/PNG outputs from models) are automatically transcoded into QQ-compatible formats (JPEG/PNG, capped at 10 MiB) and cached as derived variants before signing the URL (uploaded as rich media in private chats and groups, or sent as an image link in guilds).
- **Duplicates.** The platform may deliver a message more than once (a webhook retry, a replay after resume); repeats of a message id within 30 minutes are dropped.
- **Console setup.** Copy the AppID and AppSecret from the bot's page at q.qq.com. For webhook mode, enter the callback URL there and add the runtime's egress IP to the IP allowlist the console asks for; for websocket mode only the allowlist applies. While the bot is in sandbox, only the sandbox groups, guilds and members you configure in the console can reach it.

**Audit mode** is per channel: `journal: full` (the default for every type except `openai`) records message text and attachment descriptors, `journal: metadata` (the `openai` default) records one row per message with ids, sizes, user and timings and **never the text**, and `journal: off` records nothing for that channel. See [`audit`](#audit--message-journal).

**Inbound media** is opt-in per channel via a `media:` block — an allow-list of MIME patterns (`image/*`, `application/pdf`, `audio/*`, …) plus `max_bytes` (default 8 MiB). Telegram downloads the file (getFile), webhook accepts base64 `attachments`; bytes land in the content-addressed blob store (local filesystem by default, or S3/MinIO via the top-level `media:` config) and the message carries tiny part descriptors. With no media block, attachments are dropped and only the text/caption flows.

```
gateway:
  listen: ":8080"               # the single shared listener (default :8080)
  public_url: ""                # external base, e.g. https://bot.example.com
  channels:
    - type: webhook
      path: /webhook/dev/9f2c.../   # subtree; UUID segment = secret prefix
      agent: bot
#     timeout: 120s                 # sync reply wait (default 55s)
#     async: true                   # or fire-and-poll: 202 + job id, then
                                    # GET result/ or callback_url
#     media:                        # optional — media ingestion off by default
#       max_bytes: 8388608
#       allow: [image/*, application/pdf]
    - type: github
      path: /webhook/github/9f2c.../
      secret: ${GITHUB_WEBHOOK_SECRET}   # required HMAC key (cannot be empty)
      agent: bot
    - type: telegram
      token: ${TG_TOKEN}
#     secret_token: ${TG_WEBHOOK_SECRET}  # webhook auth; empty = generated per boot
      mode: auto                 # polling (default) | webhook | auto
      allow_users: [123456789]
      agent: bot
      media:
        max_bytes: 8388608
        allow: [image/*, application/pdf]   # photos + docs feed the vision model
    - type: qq
      name: qq
      agent: bot
      app_id: "102xxxxxx"            # the bot's AppID (QQ Open Platform console)
      secret: ${QQ_BOT_SECRET}       # the AppSecret
      mode: websocket                # websocket (default) | webhook
#     path: /webhook/qq/qq/          # webhook mode only (this is the default)
#     scenes: [c2c, group, guild]    # c2c | group | group_all | guild | dm (default c2c, group, guild)
#     api_base: https://api.bot.qq.com   # default
#     markdown: true                 # markdown replies in private chats and groups
#   - type: email
#     name: mail
#     agent: bot
#     mode: idle                     # idle | polling
#     imap_host: imap.example.com
#     smtp_host: smtp.example.com
#     username: ${MAIL_USER}
#     password: ${MAIL_PASS}
#   - type: discord                  # token, public_key, mode: gateway | interactions
#   - type: slack                    # token, app_token (socket) | secret (events)
#   - type: feishu                   # app_id, secret, token, encrypt_key
#   - type: wecom                    # corp_id, agent_id, secret, token, encrypt_key
#   - type: onebot11
#     name: ob11
#     agent: bot
#     mode: ws                       # ws | ws_reverse | webhook
#     api_base: ws://127.0.0.1:3001
#     token: ${ONEBOT11_TOKEN}
#     scenes: [private, group]       # private | group | group_all
#   - type: onebot12
#     name: ob12
#     agent: bot
#     mode: ws                       # ws | ws_reverse | webhook
#     api_base: ws://127.0.0.1:8088
#     token: ${ONEBOT12_TOKEN}
#     scenes: [private, group, channel] # private | group | group_all | channel | channel_all
    - type: openai
      name: api
      path: /v1/                     # serves <path>chat/completions and <path>models
      agents: [bot]                  # exposed as model ids
      auth: key                      # user_token | key | none (loopback only)
      keys: ["${COMPAT_API_KEY}"]    # auth: key
#     timeout: 600s                  # whole-request limit (default 600s)
#     max_request_bytes: 33554432    # POST body limit (default 32 MiB)
#     journal: metadata              # full | metadata | off; metadata is this type's default
#     expose_reasoning: false        # send model reasoning as reasoning_content
```

> **Breaking change**: the per-channel `listen:` field was removed. Configs that still carry it fail to load with `field listen not found in type config.Channel`. Move each channel's port to the single `gateway.listen`, give every HTTP channel a `path` ending in `/`, and set `gateway.public_url` for telegram webhook/auto.

### `mcp.servers`

```
mcp:
  servers:
    filesystem:                  # stdio: requires sandbox: or explicit unsafe_host: true
      command: npx
      args: ["-y", "@mcp/server-filesystem", "/data"]
      sandbox:
        env: node
        network: none
    affiliate:                   # Streamable HTTP: the runtime dials a running server
      url: https://mcp.internal.example/mcp
      token: ${MCP_AFFILIATE_TOKEN}   # sent as Authorization: Bearer
```

A server declares **either** `command` (spoken to over stdio) or `url` (a Streamable HTTP endpoint, dialled). Both are connected once at boot, and a server that fails to connect is skipped with a warning rather than stopping the run. In `self_hosted` mode, stdio `command:` servers require either a `sandbox:` block (`env`/`image`/`rootfs`, `network`, `net`, `env_vars`, `mounts` — running the server inside gVisor or Microsandbox) or explicit `unsafe_host: true` to run directly on the host. In `runtime.mode: hosted`, host-launched stdio `command:` servers are refused at validation and boot. The HTTP transport is what lets an integration live outside this repository entirely — a separately deployed, separately versioned service, which is how the runtime supports proprietary or licensed connectors without shipping them. `token` applies to the HTTP transport only and is sent as a bearer credential exclusively to that configured origin (cross-origin redirects are refused); leave it unset for an endpoint that needs none.

Tools discovered at connect enter the registry as `mcp:<server>/<tool>`. If the server disconnects, invocations return structured `unavailable`.

### `search`

```
search:
  default: ollama               # engine used when a call omits `engine`
  engines:
    doubao:
      api_key: ${DOUBAO_API_KEY}   # Volcano Engine web-search Custom API
    ollama:
      api_key: ${OLLAMA_API_KEY}   # ollama.com hosted web search
    stackoverflow:
      site: stackoverflow          # optional; any StackExchange site (default stackoverflow)
      # api_key optional — anonymous quota is 300 req/day; a free app key lifts it to 10k
    github:
      # repository search — api_key optional (a token lifts 10 req/min to 30/min)
    youtube:
      api_key: ${YOUTUBE_API_KEY}  # YouTube Data API v3 — required; ~100 searches/day quota
```

Configures the engines behind the native `search.*` script ops (`search.engines()` and `search.web(query, { engine })`), gated by the `net.search` capability; omitting `engine` uses `search.default`. With no engines configured `search.engines()` returns an empty list and `search.web()` reports unavailable. Per-engine `base_url` and `timeout` are optional overrides. Results normalize to `{ok, query, engine, count, results, time_cost_ms}` where each hit is `{title, url?, site?, summary?, snippet?, content?, published?, score?, engine?}`; `score` is engine-native (doubao is a 0..1 relevance, stackoverflow is the raw upvote count, github is the stargazer count; youtube has none). doubao, ollama, and youtube (and the grounded engines google\_search/x\_search) need an `api_key`; stackoverflow and github need none (the `site` field picks any StackExchange network site, e.g. `superuser` or `serverfault`). A missing or unresolvable key **skips the engine with a boot warning** instead of failing the boot; if the skipped engine was `search.default`, the default falls back to the sole surviving engine (or none). github searches repositories and honors GitHub's full qualifier syntax in the query (`language:go stars:>100 pushed:>2024-01-01`). youtube searches videos via the YouTube Data API v3 (site = channel title, content = description, a `LIVE:` snippet prefix marks live broadcasts); the shared `time_range` maps to `publishedAfter`/`publishedBefore` — note search.list costs 100 quota units per call (~100 searches/day on the default project quota), and a spent quota surfaces an honest `quotaExceeded` error.

### `browser`

```yaml
browser:
  enabled: true              # false by default unless browser fields are set
  engine: chromium           # chromium (default) | firefox | webkit
  ws_endpoint: ""            # optional remote Playwright server ws://...
  cdp_url: ""                # optional remote Chromium CDP http://... or ws://...
  executable_path: ""        # optional local browser binary override
  headless: true             # default true
  timeout: 30s               # per-action/navigation bound (default 30s)
  idle_timeout: 5m           # idle context reaper timeout (default 5m)
  max_sessions: 4            # max concurrent browser contexts (default 4)
```

Configures the Playwright headless browser engine exposed to loops via the native `browser.*` ops (`open`, `goto`, `click`, `fill`, `type`, `press`, `wait_for`, `content`, `screenshot`, `eval`, `close`) under the `net.browser` capability. Loops that want model-accessible browser actions register `tool.use("browser")` / `tool.use("preset.research")` or explicit `tool.def(...)` wrappers backed by `browser.*`.

`browser.goto` and in-page HTTP requests are governed by the unified `net` ACL policy (including the per-agent narrowing profile `agents.<name>.net`), blocking loopback, private, link-local, and denied destinations before navigating. `browser.screenshot` saves rendered captures as media handles (and optional session scratch files) rather than streaming raw bytes into model context.

### `net` — outbound connection policy & egress transport

```yaml
net:
  default: allow_public      # allow_public | deny
  allow_hosts: []
  deny_hosts: []
  allow_cidrs: []
  deny_cidrs: []
  allow_ports: []
  deny_ports: []
  allow_udp: false
  allow_private: false       # default; true disables the private-address guard
  allow_raw_ip: false
  max_conns: 0               # per-session / channel ceiling
  max_egress_bytes: ""
  max_ingress_bytes: ""
  max_total_bytes: ""
  egress:
    interface: eth1                      # optional OS NIC bind (SO_BINDTODEVICE on Linux)
    local_addr: 10.0.1.50                # optional explicit source IP
    proxy: ${SANDCLAVE_EGRESS_PROXY}     # optional http://, https://, socks5://, or socks5h:// URL
    proxy_dns: false                     # false = local anti-SSRF DNS + IP check before proxy
    bypass_hosts: [api.internal.local]   # skip proxy (still bound & ACL-checked)
    allow_opt_out: false                 # defaults to false in hosted mode, true in self-hosted
  channels:
    browser:
      deny_hosts: ["*.internal"]
    http:
      egress: direct                     # opt out when allow_opt_out is true
```

Governs outbound network access **uniformly** across HTTP (`http.request`, `tools.http`, MCP Streamable HTTP), `search.*`, Playwright `browser.*`, sandbox shell egress, managed Telegram, and SSH from one policy hierarchy. Named ACLs live under `profiles.net` and individual agents bind `agents.<name>.net` (a profile name or inline block), which can only **monotonically narrow** the engine-wide `net:` policy.

`net.egress` controls **how** guarded traffic leaves the host (bound NIC/source IP and/or mandatory upstream proxy). Child scopes (`net.channels.*`, `profiles.net.*`, `agents.*.net`, `tools.http[].egress`, `mcp.servers.*.egress`, `search.engines.*.egress`) can opt out (`egress: direct`) or override transport settings when `net.egress.allow_opt_out` is enabled (disabled by default in `runtime.mode: hosted`). For multi-tenant virtual cells, host operators can define named `profiles.egress.*` pools and assign defaults via `runtime.cells.default_egress_profile` / `plan_egress_profiles` or per-cell `egress_profile` on `/admin/api/cells`.

The guard refuses connections to loopback, RFC 1918, carrier-grade NAT, link-local (including `169.254.169.254`), unique-local, multicast, and reserved ranges at dial/connection time so DNS rebinding and cross-host redirects cannot bypass it. Zoned addresses (`http://[fc00::1%25en0]/`) are rejected outright and IPv4-mapped IPv6 addresses (`::ffff:10.0.0.1`) are unmapped before range checks.

**Trade-off:** guarded transports intentionally ignore process `HTTP_PROXY` / `HTTPS_PROXY` env vars so proxy tunnels cannot mask destination IPs; configure mandatory proxies explicitly via `net.egress.proxy` (keeping `proxy_dns: false` to validate resolved IPs locally before dialing the proxy). Note that `198.18.0.0/15` (the default fake-IP pool for Clash/mihomo and sing-box TUN mode) is blocked as a benchmarking range unless explicitly allowed.

`allow_private: true` disables the private-address guard globally and logs a boot WARN naming the risk. Keep it off in untrusted deployments; platform-shared `models:` remain administrator-configured and use the runtime's direct HTTP client, whereas cell BYOK models (`cell:*`) are forced through `netguard` (`allow_private: false`) and the cell's resolved `net.egress`.

## Storage and observability

### `media` — blob store backend

```
media:
  backend: fs                 # fs (default) | s3
  dir: ./data/media           # fs root (default: beside the persistence db)
  retention: 168h             # per-scope grant lifetime (default 7d; 0 = forever)
  derived_ttl: 24h            # cached transcoded variant TTL (default 24h)
  temp_url:                   # optional HMAC-SHA256 temporary HTTP endpoint (for fs + QQ)
    enabled: false
    path: /media/t/           # route prefix mounted on gateway.listen (must start & end with "/")
    ttl: 10m                  # signed URL lifetime (default 10m)
    secret: ${MEDIA_TEMP_URL_SECRET}  # optional on single-node (ephemeral per boot); required in fleets
  s3:                         # required when backend: s3 — works with AWS S3 and MinIO
    bucket: my-media
    region: us-east-1
    endpoint: ~               # set for MinIO/S3-compatible (path-style); empty = AWS (virtual-hosted)
    public_endpoint: ~        # optional public base URL for presigned GETs when endpoint is internal
    prefix: sandclave         # object key prefix
    access_key: ${S3_ACCESS_KEY}
    secret_key: ${S3_SECRET_KEY}
```

Selects the centralized media plane where bytes ingested from channels, LLM outputs (`reply.media`), MCP tools, and the script border live. Objects are content-addressed (`media:<sha256>` handles) regardless of backend, so loops and the audit journal never change shape when you switch; only handles cross the script bridge, and egress sinks (models and channels) materialize raw bytes or signed URLs with automatic image transcoding and derived-variant caching. Access is enforced per engine-stamped scope (`user:<uuid>` or `agent:<name>`) via grant records in the runtime store while preserving content deduplication, and deleting a user purges all of their grants. The `s3` backend speaks plain SigV4 (no SDK): repeated writes of the same bytes are deduped by a HEAD before PUT, and the secret key never appears in any error. When `temp_url.enabled: true` (requiring `gateway.public_url`), the runtime serves short-lived HMAC-SHA256 signed URLs under `temp_url.path` so URL-only channels such as QQ can work on local `fs` storage without S3.

### `files` — user-scoped file store

```
files:
  backend: fs                 # fs (default) | s3 (AWS S3, MinIO, Cloudflare R2)
  dir: ./data/files           # fs root (optional; omit to share media's blob store)
  s3:                         # same fields and resolution as media.s3 (optional separate bucket)
    bucket: my-files
    region: auto
    endpoint: https://<accountid>.r2.cloudflarestorage.com
    access_key: ${R2_ACCESS_KEY_ID}
    secret_key: ${R2_SECRET_ACCESS_KEY}
  max_file_bytes: 33554432    # per-file ceiling (default 32 MiB)
  max_tenant_bytes: 1GiB      # per-tenant storage ceiling (0/empty = unlimited)
  max_total_bytes: 10GiB      # instance-wide storage ceiling across all scopes (0/empty = unlimited)
  scratch_ttl: 24h            # per-session scratch lifetime; 0 = no expiry
  gc_grace: 24h               # blob GC grace window; 0 = GC disabled
```

Backs the `files.*` script ops (cap `files`): user-scoped project trees with engine-native snapshot versioning, plus per-session scratch. By default, when `files` sets no explicit `backend`, `dir`, or `s3` block, it shares `media`'s blob store and one unified hourly mark-sweep GC protects the union of `files_meta` references and active media grants past `gc_grace`; setting `files.backend`, `files.dir`, or `files.s3` keeps a dedicated separate blob store while still letting `media` read handles from it as a fallback.

File bytes are content-addressed in the blob store exactly like media; snapshot metadata lives in the runtime store's `files_meta` table (SQLite or PostgreSQL, inspectable). Storage ceilings (`max_tenant_bytes`, `max_total_bytes`) are enforced on writes and reported to Studio. S3-compatible endpoints need a real SigV4 key pair — a bearer token cannot speak S3. An unresolvable credential pair disables the store with a boot warning (the ops then fail honestly), never a boot failure.

### `audit` — message journal

```
audit:
  enabled: true               # default on
  retention_days: 90          # prune horizon; 0 = keep forever
```

The core journals every message to a `message_journal` table in the runtime store (SQLite or PostgreSQL): inbound at the router (stamped with a stable message id and a `routed`/`dropped_queue` status), outbound at each session's egress (`delivered` / `failed` / `blocked_safety`, correlated to the inbound id it replies to). Rows carry channel, chat, sender, agent, session, text, attachment descriptors, text and attachment sizes, and provenance. A channel's `journal:` setting narrows that: `metadata` keeps the row and its sizes without the text or attachments, and `off` writes no row for that channel. This is a trust-boundary feature: loops and channels can neither bypass nor forge it — media is recorded by handle only, keeping the audit trail small. Pruning runs at boot and daily against `retention_days`.

### `usage` — token ledger

```
usage:
  events: false               # per-call detail rows (default off; the daily rollup is always written)
  retention_days: 30          # prune horizon for the ledger; 0 = keep forever
  default_tokens_per_day: 0   # per-user daily limit; 0 = unlimited. A profile's own limit overrides it
```

The daily rollup (`usage_daily`) tracks both token counts and micro-USD costs (configured via top-level `pricing.models` per model and `pricing.worker_cpu_sec_usd`), feeds every quota and agent budget decision, and stays in the runtime store. Per-call events go to the log plane when one is configured. `GET /admin/api/usage` and Studio's Usage screen read the rollup.

### `pricing` — cost rates

```yaml
pricing:
  models:
    default: { input_usd: 3.0, cached_input_usd: 0.3, output_usd: 15.0 } # per 1M tokens
  worker_cpu_sec_usd: 0.00002
  worker_memory_mb_min_usd: 0.000001 # reserved (not yet wired into cost estimation)
  sandbox_bandwidth_gb_usd: 0.09     # reserved (not yet wired into cost estimation)
```

### `observability.tracing` — OTLP and Langfuse export

```yaml
observability:
  tracing:
    enabled: true
    provider: otlp             # otlp (default) | langfuse
    endpoint: https://otel.example.com
    service_name: sandclave
    sample_rate: 1.0
    include_payloads: false
```

Exports turn, op, reply, and safety spans asynchronously over OTLP/HTTP JSON (`headers`, `public_key`/`secret_key` for Langfuse, `batch_size`, `flush_interval`, `timeout`).

## Agent definitions

### `packages` — named script packages

```yaml
packages:
  my_agent: ./loops/my-agent   # referenced by agents as loop: package:my_agent
```

The runtime also embeds two built-in packages: `standard_tools` (loaded automatically by `tool.use(...)` / `tool.set(...)` / `tool.builtin(...)`, or via `// af-import: standard_tools`) and `sandclave:loops/v1` (imported via `import { loops } from "sandclave:loops/v1"`).

### `tools.policy` and `tools.http`

```
tools:
  policy:
    default: all          # all | none
    forbidden: [social_post, auto_purchase]
    overrides:
      "http:crm_lookup": { needs_confirm: true }
      "mcp:github/create_issue": { needs_confirm: true }
      "web_search":
        description: "Search the deployment's runbooks."   # verbatim replacement,
                                                           # or {prompt: } from prompts:
        params:                            # shallow-merged into parameters.properties
          query: { description: "What to look up, in the user's words" }
        needs_confirm: false               # policy fields: kind, needs_confirm, permission
        kind: read                         # read | write | destructive
  http:
    - name: crm_lookup
      description: "Look up a customer record"
      method: GET
      url: https://crm.example.com/v1/customers
      query: { email: "{email}" }
      auth: { service: crm_api }
```

Overrides are baked into the registry once at boot, after every tool is registered (`tools.http`, MCP) and before any agent set is exposed. A `params` entry naming a param the schema does not declare is skipped with a warning, never an error. Policy fields apply per tool; `kind` (`read`, `write`, `destructive`) classifies side effects for hosted-mode authorization, and `permission: forbidden` removes the tool from every exposed set. `tools.http` declares REST endpoints registered as `http:<name>` with runtime-managed credential injection and `net` ACL enforcement.

**Reaching script-declared tools**: an override may also name a tool a loop declares with `tool.def` (static spec or factory), `tool.use`, or `tool.set`. A `tool.builtin` definition must first be registered. Those entries are not baked at boot (the tool does not exist until a chunk loads); they are resolved when the loop builds its list, against the live prompt registry, so editing a `file:`-backed prompt shows up on the next `tools.list()`. A misspelled *prompt key* is still a boot error for either kind of tool. A tool name that is neither registered nor declared by any loaded loop cannot be caught at boot, so it is logged once at boot as held for a script declaration (one informational line naming them, so a typo is visible before any agent takes a turn) and then warned about once per name the first time a loop declares its tools without claiming it.

### `agents`

```
agents:
  bot:
    loop: ./loop.ts
    project: workspace                  # optional default files/shell project
    model: default
    instructions: ./prompts/bot.md     # or {prompt: assistant_system} — see prompts:
    capabilities: [llm.chat, memory, tools, agent.send, net.search, shell.exec, net.mail]
    skills: [mcp:github/search_code, web_search]
    memory: conversational     # preset, or inline
    safety: default
    net: corp_egress                    # optional profiles.net name or inline ACL
    shell: sandboxed                    # optional
    ssh: prod_box                       # optional
    can_contact: [worker]               # ACL
    budget:
      tokens_per_day: 500000
      window: 24h                       # optional rolling window; omit for daily reset
    persistent: true                    # optional — daemon agent (see below)
    credentials: [deploy_token]         # optional — credential.get allow-list
    inherit_user: false                 # optional — run tenant-less even when delegated to
    extras:                             # optional — read-only via agent.config()
      goal: { type: autonomous, success_signal: "PR merged", max_turns: 40 }
      workflow: release-train
```

**Capability ceiling**: `plugins.allow_capabilities` (global) ⊇ `agents.<name>.capabilities` (per-agent) ⊇ spawn-spec grants (child). You cannot delegate what you lack. If an agent omits `capabilities` it gets the defaults `[llm.chat, memory, tools, agent.send, net.http, users]` — note `net.search`, `net.browser`, `net.mail`, `shell.exec`, `net.ssh`, `files`, `session.state`, `scheduler`, `channel.push`, `os.env`, `agent.request`, and `agent.spawn` are *not* defaults and must be declared explicitly.

**Capabilities are enforced at runtime**, not merely validated at boot. Each capability gates the script ops behind it: `llm.chat` → `llm.*` and `openai.request`, `memory` → `memory.*` and `store.*`, `tools` → `tools.*`, `shell.exec` → `shell.*`, `net.ssh` → `ssh.*`, `net.http` → `http.request`/`http.get`/`http.post`, `os.env` → `os.env` (disabled in hosted/cell mode), `net.search` → `search.*`, `net.browser` → `browser.*`, `net.mail` → `mail.*`, `scheduler` → `scheduler.*`, `files` → `files.*`, `session.state` → `session.state.*`, `users` → `user.*`, `channel.push` → `session.push` / `session.push_user`. An agent that omits one is refused with a message naming the op, the agent and the missing capability — the op stays addressable and fails clearly rather than vanishing into an undefined-property error. `agent.send`, `agent.request` and `agent.spawn` were always enforced this way; the rest now match. `runtime.*` and `credential.get` are deliberately ungated — the first is loop machinery every agent needs, the second is already scoped by the agent's own credential list. A boot warning lists exactly what was withheld from each agent and profile. Set `plugins.enforce_capabilities: false` (default `true`) only to keep a configuration running that depended on every agent having every op.

**Explicit separation of loops, tools, and memory.** Each kind uses its own unambiguous naming:

- **Tools** come from explicit registrations. Choose [standard tools](standard-tools.md) with `tool.use` or `tool.set`, define custom handlers with `tool.def`, or configure `tools.http` and `mcp:<server>/<tool>`. Use model names such as `files_read` in `skills`.
- **loops and plugins** are `plugin:<name>` or `package:<name>`: `plugin:per_chat`, `plugin:recency`, `plugin:semantic` (since paths never start with `plugin:`);
- **memory providers** are bare: `sqlite`, `qdrant`, `redisvector` — the `provider:` key already says what kind of name it is;
- the **built-in memory profile** is `conversational`, and that name is now reserved: a `profiles.memory` entry of the same name is a boot error rather than a profile that could never run.

The old `builtin:` spellings are recognized and rejected with hints explaining what to write instead (for example `builtin:per_chat` → `plugin:per_chat`, `builtin:sqlite` → `sqlite`). A `skills:` entry matching no statically registered tool is *not* flagged, because loops declare their own model-visible tools with `tool.def(...)`.

**Profile extras & credentials**: `extras` is deployment-specific, read-only profile data surfaced to the loop by `agent.config()` (a `goal` block is hoisted to a top-level `goal` key; everything else lands under `extras`). Values that are *exactly* a secret reference — `${VAR}`, `${VAR:-default}`, or `cred:<service>` — are never resolved for this surface: on the configdir path they stay raw and render as opaque markers (`{ env: "VAR" }` / `{ cred: "service" }`), so no resolved secret reaches a loop (or a spawned child); a string that merely embeds a reference (`prefix-${VAR}`) is an ordinary literal and expands as usual. `credentials` is the allow-list for `credential.get()`: an agent can only fetch a stored secret it names here; empty or missing = no access. Both fields apply to spawn profiles too and reach every child.

**Daemon agents**: sessions normally spawn lazily on first message. An agent with `persistent: true` receives a synthetic `{ type: "boot", from: "system:supervisor" }` message once the runtime is up (after channels register), so cron schedulers and queue consumers start without external traffic.

**Tenant scope follows a delegation**: an agent hop (`agent.send` / `agent.request` / `agent.reply`) carries the sending turn's tenant on the message's core-stamped provenance, and the receiving agent acts as that tenant — so a fleet working for one person writes that person's files, memory and shell scope at every hop, not one fleet-wide scope. The stamp is taken from the sender’s engine-assigned identity and never from the payload, so a loop cannot name another tenant (`payload.user_uuid` is ignored, whoever wrote it). The chain can only attenuate: an agent has the tenant it was given or none. `inherit_user: false` opts an agent out of inheriting across a hop — it then runs tenant-less in the shared `service` stratum — while a person talking to it directly still reaches it under their own scope. Available on spawn profiles too.

**Budget**: `tokens_per_day` wraps LLM calls in reserve/commit/release against a token pool. By default the pool resets daily; set `window` (e.g. `24h`, `168h`) for rolling-window accounting where usage drains continuously as commits age out — no midnight cliff. A call that would exceed the budget is denied (counted in `sandclave_budget_denied`).

### `prompts` — a deployment-wide prompt registry

```
prompts:
  assistant_system:
    file: ./prompts/assistant.md       # resolved relative to the configdir
  distiller:
    inline: "You are a memory distiller..."   # literal (text: is an alias)
  kb_header:
    inline: "[Knowledge base — recalled facts with provenance]"
```

One place for system-prompt, tool-prompt, injection-prompt and distillation text, so it is not hardcoded in scripts or duplicated across files. Each entry names *exactly one* of `file:`, `inline:`, or `text:` (an alias for `inline:`); a `file:` that cannot be read fails the boot, and a profile or tool override naming a key that is not defined fails the boot — a missing prompt never degrades into a silently empty string. Prompt files are read at load time (and re-read when they change) and resolved relative to the configdir (single-file configs resolve them relative to the config file itself). The resolved text is surfaced read-only to every loop as `agent.config().prompts` (an empty object when no prompts are declared), keyed by the same names.

**Referencing a prompt**: `instructions` on an agent or spawn profile accepts either a file path (as before) or `{prompt: <key>}`, which makes the registry text that agent's system prompt. Tool overrides accept the same form for a description: `description: {prompt: <key>}` alongside the existing literal string. A `file:`-backed entry is *live*: editing the file republishes its text to every loop's `agent.config().prompts` and refreshes in place the system prompt of any agent sourced from that key, with no session restart (an unreadable file warns and keeps the text already published). The `prompts:` block itself is not live — adding a key, re-pointing one at a different file, or switching an entry between `inline:` and `file:` still needs a restart.

### `plugins`

```
plugins:
  dir: ./plugins
  allow_capabilities:           # global ceiling — nothing exceeds this
    - llm.chat
    - memory
    - tools
    - shell.exec
    - net.ssh
    - net.http
    - net.search
    - net.browser
    - net.mail
    - files
    - session.state
    - users
    - channel.push
    - agent.spawn
    - agent.send
    - agent.request
  enforce_capabilities: true    # default; false allowed only when runtime.mode is self_hosted
```

> **Pitfall:** when `allow_capabilities` is omitted, the built-in default ceiling intentionally omits `net.search` and `net.browser` — list them explicitly here whenever agents need web search or browser automation.

`plugins.dir` also **shadows builtins by name**: a file `<dir>/<name>.ts` (or `.js`, e.g. `./plugins/recency.ts`) replaces the embedded builtin of that name everywhere — loop/route refs (`loop: plugin:recency`, including the hot-reload watch path) and the support chunks loaded into every session. The shadow files are watched: a shadowed support chunk is re-read at every session start (the first one and each reload restart), and an edit restarts every live session, so it takes effect without a process restart. An unshadowed chunk is embedded and has no file to edit.

### `triggers` — scheduled and event tasks

```
triggers:                       # top-level, or triggers/*.yaml in a config directory
  - name: morning-digest
    cron: "30 9 * * 1-5"        # kind = cron  (5 fields)
    every: 15m                  # kind = every (ms, s, m, h, d)
    event: { channel: webhook, match: urgent }   # kind = event
    run_on_boot: false          # fire once at startup, then follow the schedule
    target: { profile: pm }     # a configured agent, or a spawn profile
    payload: { topic: news }    # copied verbatim into the fired message
```

**`every:` and `cron:` triggers are executed by the engine**, not by an agent: when one is due the runtime enqueues an ordinary message into the target's mailbox —

```
{ id: "cron:<trigger-name>:<unix>", type: "cron", from: "system:scheduler",
  payload: { ... }, ts: ..., provenance: { kind: "scheduler", principal: "trigger:<name>" } }
```

— into session `<target>|<trigger-name>`. No agent holds a capability for this and no loop needs a timer: scheduling is engine infrastructure, so a deployment can drop the user-space scheduler agent it used to run. Deliveries always journal and count (`sandclave_trigger_fires`), and fire at `info` (`debug` carries the next computed occurrence).

- `every:` takes a duration in `ms`, `s`, `m`, `h`, or `d`, compound and fractional allowed (`30s`, `15m`, `6h`, `1d`, `1.5h`, `2d12h`). The first fire is one interval after startup (or immediately with `run_on_boot`); subsequent fires are anchored to that first tick, so they do not drift. The shortest interval is 100ms.
- `cron:` takes the classic 5 fields (`minute hour day-of-month month day-of-week`) with `*`, `N`, `N-M`, `*/N`, `N-M/N`, and comma-separated lists. Day-of-week accepts `0`–`7` (both `0` and `7` are Sunday). When day-of-month *and* day-of-week are both restricted, a day matching *either* fires (the classic rule). Names (`mon`, `jan`) are not supported, and there is no seconds field.
- `cron:` fields are matched in `runtime.timezone_offset_hours` (a fixed UTC offset, default 0 = UTC). It is an offset, not a named zone, so a schedule never shifts under another region's daylight saving — `30 9 * * 1-5` with `8` means 09:30 UTC+8, every day of the year.
- `target.profile` names a configured agent or a spawn profile. A spawn profile resolves to the `spawn:<profile>` address — a top-level session running that profile's loop, model, and grants (no parent, no capability attenuation to a parent).
- `event:` triggers are **not** scheduled: the router and loops match those themselves. `runtime.triggers()` still returns the whole merged list, unchanged in shape, so loops that read it keep working.
- Triggers are validated strictly at boot: a malformed `cron:` expression, an `every:` interval under 100ms, or a `target.profile` that is neither an agent nor a spawn profile fails config validation.
