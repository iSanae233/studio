# 安装与连接

已有运行中的实例时，直接[连接 Studio](#connecting--using-studio)。首次在本机安装时，先按下文构建可执行文件，再[启动示例智能体](quick-start.md#start-the-runtime)。准备期间可以离线阅读文档。

## Windows 便携版

将 AMD64 或 ARM64 的 ZIP 解压到仅自己可写的文件夹，确认已安装 WebView2，再运行 `sandclave-studio-portable.exe`。请保留可执行文件旁的 `bundle/` 目录。

移动文件夹前请停止本地工作区并退出 Studio。`Data` 包含工作区、设置和 WebView2 用户数据，请勿分享。运行时连接令牌只保存在当前窗口的内存中。重启 Studio 后需重新连接。便携版不会运行安装程序自动更新。升级前请备份 `Data`，然后将 EXE 和 `bundle/` 替换为新版 ZIP 中对应的文件。

## 本地工作区

在 Studio 桌面版中选择**在本机启动**，即可创建 `personal`。打开工作区时，Studio 会启动内置的运行时。在试验场中向 `assistant` 发送 `/help`。初始工作区没有接入渠道，也不需要模型密钥。管理连接由桌面版维护，下方的 Webhook 和令牌步骤仅适用于独立服务器。

在**设置 → 本地工作区**中创建或切换工作区、打开目录、停止服务器或查看日志。每个目录都包含 `sandclave.yaml`、循环、场景和独立的 SQLite 数据库。若启动失败，修复该目录中的配置后再次选择**打开**。要重启正在运行的服务器，请使用**设置 → 连接**。启动 Studio 时会恢复上次使用的工作区。

切换连接后本地服务器仍会运行。关闭 Studio 默认会停止服务器。启用**关闭窗口后继续运行本地工作区**即可隐藏窗口，再次启动 Studio 可恢复窗口。选择**退出 Studio 并停止所有工作区**可彻底退出。

### 在本地运行 Shell 命令

新建工作区中的 `assistant` 已绑定 `studio` 方案并启用 `shell.exec`。选择支持工具调用的模型后，可在调试台要求助手运行 `uname -s`。自行编写循环时，可在消息处理函数中使用以下代码。

```ts
const check = shell.run("uname -s && wget -qO- https://example.com | head -c 120", { timeout: 15 });
session.send(check.stdout || check.stderr);
```

预期返回 `Linux` 和网页开头的内容。命令使用 `workspace` 项目，每次作业都会启动新的 Alpine 沙箱。不要把用户输入拼接到命令中。文件变更和超时处理见 [Shell 作业与文件](shell-jobs.md)。

Studio 内置 Alpine 文件系统。

- **Windows 和 macOS** — Studio 自带 [Microsandbox v0.8.5](https://github.com/superradcompany/microsandbox/releases/tag/v0.8.5) 和匹配的固件。首次使用本地工作区时，Studio 会在本地校验并解压这两个文件。运行器随 Studio 一起更新，启动本地 Shell 无需连接 GitHub。在 macOS 上，请将 `.dmg` 中的 Studio 拖入“应用程序”文件夹。当前构建使用临时签名，未经 Apple 公证，从互联网下载的副本首次启动时可能被系统拦截。
- **Linux** — 将文件名替换为实际下载的名称，执行 `sudo apt install ./sandclave-studio_<version>_<arch>.deb`。若 APT 找不到 `runsc`，请先按 [gVisor APT 指南](https://gvisor.dev/docs/user_guide/install/) 配置软件源。便携版需要另行安装 `runsc`。Studio 使用 `/usr/bin/runsc`。安装后请以普通用户身份运行 Studio。虚拟网卡在 gVisor 内创建，流量经过运行时的网络过滤器，无需 sudo 或访问宿主机的 `/dev/net/tun`。

| 桌面系统 | 运行器 | 主机要求 |
| --- | --- | --- |
| Linux x86-64 或 ARM64 | gVisor | 允许 `runsc` 创建用户命名空间，资源限制需要已委派的 cgroup v2 或 systemd 作用域 |
| Windows x86-64 或 ARM64 | Microsandbox | 启用硬件虚拟化和 Windows 虚拟机监控程序平台 |
| 搭载 Apple 芯片的 macOS | Microsandbox | 能够使用 Hypervisor.framework |

在**设置 → 本地工作区**查看当前工作区的状态。启动检查在启用公网过滤的沙箱中执行固定命令，不会访问网站。默认允许公网 TCP 和 DNS，阻止访问私有地址。启动失败后，Studio 会在同一沙箱中尝试离线启动。若两次均失败，工作区的其他功能仍可使用。Studio 不会在宿主机直接执行命令。请查看日志并重启运行时以重试。自定义 Shell 方案和远程工作节点保留原有配置。

运行时启动时若检测到可用的 Nix 或 Nova-Nix，会自动启用 **Shell 软件包**。Windows 安装程序和便携 ZIP 自带 Nova-Nix。ARM64 设备需要 Windows 11 的 x64 仿真支持。在运行 macOS 26 或更高版本的 Apple 芯片 Mac 上，Studio 自带原生 Nova-Nix，存储目录位于工作区内。如需使用已安装的 Nix，请设置 `runtime.sandbox.nix.backend: nix`。Linux 和较早版本的 macOS 使用宿主机的 [Nix](https://nixos.org/download/)。安装后请重启工作区。无需软件包的命令仍可在没有 Nix 的情况下运行。

在授予 `shell.exec` 权限的循环中，使用 `shell.run("hello", { packages: ["hello"] })` 测试。首次使用时，宿主机会下载所需的 Linux 软件包并缓存。将 `runtime.sandbox.nix.enabled` 设为 `false` 可关闭软件包解析。

要部署已保存的智能体，在同一面板中选择**部署到 Sandclave Cloud**，输入可信的运行时 HTTPS 源地址和单元访问令牌。选择智能体和模型，检查源代码并在验证前移除敏感信息。验证时会将定义、循环文件和指令发送到云端单元。启用时需另行确认。目标运行时必须支持仅新建导入，已有智能体不会被覆盖。请在目标端配置依赖项和提供商密钥。历史记录、记忆、场景、项目数据和已存储的凭据会保留在本地。

## 安装指南

### 准备工作

从源码构建需要安装 Git 和 [Go](https://go.dev/dl/)。运行时仓库的 `go.mod` 中列出了所需的 Go 版本（当前为 1.27.3）。在开发目录中执行以下命令。

### Windows / Linux / macOS

```bash
git clone https://github.com/sandclave/sandclave.git
cd sandclave
go build -o sandclave ./cmd/sandclave
```

Windows 用户请改用 `go build -o sandclave.exe ./cmd/sandclave`。在 PowerShell 中，把指南里的 `./sandclave` 换成 `.\sandclave.exe`。

### 检查本地项目

在可执行文件所在目录[初始化并启动示例](quick-start.md#start-the-runtime)。默认生成一份 `sandclave.yaml` 和一个循环。如果希望使用拆分的[配置目录](configuration.md#config-directories--config-dir)，请把第一条命令换成 `./sandclave init -layout dir first-agent`。

启动前可以检查现有部署。`validate` 会编译循环，`doctor` 会检查本地依赖，并在没有固定管理令牌等情况下给出提示。

```bash
./sandclave validate -config first-agent
./sandclave doctor -config first-agent
```

### 验证安装

就绪探针应返回 HTTP 200。如果需要本地 Webhook，在启动运行时之前设置随机的 `WEBHOOK_TOKEN`，并在另一个终端使用相同的令牌。发送 `/help` 即可查看助手功能。所有持有该令牌的人都能以同一身份使用助手及其工具，请妥善保管。

```bash
curl -i http://127.0.0.1:8080/readyz
curl http://127.0.0.1:8080/webhook/local/ \
  -H "Authorization: Bearer $WEBHOOK_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"from":"alice","text":"/help"}'
```

## 连接和使用 Studio

离线阅读时，选择**返回连接**。使用桌面客户端或带本地代理的网页版时，请按运行时配置选择传输方式。

| 传输方式 | 示例地址 | 适用场景 |
| --- | --- | --- |
| HTTP | `http://127.0.0.1:8080` | 同一台电脑上运行的入门示例 |
| Unix 套接字 | `unix:///run/sandclave/admin.sock` | 在 `runtime.admin.socket` 中配置了本地套接字 |
| 命名管道 | `npipe://sandclave-admin` | 配置了命名管道的 Windows 环境 |

所有传输方式都需要令牌。共享部署请使用具备相应权限的具名操作员。入门示例只应监听回环地址。远程访问请使用受保护的 HTTPS 端点和预先配置的凭据。访问控制详见[管理 API 设置](configuration.md#admin-api)。

网页版通过 Studio 本地代理连接时无需配置跨域。浏览器直连时，需将 Studio 的确切来源加入 `runtime.admin.cors_origins`。网页版将记住的令牌保存在浏览器本地存储中，桌面客户端优先使用系统钥匙串，不可用时可能回退到本地存储。共用电脑上请勿记住令牌。

### 排查连接问题

| 现象 | 排查方法 |
| --- | --- |
| 端口已占用 | 修改 `gateway.listen`，选择空闲的回环端口，重启并更新 Studio 和 curl 中的地址。 |
| 没有响应 | 检查终端中的启动错误。`/readyz` 返回 503 时，运行时可能正在启动或准备停止。 |
| 令牌被拒绝 | 自动生成的令牌每次重启都会改变。请使用本地终端中的最新令牌。 |
| 已连接，但无法操作 | 检查操作员权限和 [Studio 设置](configuration.md#studio--agent-builder-playground-and-trace)。 |
| Webhook 重定向 | 入门示例的路径为 `/webhook/local/`，请保留末尾的斜杠。 |

### 更新

备份配置和持久化数据。选择运行时版本并重新构建，重启前执行验证和诊断。确认 Studio 支持该版本的标准工具和标准循环目录。

## 从实际场景开始

如果想使用模型，可以[连接真实模型](build-an-assistant.md)。如果要接入消息渠道，[Studio 示例](https://github.com/sandclave/studio/tree/main/examples)提供了使用 SQLite 关键词或向量检索的 QQ 和 Telegram 群聊机器人。每个示例都包含说明、循环、配置和环境变量模板。接入真实群组前，请检查凭据、权限及记忆范围。
