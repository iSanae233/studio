# Sandclave Studio (web)

Sandclave Studio in a browser tab: build an agent, apply it live, chat with it
and watch every step of the turn. It talks to the runtime's `/admin/api/*`
surface. The [desktop app](../desktop) is this app in the system webview, so
a change here reaches both. The runtime stays
the source of truth for config, persistence, memory and traces; this app keeps
nothing on a server.

Built with React 19, TypeScript, Vite, Tailwind CSS 4 and CodeMirror 6.

## Run it

```bash
npm install
npm run dev          # http://127.0.0.1:5173, with hot reload
```

or as a built app:

```bash
npm run build
npm start            # http://127.0.0.1:4173 (PORT=… to change)
```

Then enter the runtime's address (`gateway.listen`, default
`http://127.0.0.1:8080`) and the admin token: `ADMIN_TOKEN`, a named operator
token, or the per-boot token Sandclave prints at startup.

Both commands serve the app **and a small local proxy** from one loopback
port. That proxy is what makes the browser version work without touching the
runtime's config — see the next section.

## How it reaches the runtime

A browser tab is a different origin from the runtime, and it cannot open a
Unix socket. There are two ways through:

| | Local proxy (default) | Direct |
|---|---|---|
| Path | browser → this origin `/__af/…` → runtime | browser → runtime |
| Runtime config | none | `runtime.admin.cors_origins: ["http://127.0.0.1:5173"]` (the exact origin in your address bar) |
| Unix socket / named pipe | yes | no |
| Needs `npm run dev` / `npm start` | yes | no — any static host works |

The welcome screen picks the proxy when it is available and says which route a
connection will take; **Route through Studio's local proxy** switches it.
Addresses can be a TCP origin, a Unix socket or a Windows named pipe:

```
http://127.0.0.1:8080
unix:///run/sandclave/admin.sock
npipe://sandclave-admin
```

The proxy (`server/proxy.mjs`) is deliberately narrow:

- it forwards only paths under `/admin/`, to the target named per request in
  the `X-AF-Target` header;
- that header is required, and the proxy never answers a CORS preflight, so a
  page on another origin cannot drive it;
- requests with a non-loopback `Host` are refused (DNS rebinding), as are
  cross-site fetches;
- it stores nothing and logs nothing: the bearer token passes through.

It binds `127.0.0.1`. To serve other machines, put your own TLS and
authentication in front and set `HOST` and `ALLOW_HOSTS`:

```bash
HOST=0.0.0.0 ALLOW_HOSTS=studio.internal npm start
```

The admin token can install agent logic and invoke tools. Treat a Studio you
expose like the admin API itself.

### Where the token is kept

- **Remember the token on this device** on: OS keychain on desktop (falling back to webview `localStorage`), or browser `localStorage` in web mode. **Lock** forgets it.
- Off: `sessionStorage` only. A reload keeps you signed in; closing the tab
  forgets the token.

A connection is saved as a profile only after it has worked, so a wrong
address or token never becomes the next visit's default. Profiles and the
switcher live in the connection pill in the command bar.

## Screens

- **Overview** — instance, region, version, uptime and config epoch; live
  sessions; storage usage vs cap meter; onboarding checklist (including **New
  text assistant draft**); agents and channels; credential store; sparklines of
  sampled counters; the instance registry. Refreshes every five seconds.
- **Projects** — IDE-style workbench with **Agents**, **Editor**, **Compose**,
  and **Topology** views for managing agents and spawn profiles (project filter,
  capabilities, persisted/runtime-only & live-session badges, standard assistant
  and group chatbot starter templates, chat, Builder, and delete), guided
  `sandclave:loops/v1` composition (diff preview, undoable edits, expand to
  `loops.turn`, preset member checkboxes in **Standard tools**, entry-targeted
  **Recipes**), zero-write **Test draft** (`Unasserted` badge and model /
  instructions source chips), `QuickOpen` symbol jump, multi-file TypeScript
  loops, shared packages, Orchestrator+Worker scaffolding, docked Run/Docs
  panels, and interactive Project/Loop topology with live multi-agent SSE trace
  overlay.
- **Builder** — agent and spawn-profile configuration across three tabs
  (`Config`, `Instructions`, `Raw YAML`) with preset pickers (model, memory, safety,
  net, shell, ssh), limits/budgets, Starter settings, capabilities, tools,
  `can_contact`, credentials, extras, **Compose** and **Test draft** on new
  static drafts, a Loop Source summary card linking to Projects, and docked Run /
  Script reference panels. **Validate** runs the runtime's boot-equivalent check,
  **Apply** installs it live, and **Apply & save** persists it.
