# Sandclave

A pure-Go, single-binary, self-hosted LLM agent runtime with embedded TypeScript/JS loops.

## What it is

Sandclave runs LLM-powered agents that can remember, use tools, execute shell commands, schedule background work, talk to other agents, and serve users through webhooks, `github`, Telegram, QQ, OneBot v11/v12, Feishu/Lark, WeCom, Discord, Slack, Email, and OpenAI-compatible clients. Every agent is defined declaratively in YAML; all behavior beyond the defaults comes from hot-reloadable TypeScript/JS plugins that hook into versioned interfaces exposed by the core.

## Design principles

- **Core provides capabilities; plugins provide behavior; YAML provides wiring.**
- **One VM state per session** — actor model, message-passing only.
- **Failure defaults to truthful** — unavailable tools return structured errors, never fabricated results.
- **Builtins are plugins** — shipped in the binary, shadowable by name, same contract as user plugins.
- **The capability boundary is a message protocol** — not a language API.

## Stack

| Decision | Choice | Rationale |
| --- | --- | --- |
| Runtime | Go (`CGO_ENABLED=0`) | Pure-Go single binary; goroutine-per-actor; trivial cross-compilation |
| Script | TypeScript/JS (`QuickJS-NG` / `wazero`) | Pure Go (no cgo); sandboxed TypeScript loops & extensions |
| Concurrency | Actors + worker pool | Script VM states park on async ops; no OS threads burned |
| UI & Docs | Sandclave Studio | Headless runtime serves `/admin/api/`; Studio provides the desktop/web workbench and offline docs |

**Current runtime overview**

- **Core & concurrency**: Actor-per-session runtime (`CGO_ENABLED=0`), embedded `QuickJS-NG` (over `wazero`) loops, scheduler triggers, budgets, safety filters, and Prometheus-style metrics.
- **Storage & vector search**: SQLite, Redis, and PostgreSQL for key/value and document rows, an in-memory volatile store, and vector search across pgvector, Qdrant, Redis Stack/RediSearch, PostgreSQL (`vector`), or SQLite.
- **Models & tools**: Sandclave Router (`sandclave`), Anthropic Messages, OpenAI Chat Completions, OpenAI Responses, Gemini Interactions, decision providers (`openai-decisions`, `gemini-decisions`, `systemone` for `llm.decide()`), and `rerank` providers; MCP (sandboxed stdio / Streamable HTTP), declarative HTTP tools, standard tools (`tool.use`, `tool.builtin`), script-declared tools (`tool.def`), embedded standard loops (`sandclave:loops/v1`), native web search (`search.*`), Playwright headless browser (`browser.*`), and sandboxed shell/SSH/file ops governed by unified `net` ACLs and declarative Nix packages (`shell.packages()`, `nova-nix` on Windows).
- **Channels & delivery**: Webhook (sync/async), GitHub webhooks (`github`), Telegram, QQ Bot, OneBot v11/v12 (`onebot11`, `onebot12`), Feishu/Lark, WeCom, Discord, Slack, Email (IMAP/SMTP), and `openai` Chat Completions sharing one listener.
- **Operations & tenancy**: Unified media/files store with snapshot versioning, user/group identity and quota layers, tenant shared memory pools, encrypted credentials, append-only log plane, disaggregated remote workers (`sandclave worker`) with isolated per-job netstack, regional fleet mode, and the headless Studio Admin API (`/admin/api/`).

## Install Guide

### Prerequisites

- **Go 1.27+** — Sandclave is 100% pure Go (`CGO_ENABLED=0`). No C/C++ compiler, no git submodules, and no `zig` are required on any OS.
- **GNU make** (optional) — convenience wrapper around `go build`, `go test`, and `go vet`.

### Windows / Linux / macOS

