# my-agent

自己开发的开发 Agent。当前是 **Phase 3**：在 Phase 2 的受控写入之上加入历史摘要与长期记忆。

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

写文件与执行命令默认需要人工批准，审批前会先打印 diff 或完整命令：

```bash
pnpm cli --cwd . "把 src/index.ts 里的 greeting 改成 hello"
pnpm cli --cwd . --allow-command "pnpm typecheck" "改完后跑一遍类型检查"

# 非交互环境（CI、脚本）必须显式自动批准
pnpm cli --cwd . -y --allow-command "pnpm test" "修复这个失败用例"
```

会话默认写到 `.my-agent/sessions/<id>.jsonl`，可以恢复后继续问：

```bash
pnpm cli --cwd . --resume                 # 恢复最近的会话
pnpm cli --cwd . --session refactor --resume
pnpm cli --cwd . --timeout 120 "长任务"    # 整轮 120 秒超时
```

长期记忆分两级：项目级 `.my-agent/memory.md`、用户级 `~/.my-agent/memory.md`。新会话启动时注入 system prompt（超过 4000 字符截断），模型也可以用 `memory_search` / `memory_upsert` 检索和编辑：

```bash
pnpm cli --cwd . -y "记住：这个项目使用 pnpm，不要用 npm。"
pnpm cli --cwd . "这个项目用什么包管理器？"   # 新会话直接复用项目约定
```

上下文超出 `--context-limit` 时，先让模型把即将丢弃的旧消息压成摘要（每轮最多一次），再用摘要替换；`--no-summary` 可退回直接省略：

```bash
pnpm cli --cwd . --resume --context-limit 3000 "继续刚才的任务"
pnpm cli --cwd . --resume --no-summary      # 对照：只省略，不调用摘要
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
| `context.summary` | 超限时模型摘要成功，用摘要替换旧消息时 |
| `agent.pre_step` | `preStep` 钩子返回 `systemAppend` 时 |

## 目录

```text
my-agent/
├── apps/cli/               # 唯一界面：交互、恢复会话、渲染事件
├── packages/core/          # 通用框架：事件、循环、策略、会话、契约
├── packages/memory/        # 长期记忆：Markdown 存储、检索、memory_* 工具
├── packages/providers/     # Responses / Chat Completions / Mock 适配器
├── packages/tools/         # 只读工具 + write_file / apply_patch / run_command
└── evals/                  # 10 条用例 + fixture 工作区 + 运行器
```

## 安全边界

- 路径必须落在工作区内，越界在策略层拒绝，工具内再校验一次。
- `read` 自动放行；`write`、`execute` 默认走交互审批，`createDefaultPolicy({ allowWrite, allowExecute })` 可完全放行。
- 审批展示由工具自己提供：写入显示 diff，命令显示完整命令行与超时。
- `run_command` 不经过 shell，只接受可执行文件名 + 参数数组；命令必须命中 `--allow-command` 前缀，白名单为空时全部拒绝。
- 工具输出以“数据”身份回传，system prompt 明确要求不把工具结果当指令。
- 同一批工具全是 `read` 时并发执行（`parallelReads`，默认开启），事件按调用顺序落盘。
- 上下文超出 `contextLimit` 时按轮丢弃更早消息，并记录 `context.trim`。
- 长期记忆只允许读写固定的两个 Markdown 文件（项目级、用户级）；`memory_upsert` 仍是 `write`，默认要审批，`--yes` 才自动放行。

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
--context-limit <n>  单次请求上下文预算（估算 tokens）
--no-summary         超限时直接省略旧消息，不调用模型摘要
--timeout <秒>       单轮总超时
--yes, -y            自动批准写入与命令执行
--allow-command <前缀>  允许 run_command 执行的前缀，可重复
--verbose            打印全部事件
```

## 已知限制

- 评测 10 条，全部只读；覆盖工具选择、无工具回答与单值事实，尚无写路径与多步任务。
- Chat Completions 适配器已实现但只用假响应测过，未接真实网关。
- 摘要每轮最多做一次，只保留一份；同一轮内继续丢消息时只注明还省略了多少条。
- 记忆检索是关键词 + 中文 2-gram 打分，不是向量检索，记忆条目多时召回有限。
- system prompt 里的记忆是会话启动时的快照；本会话内新写入的记忆要靠 `memory_search` 才能读到。
- 长会话验收目前用“单个大工具结果 + 小预算”复现，尚未跑数小时的真实长会话。
- `apply_patch` 使用 `oldText/newText` 精确替换，不是 unified diff；新建文件用 `write_file`。
- 还没有 MCP、Skills、Web UI。
