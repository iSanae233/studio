# 安装与连接

已有运行中的实例时，直接[连接 Studio](#connecting--using-studio)。首次在本机安装时，先按下文构建可执行文件，再[启动示例智能体](quick-start.md#start-the-runtime)。准备期间可以离线阅读文档。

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

保持示例运行，另开一个终端。就绪探针应返回 HTTP 200，Webhook 响应应包含 `echo: hello`。注意保留路径末尾的斜杠。

```bash
curl -i http://127.0.0.1:8080/readyz
curl http://127.0.0.1:8080/webhook/local/ \
  -H 'Content-Type: application/json' \
  -d '{"from":"alice","text":"hello"}'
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