- **Playground** — three-pane workspace: left **Threads** pane (agent picker,
  recent threads, optional act-as-user), wide center main pane with **Trace**
  (aggregated `op.start`/`op.end` ops with durations, time-travel scrubber, pin
  run, export to Replay), **Flow** (live Lezer-parsed Loop Flow CFG with
  sequential-step clustering, vertical multi-lane layout, 1-level helper
  expansion, 1-hop spotlight & smooth auto-follow camera, 45%–1000% zoom, and
  time-travel scrubber), **Replay & Eval** (`sandclave loop test` YAML
  runner), and **Compare** (side-by-side latency/token/output/aligned-op diff),
  plus a compact right-hand **Chat** pane with streamed replies, media/file
  attachments, and inline tool approval prompts.
- **Channels** — structured channel editors with write-only secrets, live
  testing, token rotation, and explicit `live` / `restart required` indicators.
- **Configuration** — tabbed hub (`/configuration/{models,memory,safety,credentials,identity,limits,plugins,yaml}`):
  - **Models**, **Memory**, **Safety** (including custom `script_filters`),
    and **Credentials**;
  - **User identities** stages identity and registration settings for YAML review.
    Save and restart to apply them.
  - **Limits & Presets** (virtual-cell quotas, instance & per-tenant storage
    usage vs cap meters, named presets, runtime limit groups, per-user caps);
  - **Plugins** (built-in plugin overrides and shared TypeScript packages);
  - **Raw YAML** (boot-equivalent validate, mtime-guarded save, config-directory
    fragment picker, and masked JSON/YAML parsed view).
- **Administration** gives application users, groups and shared memory separate pages.
  **Users** (`/users`) manages profiles, limits, linked accounts and migration.
  Invite codes are available when the public API requires them. **Groups**
  (`/groups`) manages membership and ownership. **Shared memory**
  (`/shared-memory`) manages pools and agent permissions.
- **Event Center** — inbound/outbound channel outcomes (`received` included)
  with channel/agent/chat/outcome filters, auto-refresh, and aggregated
  `op.start`/`op.end` trace drill-down.
- **Usage** — daily token, sandbox CPU time, memory-time (MB·min), sandbox
  ingress/egress traffic, storage usage vs cap meter, and optional micro-USD
  ledger grouped by `tenant`, `agent`, `model`, or `slice`, with CSV export.
- **Workers** — remote `sandclave worker` nodes, capability labels, active jobs,
  and worker bearer tokens.
- **Logs** — the live log tail with a level floor, text filter, pause and copy.
- **Documentation** — the full guide set, bundled and searchable offline.
- **Settings** — appearance (light / dark / system, Sandclave and Trans Pride
  palettes), language, connection, desktop updates, keyboard shortcuts, and
  about.

### Loop editor

Multi-file TypeScript loop editing lives in **Projects** (and shared packages /
built-in overrides in **Configuration → Plugins**). Diagnostics, completion, and
hover come from the TypeScript analyzer (`src/script`): the chunk contract
(`// af-prelude-version: 2`, `sandclave:loops/v1` module resolution, a top-level `loop()`), unknown prelude names with
"did you mean", capability checks against the agent's effective capabilities,
and Sandclave-specific hazards; `src/script` also powers `composition.ts`,
`standardLoops.generated.ts`, Loop Flow CFG (`loopFlow.ts`), and static
Topology extraction (`topology.ts`). The runtime's **Validate** is still the
authoritative compile.

### Unsaved edits

A dirty Projects tab, Builder, Plugins, or Config editor marks its title with
`•`. The browser warns before the tab closes or reloads, and any way out
inside the app (the rail, the palette, a shortcut, a link, the browser's Back
button) waits for a "Discard changes?" answer.

In Projects, closing the last tab for an edited bundle asks before discarding
its changes. Refresh updates lists. **Reload active draft** fetches the active
agent or package file again. **Save all** lists the targets for multi-item
batches. An agent can be live even when persistence fails. Resolve the warning
and save again before leaving. Updated host runtimes provide a bundle revision
for conflict detection. Earlier runtimes retain their timestamp checks.

In Playground, **Pin** compares the latest turn. A generated Replay scenario
is a draft. Review missing inputs, inferred matches and tool mocks before
running it. The scenario's explicit agent takes precedence over the chat
selection. On narrow layouts use **Threads**, **Inspect** and **Chat** to
switch panes.

## Keyboard

