# my-agent

自己开发的开发 Agent。当前是 **Phase 1**：骨架 + 可恢复的会话 + 上下文预算 + 并发只读工具。

方向是 **D + A**：`packages/core` 是不含任何“改代码”假设的通用 Agent 框架，Coding Agent 是它的第一个消费者。

## 快速开始

```bash
cd /Users/ext.gouguiming1/gougm/code/my-agent
pnpm install
pnpm build
pnpm test

# 离线演示一次“模型决定调用工具 → 策略放行 → 结果回传”的完整事件流
pnpm cli --api mock --cwd . "演示一次工具调用"
```

会话默认写到 `.my-agent/sessions/<id>.jsonl`，可以恢复后继续问：

```bash
pnpm cli --cwd . --resume                 # 恢复最近的会话
pnpm cli --cwd . --session refactor --resume
pnpm cli --cwd . --timeout 120 "长任务"    # 整轮 120 秒超时
```

工作区存在 `AGENTS.md`（回退 `AGENT.md`）时，会截取前 8000 字符拼进 system prompt。

接真实模型时，把 `MY_AGENT_BASE_URL` 指向一个 OpenAI 兼容服务：

```bash
export MY_AGENT_BASE_URL=http://127.0.0.1:65534/api/saas/openai/v1
export MY_AGENT_MODEL=GLM-5.4
pnpm cli --cwd . "这个项目用了哪些依赖？"
```

JoyCode 桌面会开一个本地模型路由，端口每次启动可能不同，用下面的命令查：

```bash
lsof -nP -a -u "$USER" -c '/^JoyCode( Beta)?$/' -iTCP -sTCP:LISTEN
curl -s "http://127.0.0.1:<端口>/api/saas/openai/v1/models"
```

该路由只监听本机，不需要密钥。`MY_AGENT_API=chat` 可以切到 Chat Completions 协议，`--api-key` / `MY_AGENT_HEADERS` 用于其它网关。

## 三条契约

| 契约 | 位置 | 说明 |
|---|---|---|
| `AgentEvent` | `packages/core/src/events.ts` | 一次 turn 的全部状态变化。事件日志即会话，恢复就是重放 |
| `ModelProvider` | `packages/core/src/provider.ts` | `stream(...) -> AsyncIterable<ModelDelta>`，换厂商只换实现 |
| `ToolDefinition` + `Policy` | `packages/core/src/tool.ts`、`policy.ts` | 工具声明权限与 scope，裁决在策略层，工具内部不判权限 |

事件顺序固定为：

```text
turn.start → step.start → model.delta* → assistant.message
           → tool.call → policy.decision → tool.result      （有工具调用时）
           → step.start → ... → turn.end
```

附加事件：

| 事件 | 何时出现 |
|---|---|
| `context.trim` | 消息估算超出 `contextLimit`，按轮丢弃更早消息时 |
| `agent.pre_step` | `preStep` 钩子返回 `systemAppend` 时 |

## 目录

```text
my-agent/
├── apps/cli/               # 唯一界面：交互、恢复会话、渲染事件
├── packages/core/          # 通用框架：事件、循环、策略、会话、契约
├── packages/providers/     # Responses / Chat Completions / Mock 适配器
├── packages/tools/         # read_file、list_directory（只读）
└── evals/                  # 10 条用例 + fixture 工作区 + 运行器
```

## 安全边界

- 路径必须落在工作区内，越界在策略层拒绝，工具内再校验一次。
- `read` 自动放行；`write`、`execute` 默认拒绝，`createDefaultPolicy({ allowWrite, allowExecute })` 显式开启。
- 工具输出以“数据”身份回传，system prompt 明确要求不把工具结果当指令。
- 同一批工具全是 `read` 时并发执行（`parallelReads`，默认开启），事件按调用顺序落盘。
- 当前没有写工具和命令执行，所以策略里的审批分支只留了 `approve` 接口。

## 命令

```bash
pnpm build       # 按依赖顺序编译所有包
pnpm typecheck   # 单次全量类型检查（含测试与 evals）
pnpm test        # vitest，纯离线
pnpm eval        # 用真实模型跑 evals/cases.ts（需要 MY_AGENT_BASE_URL）
pnpm cli --help
```

## CLI 选项

```text
--cwd <dir>          工作区根目录
--model <name>       模型名，默认 GLM-5.4
--api <kind>         responses | chat | mock
--base-url <url>     模型服务根地址
--api-key <key>      Authorization Bearer
--session-dir <dir>  事件日志目录，默认 .my-agent/sessions
--session <id>       指定会话名；配合 --resume 恢复该会话
--resume             恢复最近的会话
--max-steps <n>      单轮最多步数，默认 20
--timeout <秒>       单轮总超时
--verbose            打印全部事件
```

## 已知限制

- 评测 10 条，全部只读；覆盖工具选择、无工具回答与单值事实，尚无写路径与多步任务。
- Chat Completions 适配器已实现但只用假响应测过，未接真实网关。
- 上下文裁剪按轮丢弃旧消息，没有做摘要压缩（Phase 3）。
- 没有写文件、执行命令、MCP、Skills、Web UI，这些在后续阶段。
