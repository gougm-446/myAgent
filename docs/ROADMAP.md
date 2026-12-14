# my-agent 开发路线

方向 **D + A**：先做通用 Agent 框架，Coding Agent 作为第一个消费者。

硬约束：`packages/core` 不出现任何“改代码”的假设。Coding 相关能力全部放在独立包里。

## 阶段与验收

### Phase 0 契约周（已完成）

- [x] pnpm monorepo + TS strict + vitest
- [x] `AgentEvent` 事件模型与会话日志（jsonl，可重放）
- [x] `ModelProvider` 契约 + Responses / Chat Completions / Mock 三个适配器
- [x] `ToolDefinition` + `Policy` 契约，读自动、写/执行默认拒绝
- [x] 最小 ReAct 循环：模型 → 工具 → 结果回传 → 收尾
- [x] CLI 竖切链路（mock 与真实模型都跑通）
- [x] 1 条评测用例 + 运行器
- [x] git 首次提交（`32aebac`，已推送 `gougm-446/myAgent`）

验收证据：CLI 在真实模型下调用 `read_file` 并正确回答依赖列表；`pnpm test` 17 条通过；`pnpm eval` 通过。

### Phase 1 Core Loop（W1–2）

- [x] `agent/pre-step` 钩子：注入项目规则、Skills 元数据
- [x] 取消与超时（AbortSignal 贯通到 provider 与工具）
- [x] 上下文预算与 token 估算，超限时截断工具输出
- [x] 会话恢复：从 jsonl 重放出可继续的 messages
- [x] 工具调用并发（只读工具可并行）
- [x] 评测扩到 10 条，覆盖工具选择、无工具回答与单值事实

验收：在任意仓库里回答“这个项目用了什么框架”，事件可完整回放；断网/超时有明确错误事件。

### Phase 2 Coding Agent（W3）

- [x] `apply_patch`、`write_file`、`run_command`（白名单，无 shell）
- [x] diff 预览与审批交互（CLI 问答，`--yes` 用于非交互）
- [x] verify runner：通过 `run_command` 执行 typecheck / test，输出自动回传模型
- [x] 项目规则文件读取（AGENTS.md）

验收：在真实仓库修一个小 bug，产出 diff + 验证结果；未批准时一个字节都不写。

### Phase 3 上下文与记忆（W4–5）

- [x] 历史压缩（摘要替换旧步骤）
- [x] 长期记忆：用户偏好、项目约定
- [x] 记忆检索与编辑

验收：长会话不溢出；新会话能复用项目约定。

验收证据（2026-12-14）：

- `pnpm test` 12 文件 69 条通过，覆盖摘要替换/回退、记忆解析/覆盖/检索/截断、`memory_*` 参数校验。
- 真实模型（GLM-5.4）记忆冒烟：会话 A 调 `memory_upsert` 写入 `.my-agent/memory.md`；会话 B 启动显示 `memory=1`，回答使用 pnpm，并说明依据来自项目记忆。
- 真实模型摘要冒烟：`--resume --context-limit 3000` 触发 `context.summary`，4 条旧消息（≈15184 tokens）压成摘要，下一次请求降到 ≈2597 tokens；`--no-summary` 对照触发 `context.trim`。
- 未覆盖：数小时级别的真实长会话；记忆用关键词 + 中文 2-gram 检索，不是向量检索。

### Phase 4 Skills 与 MCP（W6）

- [ ] `SKILL.md` 发现、元数据解析、按需加载
- [ ] MCP client 与工具动态注册
- [ ] 第三方工具权限边界

验收：加载现有 `fix-xingyun-defect` 技能并按流程执行。

### Phase 5 Web UI（W7）

- [ ] 会话列表与事件时间线
- [ ] 工具调用卡片、审批弹窗、diff 查看
- [ ] SSE 推送到前端

验收：浏览器内完成一次带审批的改动。

### Phase 6 多 Agent 与产品化（W8）

- [ ] 只读审查 subagent
- [ ] 并行与共享文件冲突控制
- [ ] 配置页、token 统计、启动脚本

验收：主 Agent 调用审查 Agent 审查自己的 diff。

## 已定的默认取舍

| 决策 | 选择 | 原因 |
|---|---|---|
| Loop 形态 | ReAct 单循环，todo 作为可选注入 | 避免 Planner 与 Loop 两套编排互相打架 |
| 第一界面 | CLI | Coding Agent 的价值在终端，Web 是展示层 |
| 权限默认 | 读自动、写确认、命令白名单 | 权限必须由程序执行 |
| 模型接入 | OpenAI 兼容 + Responses 双协议 | 覆盖本地路由与外部网关 |
| 评测时机 | Phase 1 起持续积累 | 没有基线就无法判断 prompt 改动是否变好 |

## 分工

我负责：骨架、核心循环、工具、策略、测试、评测、CLI/Web 实现、构建验证。

需要你决定：契约语义变更、审批交互形态、真实验收任务、危险操作批准、commit/push 时机。
