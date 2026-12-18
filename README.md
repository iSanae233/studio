<p align="center">
  <img src="assets/sandclave-banner.svg" alt="Sandclave" height="80">
</p>

# Sandclave Studio

Build, test and debug TypeScript agents in a browser or desktop app. **Compose** and the code editor work on the same draft. Run a scenario against your edits, inspect the replies and decide when to update the live agent.

[Quick start](#quick-start) · [Desktop releases](https://github.com/sandclave/studio/releases) · [Guides](docs/quick-start.md) · [简体中文](docs/zh-Hans/quick-start.md) · [Runtime](https://github.com/sandclave/sandclave) · [Development](#development)

![Studio Projects showing a local /help command, its TypeScript handler and a passing mock test with matching replies](assets/studio-projects.png)

## Quick start

**Windows portable** · Extract the matching `-portable.zip` into a private writable folder and run `sandclave-studio-portable.exe`. WebView2 is required. [Moving data and updating](docs/getting-started.md#windows-portable).

**Desktop** · Open a [desktop build](https://github.com/sandclave/studio/releases) with **Local workspaces**. Keep the name `personal` and choose **Start locally**. In **Playground**, select `assistant` and send `/help`. This works without a model key. Choose a tool-capable model in the agent’s **Config** tab for live tasks. [Try editing the loop](#3-test-a-change-before-applying-it).

Studio starts its bundled [Sandclave Runtime](https://github.com/sandclave/sandclave) on demand. Each workspace keeps its own files and SQLite database. **Settings → Local workspaces** lets you open another workspace, find its folder, view logs, stop it or keep it running with the window closed. For an existing runtime or the browser app, follow the steps below.

New workspaces already grant the assistant [local shell access](docs/getting-started.md#local-workspaces) through the `studio` profile. Studio includes Alpine. Windows and macOS builds include Microsandbox and its matching firmware for offline shell startup. On Linux, install the `.deb` with APT so it can resolve the `runsc` dependency. Check **Settings → Local workspaces** for shell and network status. Studio enables local shell packages when it detects a working evaluator at startup. Windows and Apple Silicon Macs running macOS 26 or newer use bundled Nova-Nix. On Linux and earlier macOS versions, install [Nix](https://nixos.org/download/) to use packages.

### 1. Start a local Runtime

Already running Sandclave? [Open Studio](#2-open-studio). Otherwise, [download or build Sandclave](https://github.com/sandclave/sandclave#quick-start) and run these commands from the binary directory. Skip `init` if you already created `first-agent`.

```sh
./sandclave init first-agent
./sandclave loop test first-agent/scenarios/assistant.yaml
./sandclave run -config first-agent
```

The test reads a mock file and recalls the project name, `Juniper`. Leave the server running. The starter prints a temporary admin token unless you configured credentials.

### 2. Open Studio

Download the [desktop app](https://github.com/sandclave/studio/releases) for your platform, or run Studio in a browser.

For the browser version, open a second terminal with Git, Node.js 22.12+ and npm available.

```sh
git clone https://github.com/sandclave/studio.git
cd studio/web
npm ci
npm run dev
```

Open the URL printed by Vite, normally `http://127.0.0.1:5173`.

In either app, set **Instance URL** to the Runtime address (`http://127.0.0.1:8080` for the starter), enter the Runtime's admin token and choose **Connect**. If you set `ADMIN_TOKEN` or have a named operator token, use that credential.

### 3. Test a change before applying it

Open **Playground**, select `assistant` and send `/help`. The starter can edit files, run sandboxed commands, fetch public URLs and remember past conversations and preferences. The [quick start](docs/quick-start.md) explains what goes into each memory layer.

1. In **Projects → Agents**, edit the loop for `assistant`. Choose **Test draft** and check the three replies.
2. Change the text returned by `/help` to `Ask me about your project.` and rerun the test. The first expectation should fail.
3. In **Edit mock**, change only the first expected reply to match. Run **Test draft** again. Playground still serves the original help text.
4. Choose **Apply & save** and **Save scenario**. Send `/help` again to verify the new reply.

For a standalone project, run `./sandclave loop test first-agent/scenarios/assistant.yaml` again to check the saved loop and scenario together.

## Choose and test a behavior

On the bundled runtime, **Overview → Start a draft** opens a **Personal assistant** with the same loop and mock scenario as `sandclave init`. Existing agents keep their own code. Choose **Test draft** to try the assistant without a model key.

For other starting points, open **Projects → New agent** and search by task or capability. A matching Runtime offers **13 behaviors**. On a standard draft you can also use **Compose → Behavior** beside the TypeScript editor.

| You want to… | Choose |
| --- | --- |
| Reply to messages, remember a conversation or plan a task | Text assistant, Assistant with history, Task agent |
| Answer from sources, improve a draft or chain prompts | Researcher, Reviewer, Workflow |
| Send work to another agent or combine responses | Router, Worker, Supervisor |
| Run on a timer or track search results | Scheduled agent, Monitor |
| Handle incoming text or several event types yourself | Text handler, Event handler |

Try **Reviewer**. Set **Revision passes** to `2`, choose **Review changes → Update draft**, then **Test draft**. Open **Results** to see three simulated model calls, one for the draft and two for revisions. The [behavior guide](docs/built-in-loops.md) explains live permissions, schedules and the difference between a preset and an editable recipe.

## Add a command to a text assistant

To build the example in the screenshot, choose **Projects → New agent → Text assistant**. The Text assistant sends ordinary messages to a model. Give it one command it can handle locally.

1. In **Compose**, choose **Add a command**. Keep `/help` and enter `Send a sentence to rewrite.` as the reply.
2. Choose **Review changes → Update draft**. In **Loop**, find the new `loops.onText` handler. It returns the fixed reply for `/help` and calls `loops.turn` for other text.
3. Choose **Test draft** with `/help` selected. Switch to **Starter scenario** and test again to check the model path with simulated replies.

For live model calls, [configure a model](docs/build-an-assistant.md) and select it in **Config**. A passing mock verifies the scripted behavior. A live turn checks provider access and may incur charges.

## What changes when you run or save?

| Action | Effect |
| --- | --- |
| **Test draft** | Tests the loop with simulated services. Check the source labels for model and instructions. Other unsaved settings stay out of the test. |
| **Apply** | Updates the live definition on this instance. A restart loads the saved version. |
| **Apply & save** | Updates the live definition and writes the agent to the deployment. Check the save result before restarting. |
| **Save scenario** | Writes the test separately for a saved agent on a supported host. Review captured data first. |
| **Send** in Playground | Sends a real message to the live agent with its configured services and permissions. |

A **Stale** result belongs to an earlier draft or scenario. **Unasserted** means the scenario ran without checking an expectation.

When Studio proposes a new source location, review both paths before saving. If someone else changed the scenario, use **Download YAML** to keep your edits before reloading. The download also works on connections without project scenario storage.

## Explore the workbench

| Task | Where to go |
| --- | --- |
| Add a command or give a model a file reader | [Use Compose](docs/built-in-loops.md) or [write the loop in TypeScript](docs/loops.md) |
| Change how one message is handled | [Choose a standard loop](docs/standard-loops.md) · [Combine helpers in a handler](docs/composable-helpers.md) |
| Control delivery, streaming or restart behavior | [Loop recipes](docs/loop-recipes.md) · [Session lifecycle](docs/session-lifecycle.md) |
| Add a tool and review the capabilities it needs | **Loop → Standard tools** · [Tools and presets](docs/standard-tools.md) |
| Follow a live message through model and tool calls | **Playground → Trace** · [Read a trace](docs/testing.md#read-a-trace) |
| Turn a conversation into a repeatable check | **Replay & Eval** and **Compare** · [Scenarios and assertions](docs/testing.md) |
| Configure registration and linked profiles | **Configuration → User identities** · [User API](docs/configuration.md#user-api) |
| Manage users, group membership and shared stores | **Administration** · [Memory guide](docs/memory.md) |
| Inspect model connections, channels, storage and limits | **Configuration** · [Configuration guide](docs/configuration.md) · [Deployment examples](examples/) |

**Standard tools** can insert a registration into your draft or detach one into editable TypeScript. Review changes to grants separately. Use **Test draft** to exercise a customized handler. The catalog's **Test** action checks the built-in definition.

Traces can contain operation metadata without message content. Scrubbing a trace shows recorded events. Running a scenario executes the loop with mocks. Review messages and tool data before exporting a regression test.

## Connections and tokens

To copy a saved local agent, open **Settings → Local workspaces → Deploy to Sandclave Cloud**. Use a trusted HTTPS runtime address and a cell token. Pick the destination model, inspect the source for secrets, validate it in the cell, then confirm activation. This creates a new agent on a compatible runtime. It leaves the local copy, scenarios, session history, memory, model keys and credential stores in place.

Studio uses the Runtime's `/admin/api/` endpoints. The desktop app and the included web servers provide a local proxy for TCP, Unix sockets (`unix:///run/sandclave/admin.sock`) and Windows named pipes (`npipe://sandclave-admin`). For a direct browser connection from static hosting, add the exact Studio origin to `runtime.admin.cors_origins`.

Keep the local starter on loopback. An admin token can change running code. Leave **Remember** off on shared devices. Session tokens use `sessionStorage`. Remembered tokens use the desktop OS keychain when available, or plaintext `localStorage` in the browser and as a desktop fallback. See [Setup and connections](docs/getting-started.md) for troubleshooting.

## Development

Run these commands from the Studio repository root. The [React web app](web/README.md) supplies the UI for both clients. The [Wails desktop shell](desktop/README.md) embeds the web build and adds native dialogs, keychain support and updates.

| Task | Command |
| --- | --- |
| Install locked web dependencies | `make install` |
| Build and serve the web app on loopback port 4173 | `make web && npm --prefix web start` |
| Build the desktop app | `make desktop SANDCLAVE_DIR=../sandclave` |
| Check web types, examples and unit tests | `npm --prefix web run check` |
| Run web checks and desktop Go tests | `make test` |
| Run browser tests against the mock admin API | `npm --prefix web run test:e2e` |

Paired desktop builds require a compatible Runtime checkout, Go 1.27.3+ and the [platform dependencies](desktop/README.md#build). Browser tests require Chromium. With web dependencies installed, run `(cd web && npx playwright install chromium)` or set `PLAYWRIGHT_CHROME_PATH` to a compatible executable.

### Test with a Runtime checkout

Place compatible checkouts in sibling directories named `studio` and `sandclave`, or set `SANDCLAVE_DIR` to the Runtime source directory. Use the Go version specified in the Runtime's `go.mod` or later.

```sh
make test-runtime SANDCLAVE_DIR=../sandclave
```

This builds both projects, checks the scenario operations and loop descriptor, runs the mock scenarios from both editions of the loop guides, starters and recipes, then [drives a browser against a temporary Runtime](web/scripts/check-workflow.mjs). It covers both configuration layouts, source migration, separate saves, restart and live chat.

Studio checks library digests before enabling guided edits. If a loop or tool action is unavailable, check the connected Runtime version. When changing the shared contracts, run `make docs-sync SANDCLAVE_DIR=../sandclave`, review the generated changes and repeat the paired test. The [sync script](web/scripts/docs-sync.mjs) imports the Runtime's declarations, catalogs, scenario operations and user API schema.

## License and contributions

Studio is source-available under [FSL-1.1-ALv2](LICENSE). Each version becomes available under Apache-2.0 two years after its release. The [Runtime and self-hosted worker](https://github.com/sandclave/sandclave) are Apache-2.0 projects. See [third-party notices](THIRD_PARTY_NOTICES.md). Contributors must agree to the [CLA](.github/CLA.md).
