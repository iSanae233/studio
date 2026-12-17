# Shell 作业与文件

智能体可以持续等待多轮消息。循环请求执行命令时，运行时才会启动沙箱作业。下一次作业需要的数据应保存在项目文件中。

使用 Studio 桌面版时，可[启用内置 Shell](getting-started.md#local-workspaces)，然后在试验场中测试命令。

## 限时检查文件

发送 `/check`，检查项目 `app` 中是否有 `README.md`。需要 `shell.exec`、Shell 方案和可用的执行后端。命令固定，用户输入不会进入 Shell。只需查看文件信息时，使用 [`files.meta`](ops-reference.md#filesmeta) 即可，无需启动任务。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.onText(msg => {
    if (msg.text !== "/check") return "Send /check to check README.md.";
    try {
      const result = shell.run("test -f README.md", { project: "app", timeout: 10 });
      if (result.timed_out) return "Check timed out.";
      return result.exit_code === 0 ? "README.md found." : "README.md check failed.";
    } catch {
      return "Could not run the check.";
    }
  });
}
```

[`shell.run`](ops-reference.md#shellrun) 等待结果返回。`timeout` 的单位是秒，`duration_ms` 的单位是毫秒。调用成功时退出码仍可能非零。解读输出前请检查 `timed_out` 和 `truncated`。详见 [`ExecResult`](types-reference.md#execresult)。

## 在后台执行

当普通消息和后台任务共用收件箱时，请用 [`loops.events`](standard-loops.md#loopsevents)。`onText` 会跳过任务完成事件，单独使用它会错过结果。

耗时较长的任务可用 [`shell.start`](ops-reference.md#shellstart)。如需跨重载追踪任务，请将返回的作业 ID 和待处理任务一起写入[会话状态](session-lifecycle.md#sessionstate)，然后继续等待消息。作业可能乱序完成，请按 ID 匹配 `shell.result` 事件。

使用 [`shell.status`](ops-reference.md#shellstatus) 核对未完成的作业，或用 [`shell.cancel`](ops-reference.md#shellcancel) 请求取消。报告完成前请检查返回的[作业状态](types-reference.md#sandboxjob)。设计重试机制时，要确保重复执行外部操作是安全的。

## 检查文件变更

1. 远程 Worker 收到项目工作树的快照。进程、系统修改和项目外的文件都只是临时的。
2. 运行时会根据基础修订号检查返回的变更。查看 `changed`、`deleted`、`conflicts` 和 `skipped`。命令失败或超时仍可能产生文件变更。远程作业取消后不会写回。
3. 如果修订号发生变化，请重新[读取当前文件](ops-reference.md#filesread)。准备[带修订号检查的补丁](ops-reference.md#filespatch)之前，检查 `entry.revision` 和 `truncated`。
4. [`files.commit`](ops-reference.md#filescommit) 保存快照。[`files.checkout`](ops-reference.md#filescheckout) 返回快照清单，工作树保持不变。要恢复单个文件，请使用[快照句柄](loop-recipes.md#files-and-snapshots)。

## 检查依赖

用 [`shell.packages`](ops-reference.md#shellpackages) 查看项目依赖，用 [`ShellJobOpts.packages`](types-reference.md#shelljobopts) 指定单次作业的依赖。可用性取决于 Worker 工具链和策略。如果作业一直排队，请检查 Worker 列表、所需标签和资源限制。详见[远程 Shell Worker](architecture.md#remote-shell-workers)。

## 设置项目默认值

在项目工作树的 `.sandclave/shell.yaml` 中设置默认值。调用参数优先于项目默认值，项目默认值优先于 Shell 方案。所选环境必须在部署允许的范围内，超时受 `runtime.sandbox.max_timeout` 限制。

```yaml
# .sandclave/shell.yaml，位于项目的工作树中
environment: node
packages: ["jq"]
env: { NODE_ENV: test }
workdir: app
timeout: 120s
ignore: ["node_modules/", "dist/"]
```

必要的输入文件要放在忽略路径之外。下次任务可能分配到缓存为空的其他工作节点。
