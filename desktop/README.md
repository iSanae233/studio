# Sandclave Studio desktop

The desktop app is the Studio web app (`../web`) shown in the system's
webview by [Wails v2](https://wails.io). Every screen is the web app's; this
directory manages the native window, the private proxy and optional local runtimes.

## What the Go side does

- **Local workspaces (`workspaces.go`).** Studio unpacks the bundled executable and its Apache license and notice on first use. A workspace lives in `<config dir>/sandclave-studio/desktop/workspaces/<name>`. Its child runs there with a loopback gateway, a private Unix socket or Windows pipe, and a per-process admin credential sent over stdin. The proxy resolves `studio://<name>` exclusively to its own processes. Closing stdin requests shutdown. Exit 75 requests a supervised restart. Closing the window stops children unless background mode is on.
- **Embeds the web app.** `make web` builds `../web` and copies it into
  `frontend/dist`, which is compiled into the binary.
- **The local proxy (`proxy.go`).** The web app's proxy
  (`../web/server/proxy.mjs`) in Go, served from Wails' asset handler. The app
  reaches a runtime over HTTP, a Unix socket or a Windows named pipe with no
  CORS setup; the web app finds the proxy through `/__af/__ping`, as it does
  under the Vite dev server. On Windows, Wails buffers responses until they
  finish. For Logs, live traces and Playground, [streams.go](streams.go) keeps
  one authenticated stream open and returns bounded chunks to the webview.
  Leaving the screen closes the stream. Abandoned handles expire after a minute.
- **System locale (`locale.go`).** Reads the OS display language at launch
  (`locale_{darwin,linux,windows,other}.go`) and injects `<meta
  name="studio-system-locale">` into `index.html` via Wails asset middleware so
  Studio's **Automatic** language mode picks the OS language before first paint.
- **The desktop bridge (`desktop.go`).** Answers under `/__af/__desktop/`. The
  web side is `../web/src/lib/desktop.ts`, used only when `/__af/__ping`
  reports `"shell": "wails"`:
  - `save`: exports (user data, encrypted migration bundles via `content_base64`,
    usage CSV, docs files) open the native save dialog;
  - `open-folder`: the Channels screen's "Open config folder" button, when the
    runtime's config is on this machine;
  - `fyne-config`: on the first run, the old Fyne app's saved connections, and
    its language, theme and palette where the app has none of its own yet;
  - `background`: the window colour follows the page's theme, so a resize
    never shows mismatched edges;
  - `close`: the app's own close button (see the next point);
  - `update/status`, `update/check`, `update/apply`, `open-url`: self-updater
    against GitHub Releases. Windows verifies the versioned setup EXE against
    `SHA256SUMS.txt`, closes Studio, runs the per-user installer and reopens
    the app. macOS and writable Linux installs use the update archives.
    System-wide `.deb` installs link to the release page.
  - `secrets/status`, `secrets/get`, `secrets/set`, `secrets/delete`: OS
    keychain storage (`windows-credman` via Win32 `advapi32.dll`,
    `macos-keychain` via `/usr/bin/security`, `linux-secret-service` via
    `secret-tool`) so remembered tokens are stored outside plaintext
    `localStorage`.
- **No native title bar on Windows and Linux.** The window is frameless there
  and the app's top bar is the title bar: its empty space drags the window, a
  double-click maximises, and minimise / maximise / close sit at its right end
  (`../web/src/components/shell/WindowControls.tsx`). The login and
  reconnecting screens get a thin strip with the same buttons. macOS keeps the
  title bar the desktop draws. `SANDCLAVE_STUDIO_FRAMELESS=1` or `0` overrides
  either way.
- **Linux WebKitGTK rendering guard (`webkit_linux.go`).** Defaults to software
  rendering (`WebviewGpuPolicyNever` + Skia/DMABUF CPU env vars) on Linux to
  avoid Mesa EGL/Gallium teardown crashes; override via `SANDCLAVE_STUDIO_GPU`.
- **The window (`window.go`)** remembers its size, position and maximised
  state in `<config dir>/sandclave-studio/desktop/window.json`. A second launch
  brings the running window forward.
- **Storage.** Connections (addresses and profile metadata), any explicit
  language override and theme live in the webview's localStorage (`$XDG_DATA_HOME/sandclave-studio` on
  Linux, whatever the binary is called via `prgname_linux.go`, and the app data
  folder on Windows). Remembered admin tokens are stored in the OS keychain
  (`keychain.go` / `keychain_*.go`) and hydrated into memory at startup.
