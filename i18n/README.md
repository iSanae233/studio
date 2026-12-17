# Studio message catalogues

Every piece of text Studio shows comes from here. There is one
directory per language and one JSON file per namespace:

    en/        English: the source, and the fallback for a missing key
    zh-Hans/   Simplified Chinese (简体中文)

A key is `<namespace>.<name>` and lives in `<namespace>.json`, so
`channels.savedLive` is in `en/channels.json` and `zh-Hans/channels.json`.
Each file is one flat JSON object of key to message.
The web app bundles these files (`web/src/i18n`), and the desktop app shows
the web app; a test fails when the two languages do not hold the same keys
and the same parameters.

## Language selection

Studio defaults to **Automatic**. The desktop app reads the OS display
language at launch. The web app follows the browser’s language preferences.
If the desktop language is unavailable or unsupported, Studio checks the
webview’s preferences. All Chinese locales use Simplified Chinese, including
`zh-CN`, `zh-SG` and `zh-Hans`. English is the fallback.

Selecting **English** or **简体中文** in **Settings → Language** saves an
override on that device or browser. Select **Automatic** to clear it.

## Reading a message

    import { t } from '@/i18n'
    t('agents.count', { n: agents.length })

Markup in the web app goes through `tr` (`@/i18n/rich`): the message marks a
span with a tag and the caller says what the tag renders as.

    "common.typeToConfirm": "Type <code>{text}</code> to confirm"
    tr('common.typeToConfirm', { text }, { code: (c) => <code>{c}</code> })

## Message syntax

    {name}                                      a parameter
    {n, plural, =0 {…} one {…} other {…}}       a count; # prints it
    {kind, select, a {…} b {…} other {…}}       a choice

English needs `one` and `other`; Chinese has no plural forms, so a Chinese
message uses `other` alone, or drops the plural altogether and writes `{n}`.
A brace that does not open one of these forms is literal, so JSON and YAML
samples can be written as they are.

## What is translated

Everything Studio itself says: titles, labels, hints, buttons, banners, toasts,
dialogs, empty states, tooltips, and the errors Studio composes. Not
translated: config keys and values, identifiers, capability and tool names,
model and profile names, file paths, YAML, TypeScript/JS, key names (Ctrl, Enter, F1),
product names (Sandclave, Studio, Telegram, GitHub, YAML, Webhook), and
whatever the runtime returns, error text included. Those are passed in as
parameters.

Never build a sentence by gluing translated pieces together; word order
differs. Write one message with parameters instead.

## Style

The Chinese catalogue

- puts a space between Chinese and Latin letters or digits: `已保存 3 个模型`;
- uses full-width punctuation (，。：；？！（）) in Chinese sentences, and the
  single character `…` for an ellipsis;
- keeps `·` separators, arrows, and anything in backticks or code as it is;
- is short and plain, the way a Chinese-speaking operator would say it,
  never a word-for-word rendering of the English.

Chinese uses “ ” for quotation.

## Glossary

Use these terms on every screen.

| English | 简体中文 |
| --- | --- |
| agent | 智能体 |
| runtime | 运行时 |
| loop (the TypeScript/JS loop of an agent) | 循环 |
| flow (Loop Flow CFG) | 流程图 |
| script | 脚本 |
| project | 项目 |
| model | 模型 |
| channel | 渠道 |
| memory | 记忆 |
| memory backend | 记忆后端 |
| memory pool | 记忆池 |
| profile (safety, memory) | 配置 |
| user profile | 用户资料 |
| connection (a saved runtime address) | 连接 |
| credential | 凭据 |
| secret | 密钥 |
| API key | API 密钥 |
| admin token | 管理令牌 |
| token (the sign-in secret) | 令牌 |
| tokens (model usage) | Token |
| safety | 安全 |
| classifier | 分类器 |
| user | 用户 |
| tenancy / tenant | 租户 |
| group | 群组 |
| member | 成员 |
| grant | 授权 |
| quota | 配额 |
| limits & presets | 限制与预设 |
| invite | 邀请 |
| handle (a linked account) | 关联账号 |
| usage | 用量 |
| worker | 工作节点 |
| log | 日志 |
| config (the runtime's) | 配置 |
| configuration (Studio hub) | 配置中心 |
| Administration | 管理 |
| User identities | 用户身份 |
| Shared memory | 共享记忆 |
| settings (Studio's) | 设置 |
| documentation | 文档 |
| file | 文件 |
| folder | 文件夹 |
| playground | 调试台 |
| builder | 构建器 |
| overview | 概览 |
| session | 会话 |
| thread (a conversation) | 对话 |
| message | 消息 |
| trace | 追踪 |
| event | 事件 |
| event center | 事件中心 |
| tool | 工具 |
| capability | 能力 |
| template | 模板 |
| instance | 实例 |
| region | 区域 |
| endpoint | 接口地址 |
| provider | 提供商 |
| operator (the person using Studio) | 操作员 |
| apply | 应用 |
| save | 保存 |
| persist (write to the config file) | 持久化 |
| revert | 还原 |
| discard | 放弃 |
| delete | 删除 |
| remove | 移除 |
| create | 创建 |
| add | 添加 |
| edit | 编辑 |
| copy | 复制 |
| refresh / reload | 刷新 / 重新加载 |
| restart | 重启 |
| validate | 校验 |
| test | 测试 |
| send | 发送 |
| search | 搜索 |
| filter | 筛选 |
| default | 默认 |
| enabled / disabled | 已启用 / 已停用 |
| connected / offline | 已连接 / 离线 |
| loading | 正在加载 |
| error | 错误 |
| warning | 警告 |
| required | 必填 |
| optional | 可选 |
| unsaved | 未保存 |
| drift (runtime differs from the file) | 偏差 |
| live (running now) | 运行中 |
| keyboard shortcut | 快捷键 |
| light / dark | 浅色 / 深色 |
| theme | 主题 |
| language | 语言 |
| window | 窗口 |
| network | 网络 |
| server | 服务器 |
| database | 数据库 |
| data | 数据 |
| information | 信息 |
| support | 支持 |
| program / app | 程序 / 应用 |
| video / image / audio | 视频 / 图片 / 音频 |
| link (noun) | 链接 |
| line / column | 行 / 列 |
