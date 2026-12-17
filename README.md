<p align="center">
  <img src="./assets/sandclave-banner.svg" alt="Sandclave" height="64" />
</p>

# Sandclave Studio

Web and desktop UI, offline documentation, and runnable examples for the [Sandclave](https://github.com/sandclave/sandclave) runtime. Manage multi-file TypeScript loops and live Project/Loop topologies in the Projects Workbench, interact with agents alongside a live auto-following Loop Flow CFG, Trace, Replay & Eval, and Compare in Playground, configure models, channels, memory, safety, limits, and access, and inspect Event Center outcomes and storage usage.

## Check a matching Runtime checkout

Run `make docs-sync SANDCLAVE_DIR=../sandclave` when updating the bundled contracts. Install Chromium with `cd web && npx playwright install chromium` or set `PLAYWRIGHT_CHROME_PATH`. From the Studio root run `make test-runtime SANDCLAVE_DIR=../sandclave` to build that runtime, compare the loop descriptor and execute the offline starters and recipe scenarios. It also opens the built app against a temporary Runtime for each config layout and checks draft testing, persistence, restart and live chat. Standard loop authoring uses the paired descriptor digest. Rebuild Studio after syncing a changed runtime.

## Standard tools

In Projects, open a loop and select **Standard tools**. Search by operation, select several tools or add a preset. Inspect schema details and configure individual definitions with JSON options such as `{"fixed":{"workspace":"app"},"defaults":{"limit":50}}` for `files.read`. Studio updates only the draft. Review capabilities and the skill allowlist before applying it.

**Detach inline** expands a registration into editable TypeScript. **Detach into file** creates a separate file under `tools/` in the loop bundle. Compare or reset a marked definition from its own file. Handwritten factories and computed options stay under manual control. **Test** exercises the built-in definition with sample arguments and a mocked scenario. Use Test draft for edited handlers. Estimated token counts use a character heuristic.

Studio checks the connected Runtime’s catalog digest before editing or testing standard tools. Use a matching Runtime checkout for `make docs-sync SANDCLAVE_DIR=../sandclave`. The bundled catalog, handler source and declarations are generated from that checkout.

## Loop composition (`sandclave:loops/v1`)

Start with a [Text assistant](docs/build-an-assistant.md) or File reader assistant. In **Compose**, choose **Add a command** to give `/help` a fixed reply. Review the change, update the draft and run **Test draft**. The **Loop** tab shows the editable TypeScript alongside **Compose**.

Use **Files** for the explorer and shared packages. **Results** holds diagnostics and test history. Hide **Compose** for more coding space or reopen it to continue with guided changes. **Compose** follows individual `loops.chat` and `loops.turn` calls across files. Choose a call to change its tools or limits. Review the source diff and any proposed permissions separately. **Undo compose edit** restores the last change while the draft still matches it.

Use [`loops.onText`](docs/loops.md#14-composing-loops-with-sandclaveloopsv1) to handle messages yourself, [`tool.set`](docs/standard-tools.md) to reuse built-in and custom tools, and `loops.turn` inside your own inbox for complete control over delivery. Studio checks the connected Runtime's library digests before enabling edits.

## Repository Layout

| Path | Contents |
| --- | --- |
| [`web/`](web/README.md) | React 19, TypeScript, Vite, Tailwind CSS 4, CodeMirror 6 frontend and loopback HTTP proxy |
| [`desktop/`](desktop/README.md) | Wails v2 desktop shell embedding `web/`, OS keychain integration, and auto-updater |
| [`docs/`](docs/quick-start.md) | Quick start, Studio guides, agent development, API reference and deployment ([简体中文](docs/zh-Hans/quick-start.md)) |
| [`examples/`](examples/README.md) | Runnable QQ and Telegram bot deployments (FTS5 and vector memory) |
| [`i18n/`](i18n/README.md) | Shared translation catalogues (`en`, `zh-Hans`) |

## Development & Builds

### Web App

Requires **Node.js 22+**:

```bash
cd web
npm ci
npm run dev     # Vite dev server on http://127.0.0.1:5173
```

Production build with the included loopback proxy:

```bash
cd web
npm run build
npm start       # Serves http://127.0.0.1:4173 (override via PORT)
```

### Desktop App

Requires **Go 1.27+** and **Node.js 22+** (Linux also requires `libgtk-3-dev` and `libwebkit2gtk-4.1-dev`; macOS requires Xcode Command Line Tools; Windows requires no extra C toolchain):

```bash
make desktop    # installs web dependencies, builds web/, compiles desktop/sandclave-studio
```

For Windows cross-compilation (`make -C desktop windows`) and platform installers, see [`desktop/README.md`](desktop/README.md).

### Tests & Contract Sync

```bash
make test       # runs web typecheck + Vitest and desktop Go tests
make docs-sync  # syncs openapi/users.yaml and af/standard_tools/standard_loops .d.ts + generated TS from ../sandclave
```

## Connecting to a Runtime

Studio talks to a Sandclave runtime's `/admin/api/` endpoints using a runtime address and an admin token (`ADMIN_TOKEN`, an operator token, or the per-boot token printed at startup):

- Supported transports: TCP (`http://127.0.0.1:8080`), Unix socket (`unix:///run/sandclave/admin.sock`), and Windows named pipe (`npipe://sandclave-admin`).
- Proxy behavior: both `npm run dev` / `npm start` and the desktop app proxy `/admin/` over loopback so no runtime CORS configuration is required. Serving `web/dist` as static files without the proxy requires `runtime.admin.cors_origins` on the runtime.
- Credential persistence: remembered tokens are saved in the OS keychain on desktop (Credential Manager, macOS Keychain, Linux Secret Service) or `localStorage` in the browser; session-only logins stay in memory or `sessionStorage`.

## License & Contributing

Sandclave Studio is licensed under **FSL-1.1-ALv2** (Functional Source License, Version 1.1, Apache-2.0 Future License), converting to Apache-2.0 two years after each release. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Contributors must agree to the CLA in [`.github/CLA.md`](.github/CLA.md).