- **Icon.** `winres/` holds the icon (16 to 256 px), the Windows manifest
  (per-monitor DPI awareness, Common Controls v6, long paths) and the version
  info. `make winres` turns them into the committed
  `rsrc_windows_{amd64,arm64}.syso`, so a plain `go build` on Windows includes
  them. Linux and macOS get the icon through Wails' options.

`probe.go` (build tag `probe` only) is a test aid: a loopback control socket
that runs JavaScript in the window and resizes it, for scripted screen checks.

## Build

From this directory, set `SANDCLAVE_DIR` to the Runtime checkout if it is outside the default sibling path `../../sandclave`. Run `npm ci` in `../web` first.

Bundled builds need `curl` and, for Windows or macOS targets, `tar`. [bundle-sandbox.mjs](../web/scripts/bundle-sandbox.mjs) verifies the Alpine root filesystem and caches inputs under `~/.cache/sandclave-studio`. No registry pull is needed when launching the sandbox.

For Windows, the build verifies the pinned Nova-Nix x64 release archive and stages it in `desktop/bundle/nova-nix`. Cross-build hosts need `unzip`. Keep that directory beside the development executable under `bundle/`. Both the installer and portable ZIP ship this tree. Studio passes the absolute path to its child without changing the system PATH. Windows 11 on ARM uses x64 emulation for evaluation and selects ARM64 Linux packages.

On Apple Silicon, both the installer and the update archive include the native Nova-Nix distribution in the app’s `Contents/Resources/nova-nix` directory. The build checks the upstream SHA-256 and signs both executables before signing the app. macOS 26 or newer runs the bundled evaluator with a private workspace store. No system Nix volume or daemon is needed. To use an existing Nix installation, set `runtime.sandbox.nix.backend: nix`.

When `runtime.sandbox.nix.enabled` is omitted, the runtime checks the evaluator at startup. Setting it to `false` skips detection. On Linux and earlier macOS versions, use the host's [Nix installation](https://nixos.org/download/). The runtime checks PATH, user profiles and the default system profile. An explicit `runtime.sandbox.nix.nix_bin` takes precedence. To test package resolution with a working sandbox, run `SANDCLAVE_TEST_NIX=1 make test-bundled` on Linux or macOS.

Windows setup, the Windows portable ZIP, and the macOS app (including its update archive) carry the original Microsandbox archive and notices under `bundle/microsandbox` or `Contents/Resources/microsandbox`. [microsandbox.json](microsandbox.json) pins each target, archive, runner and firmware. The desktop verifies the archive and extracts only the verified pair into a private runtime directory. No installer hook or network request is needed. Old per-user downloads are ignored. The optional `SANDCLAVE_TEST_MSB_ARCHIVES` test points to a directory containing upstream `microsandbox-<target>.tar.gz` files for all three targets.

For distribution, run the following command at the repository root and offer the resulting tar alongside every installer and update archive. The [source guide](packaging/microsandbox-sources.md) describes the included Linux kernel, firmware, patches and build instructions. Update the pins, licenses, guide, release asset checks and notices together when changing versions.

```sh
node --input-type=module -e "import { bundleMicrosandboxSources } from './web/scripts/bundle-sandbox.mjs'; bundleMicrosandboxSources('release-out')"
```

When a local shell fails, check **Settings → Local workspaces** and **Logs**. A successful `msb run` in a terminal checks the host. Studio also imports its own Alpine image into a private `MSB_HOME`, mounts the workspace and tools, applies limits and network rules, and checks the guest's reply. On Windows and macOS the launcher explicitly selects the verified Microsandbox executable and firmware together. The runtime reports the result in `/admin/api/state` as `studio_shell` with an optional `studio_shell_issue` code. Look for `Studio shell unavailable` and `Studio offline sandbox check failed` in Logs for the stage and any exit or system error codes. Restart the workspace to rerun the check after a repair.