| Shortcut | Action |
|---|---|
| `Ctrl/⌘+K` (or `Ctrl/⌘+Shift+P`) | Go to: screens, agents and actions |
| `Alt+1` … `Alt+9` | Overview, Projects, Playground, Channels, Configuration, Users (when enabled), Event Center, Usage, Logs |
| `Alt+N` | New agent |
| `Alt+R` | Refresh the current screen |
| `Ctrl/⌘+S` | Save dirty tabs in Projects; apply in Builder; save in Plugins; validate and save in Config |
| `Ctrl/⌘+Enter` | Send from the Playground composer, apply and run in Builder, or confirm saving the active dirty agent before running in Projects |
| `Ctrl/⌘+F` | Find in Docs or the focused editor |
| `Ctrl/⌘+=`, `Ctrl/⌘+-`, `Ctrl/⌘+0` | Increase, decrease or reset UI scale |
| `Ctrl+Space` | Completion in the loop editor |
| `F1` | Documentation; in Builder, Projects, and Plugins, the Script reference dock |
| `?` | Keyboard shortcuts reference |
| `Esc` | Back |

`Ctrl+N`, `Ctrl+1…9` and `F5` are the browser's, so navigation uses `Alt`; the
desktop app, being this page, uses the same keys.

## Theme

Two palettes (`src/index.css`, `src/state/appearance.ts`): **Sandclave** (default:
warm terracotta & sand accents over charcoal or parchment) and **Trans Pride**
(`trans`: sky-blue, pastel pink & white over deep-navy or ice). Both support
`light`, `dark`, and `system` modes (defaulting to `system`). Brand accent
hairlines appear on the sign-in screen and Settings palette previews, while
working screens use semantic surface and accent tokens.

## Language

Studio defaults to **Automatic** under *Settings → Language*, reading the OS
display language supplied by the desktop shell (`<meta
name="studio-system-locale">`) or following `navigator.languages` (mapping any
`zh*` tag to `zh-Hans`, falling back to English, and updating on
`languagechange`). Selecting **English** or **简体中文** applies without a
reload and saves an override in `localStorage`; selecting **Automatic** clears
it. The messages are the shared catalogues in `../i18n`,
read through `t()` from `src/i18n`; `../i18n/README.md` describes the syntax and
the glossary. Text the runtime returns is shown as it is. The guides follow the
same switch: `../docs/zh-Hans/` holds their translations, and an untranslated
guide is shown in English.

## Layout

```
server/proxy.mjs        the local proxy (shared by Vite and the static server)
server/serve.mjs        serves dist/ + the proxy: `npm start`
src/api                 typed admin API client, SSE reader, wire types
src/state               connections (saved profiles), session, appearance, UI, updater
src/components/ui       the component kit, CodeMirror editor, Markdown
src/components/shell    command bar, rail, status bar, command palette, shortcuts
src/components/topology pan/zoom SVG canvas for Project/Loop Topology and Loop Flow
src/lib                 topology & flow layout, trace aggregation, desktop bridge, formatting
src/script              the TypeScript/JS analyzer, Loop Flow CFG, Topology, CodeMirror ext
src/docs                the library over ../docs, the bundled guides
src/i18n                t(), the current language, and the catalogues from ../i18n
src/screens             one file per screen (+ a folder for its parts)
src/nav.ts              destinations: rail, breadcrumb, shortcuts and palette
```

Adding a screen is one entry in `src/nav.ts`, a route in `src/App.tsx` and a
component built on `Page` from the kit.

## Development

```bash
npm run typecheck    # tsc -b
npm test             # vitest: API client, proxy, script analyzer, topology, screen logic
npm run check        # typecheck (including E2E), compile reference examples, run Vitest
npm run build        # production Vite bundle
npm run test:e2e     # Playwright end-to-end suite (set PLAYWRIGHT_CHROME_PATH for system Chrome)
```

The documentation is not copied into this app: `src/docs/library.ts` bundles
the repository's [`docs/`](../docs) directory as it is. A new page there needs
an entry in the manifest in that file, and a
test fails if one is missing.

Two things worth knowing when changing the client (`src/api/client.ts`):

- Channels, memory, safety, and plugins stamp their files in **nanoseconds**,
  which a JavaScript number cannot hold exactly, and the runtime compares the
  stamp for equality. The client keeps those `mtime`s as digit strings end to
  end (`Mtime`); there is a regression test.
- Streams (the playground turn, the log tail) are read from `fetch`, not
  `EventSource`, because the bearer token travels in a header.