1. Install [Go](https://go.dev/dl/) 1.27 or newer.
2. Clone and build:

```
git clone https://github.com/sandclave/sandclave.git
cd sandclave
go build -o sandclave ./cmd/sandclave   # or sandclave.exe on Windows, or simply `make`
go test ./...
go vet ./...
```

Cross-compiling works natively with Go's standard environment variables (for example `CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build ./cmd/sandclave`, or `make TARGET_OS=linux`).

### Or start from a template

`sandclave init` writes a runnable starter deployment (`-layout dir` for a config directory), and `sandclave validate` and `sandclave doctor` check a config without starting the engine:

```
./sandclave init                 # writes sandclave.yaml
./sandclave validate             # load the config and compile every loop
./sandclave doctor               # offline checks: loops, credentials, models, channels
./sandclave doctor -online      # also reach the stores and backends (default for regional)
./sandclave                      # run; discovers system.yaml (config dir), sandclave.yaml, then config.yaml
```

### Verify the install

Save a minimal echo loop as `echo.ts` (the first line is the prelude API contract — a chunk without it is refused):

```
// af-prelude-version: 2
function loop() {
  while (true) {
    const msg = session.inbox();
    session.send("echo: " + (msg.text || ""));
  }
}
```

and a no-model config that wires it to a webhook as `sandclave.yaml`:

```
version: "1"
agents:
  echo:
    loop: ./echo.ts
gateway:
  listen: ":8080"
  channels:
    - type: webhook
      path: /webhook/
      agent: echo
```

Run it and hit the webhook with curl:

```
./sandclave run -config sandclave.yaml
# in another terminal:
curl -X POST localhost:8080/webhook/ -d '{"from":"alice","text":"hello"}'
```

You should see `echo: hello` in the response. Note the trailing slash — the webhook mounts the `/webhook/` subtree, and a POST to bare `/webhook` returns a `307` redirect that `curl -d` will not follow. Everything is on that one port, including the admin plane's probes:

```
curl http://127.0.0.1:8080/healthz   # liveness
curl http://127.0.0.1:8080/readyz    # readiness (503 while starting or draining)
curl http://127.0.0.1:8080/health    # the channel listener's own probe -> {"ok":true}
```

### Troubleshooting

| Symptom | Fix |
| --- | --- |
| `Nothing to be done for 'all'` after switching branches | The Makefile tracks Go sources and embedded script files, so this is rare. If the binary still looks stale, run `make clean && make` or `go build ./cmd/sandclave`. |
| Tests fail with SQLite / database locked | Run tests serially (`go test -p 1 ./...`) or remove stale `data/` directory between runs. |

### Updating

When a new version lands, pull and rebuild cleanly:

```
git pull
go build -o sandclave ./cmd/sandclave   # or `make clean && make`
```

## Quick Start

### Start from a scenario

Sandclave Studio hosts complete sample deployments under [`examples/`](https://github.com/sandclave/studio/tree/main/examples): a config, its TypeScript loop, persona prompt, `.env.example` and a README each. Copy the one closest to what you want, or point the runtime binary at it:

| Scenario | What it shows |
| --- | --- |
| [`qq-group-bot-fts`](https://github.com/sandclave/studio/tree/main/examples/qq-group-bot-fts) | QQ Group Chatbot (FTS5): SQLite FTS5 keyword recall (`plugin:recency`), shared per-group context, proactive `[NO_REPLY]` participation, Doubao search, and `fetch_page` |
| [`qq-group-bot-vec`](https://github.com/sandclave/studio/tree/main/examples/qq-group-bot-vec) | QQ Group Chatbot (Embedding): `bge-m3` SQLite vector semantic recall (`plugin:semantic`), shared per-group context, proactive `[NO_REPLY]` participation, Doubao search, and `fetch_page` |
| [`telegram-group-bot-fts`](https://github.com/sandclave/studio/tree/main/examples/telegram-group-bot-fts) | Telegram Group Chatbot (FTS5): SQLite FTS5 keyword recall (`plugin:recency`), shared per-group context, proactive `[NO_REPLY]` participation, Google/X search, `fetch_page`, and `browse_page` |
| [`telegram-group-bot-vec`](https://github.com/sandclave/studio/tree/main/examples/telegram-group-bot-vec) | Telegram Group Chatbot (Embedding): `bge-m3` SQLite vector semantic recall (`plugin:semantic`), shared per-group context, proactive `[NO_REPLY]` participation, Google/X search, `fetch_page`, and `browse_page` |

```
./sandclave validate -config examples/qq-group-bot-fts/sandclave.yaml
./sandclave run -config examples/qq-group-bot-fts/sandclave.yaml
```

Studio's **New agent** dialog starts with **Text assistant** (`standard-chat-v1`) and **File reader assistant** (`standard-file-reader-v1`) built on `sandclave:loops/v1`, alongside the four group chatbot templates (**QQ Group Chatbot (FTS5)**, **QQ Group Chatbot (Embedding)**, **Telegram Group Chatbot (FTS5)**, and **Telegram Group Chatbot (Embedding)**) with zero-TS **Starter settings** when creating an agent in **Projects**.

### Connecting & Using Studio

Studio endpoints under `/admin/api/studio/` are enabled by default (`runtime.studio.enabled: true`). To connect Sandclave Studio:

1. **Authenticate** with `ADMIN_TOKEN` or configure named tokens under `runtime.admin.operators`. For local desktop or proxy use, set `runtime.admin.socket` to a Unix socket or Windows named pipe. A token is still required.
2. **Browser connections** through Studio’s local proxy need no CORS changes. For direct access, list the exact origin in `runtime.admin.cors_origins` (for example `["http://127.0.0.1:5173"]`).
3. **Workbench**:
   - **Projects**: edit multi-file loop bundles in **Editor**, use the **Compose** dock for guided `sandclave:loops/v1` composition (with diff preview, undoable edits, expand to `loops.turn`, **Standard tools**, **Recipes**, and zero-write **Test draft**), configure models/capabilities/instructions in **Agents**, and inspect the live control-flow graph in **Topology**.
   - **Playground**: chat in **Chat** while following the executing node (including `loops.chat` and `loops.turn`) in **Flow**, inspect op timings/tokens/safety decisions in **Trace**, run deterministic mocked scenarios in **Replay & Eval** (`Unasserted` marks 0-assertion runs), and diff runs in **Compare**.

### Connect a real model

`provider` picks the wire format. Leave `base_url` empty to use that provider's official host, or set it to any compatible endpoint (Ollama, vLLM, LiteLLM, OpenRouter, a corporate gateway):

```
models:
  default:
    provider: openai          # API shape: sandclave | anthropic | openai | openai-responses | gemini | openai-decisions | gemini-decisions | systemone | rerank
    model: gpt-4o
    base_url: http://127.0.0.1:11434/v1   # Ollama / vLLM / LiteLLM / OpenRouter
    api_key: ${OPENAI_API_KEY}
    thinking: medium        # off | low | medium | high | xhigh | max; empty = provider default
    server_tools: []          # provider-native tools (gemini: google_search; openai-responses: web_search)
```

`provider` selects the request/response format. `base_url` selects the host. `api_key` may be empty for keyless local endpoints (Ollama) — except on `gemini`, whose client refuses to build without one. `thinking` sets the model's default thinking level — one provider-neutral vocabulary (`off` | `low` | `medium` | `high` | `xhigh` | `max`) that the runtime maps to each provider's native knob: an Anthropic `budget_tokens`, an OpenAI `reasoning_effort`, or a Gemini `thinking_level` (plus `thinking_summaries`, which is what asks for the summaries back). Empty sends nothing and the provider uses its own default; overridable per call via `llm.chat` `opts.thinking`. Three Gemini limits follow from its Interactions API SDK: the request has no rung below `minimal`, so `off` maps to `minimal` rather than disabling thinking; its generation config has no temperature field, so `llm.chat(messages, { temperature: ... })` is refused by name; and it refuses client-side function `tools` (use `openai`, `openai-responses`, `anthropic`, or `sandclave` when passing `tools: tools.list()`). `server_tools` names provider-native server-side tools that run inside the provider's completion — the runtime injects only the native tool entry, no client-side schema.