The Linux `.deb` depends on `runsc`. Use APT with a repository providing [gVisor](https://gvisor.dev/docs/user_guide/install/). The portable tarball also uses `/usr/bin/runsc`. Studio leaves APT sources and system packages under administrator control.

On a supported machine with public HTTPS, run `SANDCLAVE_TEST_SHELL=1 make test-bundled` to exercise a live request to example.com through the private proxy. The regular paired test also verifies that removing the private sandbox leaves echo usable.

    make build        # embed frontend and a matching standalone runtime
    make run          # build and run
    make windows      # cross-compile Windows amd64 and arm64 .exe files (no cgo)
    make winres       # regenerate the Windows resources after changing winres/
    make test         # proxy and desktop-bridge tests
    make test-bundled # private connection, echo, restart, stop, recovery

The build uses plain Go and the `bundled` tag. An unpaired Go development build remains a remote client. The bundle script checks the runtime declarations against the editor and builds for the selected OS and architecture. Updates replace the app and runtime together. Existing workspaces live outside the application.

Windows releases include setup EXEs and portable ZIPs for AMD64 and ARM64. The ZIP contains a separate build linked with `-X main.distribution=portable`. It keeps the WebView2 profile and workspaces in `Data` beside the executable, skips legacy profile import and disables installer updates. The standalone executables from `make windows` use the standard profile. Users on older versions that look for standalone EXEs need to run the matching installer once.

### Rehearse a release

1. Push the compatible Runtime commit first. Set `SANDCLAVE_RUNTIME_REF` to its full 40-character SHA. The commit must include the Runtime release check at `.github/test-gvisor.sh`.
2. Run the [release workflow](../.github/workflows/release.yml) manually with a version such as `v0.1.0-rc.1`. A manual run can override the pin with `runtime_ref`. The same SHA is tested and bundled on every platform.
3. Check the CI results, including the Runtime suite, gVisor limits, browser tests and paired workspace workflows. Download the ten packages, the Microsandbox source archive and `SHA256SUMS.txt` from the run. A manual run never publishes.
4. Confirm the repository pin matches the rehearsed SHA before pushing a tag. A tag like `v0.1.0-rc.1` publishes a prerelease and leaves the latest stable release in place. A tag like `v0.1.0` publishes a stable release. Debian uses `0.1.0~rc.1` so the stable package upgrades the preview.

### Build and runtime requirements

| OS | To build (requires Go 1.27.3+ & Node.js 22+) | To run |
|---|---|---|
| Linux | Go, Node.js, a C toolchain, `libgtk-3-dev` and `libwebkit2gtk-4.1-dev` (Debian/Ubuntu) | `libwebkit2gtk-4.1-0` |
| Windows | Go and Node.js only (or cross-compile with `make windows`) | the WebView2 runtime, part of Windows 11 and current Windows 10 |
| macOS | Go, Node.js, and Xcode's clang, on a Mac | nothing extra |

## Where it has been run

- **Linux** (`amd64` and `arm64`): every screen at 960×600 and 1700×1000 on ARM64,
  the proxy and the live log tail, restart persistence, first-run import of a
  Fyne config, the save dialog, the title-bar buttons in frameless mode; CI builds
  both `amd64` and `arm64` Linux binaries.
- **Windows 10/11**: `amd64` and `arm64` `CGO_ENABLED=0` binaries built cleanly;
  frameless WebView2 window verified via live `probe` build (initial `1280x860`
  and `1100x720` resize, `[data-window-drag]` strip, `Minimise` / `Maximise` /
  `Close` controls, clean exit via `/__af/__desktop/close`, and Win32
  Credential Manager `windows-credman` roundtrip).
- **macOS**: not yet built or run on real Mac hardware (CI validates compilation
  on `macos-latest`).

## Still open

1. **macOS** has to be built and run on a Mac.
2. **Packaging & signing.** Cross-platform packaging scripts live under
   `desktop/packaging/{windows,macos,linux}` and are wired into
   `.github/workflows/release.yml` (Windows portable ZIP and NSIS installer with WebView2
   bootstrapper check, macOS drag-and-drop `.dmg` and `.tar.gz` update archive, Linux `.deb` +
   user-local `.tar.gz`, the Microsandbox source archive, plus `SHA256SUMS.txt` used by the built-in updater).
   Windows Authenticode signing and Apple Developer signing / notarisation are
   not configured yet (macOS builds use ad-hoc `codesign`).
3. **Native dialogs follow the OS language,** not the app's: the save dialog
   is in the system language.
