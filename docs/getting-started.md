# Setup and connections

If a runtime is already running, [connect Studio](#connecting--using-studio). For a new local install, build the binary below and [start the example agent](quick-start.md#start-the-runtime). You can read the guides offline while you set up.

## Windows portable

Extract the AMD64 or ARM64 ZIP to a private writable folder and run `sandclave-studio-portable.exe` with WebView2 installed. Keep the bundled `bundle/` directory beside the executable.

Quit Studio and stop local workspaces before moving the folder. Keep `Data` private. It contains workspaces, settings and the WebView2 profile. Runtime connection tokens stay in memory for the current window. Reconnect after restarting Studio. To upgrade, back up `Data` and replace the EXE and `bundle/` with those from the new ZIP. The portable build never runs the setup updater.

## Local workspaces

In Studio Desktop choose **Start locally** to create `personal`. The bundled server starts when you open a workspace. Send `/help` to `assistant` in Playground. The starter has no inbound channel or model key. It uses a private admin connection, so the webhook and token steps below apply only to standalone servers.

Open **Settings → Local workspaces** to create or switch workspaces, show their folders, stop a server or open its logs. Each folder holds `sandclave.yaml`, loops, scenarios and a separate SQLite database. For startup failures, fix the configuration in that folder and choose **Open** again. Use **Settings → Connection** to restart a running server. Studio restores the last active workspace on launch.

Switching connections leaves local servers running. Closing Studio stops them by default. Enable **Keep local workspaces running** to hide the window instead. Launch Studio again to bring it back. Choose **Quit Studio and stop all workspaces** for a full shutdown.

### Run a shell command locally

The starter `assistant` already has the `studio` shell profile and `shell.exec`. After selecting a tool-capable model, ask it to run `uname -s` in Playground. For a custom loop, try the following inside the message handler.

```ts
const check = shell.run("uname -s && wget -qO- https://example.com | head -c 120", { timeout: 15 });
session.send(check.stdout || check.stderr);
```

Expect `Linux` and the start of the page. The command uses the `workspace` project. Each job gets a fresh Alpine sandbox. Keep user input out of shell commands. See [Shell jobs and files](shell-jobs.md) for file changes and timeouts.

Studio includes the Alpine filesystem.

- **Windows and macOS** — Studio includes [Microsandbox v0.8.5](https://github.com/superradcompany/microsandbox/releases/tag/v0.8.5) and its matching firmware. Studio verifies and unpacks both locally on first workspace use. Updating Studio updates the runner. No GitHub connection is needed to start a local shell. On macOS, drag Studio from the `.dmg` into Applications. The ad-hoc signed build is not notarized, so Gatekeeper can block the first launch of a downloaded copy.
- **Linux** — Install the `.deb` with `sudo apt install ./sandclave-studio_<version>_<arch>.deb`, substituting the downloaded filename. If APT has no candidate for `runsc`, follow the [gVisor APT instructions](https://gvisor.dev/docs/user_guide/install/) first. For the portable tarball, install `runsc` separately. Studio uses `/usr/bin/runsc`. Once it is installed, run Studio as your normal user. Studio creates the virtual network interface inside gVisor and routes traffic through the runtime’s network filter. This needs no sudo or host `/dev/net/tun` access.

| Desktop | Runner | Host requirements |
| --- | --- | --- |
| Linux x86-64 or ARM64 | gVisor | Permission for `runsc` to create user namespaces and a delegated cgroup v2 or systemd scope for limits |
| Windows x86-64 or ARM64 | Microsandbox | Hardware virtualization and Windows Hypervisor Platform enabled |
| macOS on Apple silicon | Microsandbox | Access to Hypervisor.framework |

**Settings → Local workspaces** shows the active workspace’s status. The startup check runs a fixed command with filtered public networking and makes no web request. The default policy allows public TCP and DNS and blocks private destinations. If setup fails, Studio tests the same sandbox offline. If both attempts fail, the workspace remains usable without a shell. Studio never runs the command directly on the host. Check Logs, then restart the runtime to retry. Custom shell profiles and remote workers keep their own settings.

**Shell packages** turn on automatically when the runtime detects a working Nix or Nova-Nix installation at startup. Windows setup and the portable ZIP include Nova-Nix. ARM64 devices need Windows 11 x64 emulation. On Apple Silicon with macOS 26 or newer, Studio includes native Nova-Nix and keeps its store inside the workspace. To use your own Nix instead, set `runtime.sandbox.nix.backend: nix`. On Linux and earlier macOS versions, install [Nix](https://nixos.org/download/) on the host and restart the workspace. Commands that request no packages can run without Nix.

Try `shell.run("hello", { packages: ["hello"] })` in a loop with `shell.exec`. The host downloads and caches the Linux packages on first use. Set `runtime.sandbox.nix.enabled` to `false` to disable package resolution.

To deploy a saved agent, choose **Deploy to Sandclave Cloud** in the same panel. Enter your trusted HTTPS runtime origin and a cell access token. Select a saved agent and model, inspect the source and remove any embedded secrets before validating. Validation sends the definition, loop files and instructions to the cell. Confirm activation separately. This requires a cell runtime supporting create-only import. Existing agents cannot be replaced. Configure dependencies and provider keys at the destination. History, memory, scenarios, project data and stored credentials stay local.

## Install Guide

### Prerequisites

For a source build, install Git and [Go](https://go.dev/dl/). Check the `go` line in the runtime's `go.mod` for the required toolchain (currently 1.27.3). Run these commands in a development directory.

### Windows / Linux / macOS

```bash
git clone https://github.com/sandclave/sandclave.git
cd sandclave
go build -o sandclave ./cmd/sandclave
```

On Windows use `go build -o sandclave.exe ./cmd/sandclave` and run `.\sandclave.exe` in PowerShell wherever the guides use `./sandclave`.

### Check the local project

From the binary's folder, [initialize and run the starter](quick-start.md#start-the-runtime). It writes a single `sandclave.yaml` and a loop. For a split [configuration directory](configuration.md#config-directories--config-dir), use `./sandclave init -layout dir first-agent` **instead of** the first command.

Check an existing deployment before starting it. Validation compiles the loops. Doctor checks local dependencies and reports warnings, including a missing persistent admin token.

```bash
./sandclave validate -config first-agent
./sandclave doctor -config first-agent
```

### Verify the install

Expect HTTP 200 from the readiness probe. To use the optional webhook, set a random `WEBHOOK_TOKEN` before starting the server and use the same secret in the second terminal. Send `/help` to see the assistant’s capabilities. Everyone with this token shares one principal and access to the assistant’s tools.

```bash
curl -i http://127.0.0.1:8080/readyz
curl http://127.0.0.1:8080/webhook/local/ \
  -H "Authorization: Bearer $WEBHOOK_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"from":"alice","text":"/help"}'
```

## Connecting & using Studio

Use **Back to connect** in offline docs. In the desktop app or the web app with its local proxy, choose the transport that matches your runtime.

| Transport | Example address | When to use it |
| --- | --- | --- |
| HTTP | `http://127.0.0.1:8080` | Local starter on the same computer |
| Unix socket | `unix:///run/sandclave/admin.sock` | Local socket configured in `runtime.admin.socket` |
| Named pipe | `npipe://sandclave-admin` | Windows with a configured pipe |

Every transport requires a token. Use a named operator with the permissions you need on shared deployments. Keep the starter on loopback. For remote access use a protected HTTPS endpoint and a configured credential. [Admin API settings](configuration.md#admin-api) control access.

In a browser, **Route through Studio’s local proxy** avoids cross-origin setup. A direct connection requires the exact Studio origin in `runtime.admin.cors_origins`. Remembered tokens use browser local storage on the web. Desktop uses the OS keychain when available and can fall back to local storage. Leave remembering off on a shared computer.

### Troubleshooting

| Symptom | What to check |
| --- | --- |
| Port already in use | Choose an unused loopback port in `gateway.listen`, restart and update the URL in Studio and curl. |
| No response | Check the terminal for startup errors. A 503 from `/readyz` can mean the runtime is starting or draining. |
| Token rejected | A generated token changes on restart. Use the latest token from the local terminal. |
| Connected but Studio operations fail | Check your operator permissions and [Studio settings](configuration.md#studio--agent-builder-playground-and-trace). |
| Webhook redirects | Use `/webhook/local/` for the starter, including the final slash. |

### Updating

Back up your configuration and persistent data. Rebuild the binary from your chosen runtime revision and run validation and doctor before restarting. Check that your Studio version supports the runtime's standard tools and loop catalogues.

## Start from a scenario

For a model-backed example, [connect a real model](build-an-assistant.md). For a channel integration, the [Studio examples](https://github.com/sandclave/studio/tree/main/examples) include QQ and Telegram group bots with SQLite keyword or vector recall. Each example comes with a README, loop, config and environment template. Review credentials, permissions and memory scope before connecting a real group.
