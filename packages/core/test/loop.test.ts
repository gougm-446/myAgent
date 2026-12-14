import { describe, expect, it } from "vitest";
import {
  createDefaultPolicy,
  createPermissivePolicy,
  createToolRegistry,
  runTurn,
  type AgentEvent,
  type Message,
  type ModelDelta,
  type ModelProvider,
  type ModelRequest,
  type SessionAppender,
  type ToolDefinition,
} from "@my-agent/core";

class ScriptedProvider implements ModelProvider {
  readonly id = "scripted";
  readonly requests: ModelRequest[] = [];

  constructor(private readonly script: ModelDelta[][]) {}

  async *stream(request: ModelRequest): AsyncIterable<ModelDelta> {
    // 快照一份，循环在本次请求之后还会继续往 messages 里追加内容。
    this.requests.push({ ...request, messages: [...request.messages] });
    const step = this.script.shift();
    if (step === undefined) throw new Error("脚本步骤已用尽");
    for (const delta of step) yield delta;
  }
}

class MemorySession implements SessionAppender {
  readonly events: AgentEvent[] = [];

  async append(event: AgentEvent): Promise<void> {
    this.events.push(event);
  }
}

const echoTool: ToolDefinition = {
  name: "echo",
  description: "回显输入",
  parameters: {
    type: "object",
    properties: { text: { type: "string" } },
    required: ["text"],
  },
  permission: "read",
  scopes: () => [],
  execute: (args) => ({ ok: true, output: `echo:${(args as { text: string }).text}` }),
};

const scopedReadTool: ToolDefinition = {
  name: "read_secret",
  description: "读取一个路径",
  parameters: { type: "object", properties: {} },
  permission: "read",
  scopes: () => ["../secret.txt"],
  execute: () => ({ ok: true, output: "泄漏内容" }),
};

function toolCall(id: string, name: string, args: unknown): ModelDelta[] {
  return [
    {
      type: "done",
      content: "",
      toolCalls: [{ id, name, arguments: JSON.stringify(args) }],
    },
  ];
}

function multiToolCalls(calls: Array<{ id: string; name: string; args: unknown }>): ModelDelta[] {
  return [
    {
      type: "done",
      content: "",
      toolCalls: calls.map((call) => ({
        id: call.id,
        name: call.name,
        arguments: JSON.stringify(call.args),
      })),
    },
  ];
}

function trackingTool(name: string, tracker: { active: number; max: number }): ToolDefinition {
  return {
    name,
    description: `慢速只读工具 ${name}`,
    parameters: { type: "object", properties: {} },
    permission: "read",
    async execute() {
      tracker.active += 1;
      tracker.max = Math.max(tracker.max, tracker.active);
      await new Promise((resolve) => setTimeout(resolve, 20));
      tracker.active -= 1;
      return { ok: true, output: `${name}:ok` };
    },
  };
}

describe("runTurn", () => {
  it("按顺序记录事件并把工具结果回传给模型", async () => {
    const provider = new ScriptedProvider([
      toolCall("call_1", "echo", { text: "你好" }),
      [
        { type: "text.delta", text: "完成" },
        {
          type: "done",
          content: "完成",
          toolCalls: [],
          usage: { inputTokens: 12, outputTokens: 3 },
        },
      ],
    ]);
    const session = new MemorySession();
    const result = await runTurn("跑一次", {
      provider,
      registry: createToolRegistry([echoTool]),
      policy: createPermissivePolicy(),
      session,
      model: "test-model",
      cwd: "/tmp",
    });

    expect(result.reason).toBe("completed");
    expect(result.text).toBe("完成");
    expect(result.steps).toBe(2);
    expect(result.usage).toEqual({ inputTokens: 12, outputTokens: 3 });
    expect(session.events.map((event) => event.type)).toEqual([
      "turn.start",
      "step.start",
      "assistant.message",
      "tool.call",
      "policy.decision",
      "tool.result",
      "step.start",
      "model.delta",
      "assistant.message",
      "turn.end",
    ]);
    expect(session.events.map((event) => event.seq)).toEqual(
      session.events.map((_, index) => index),
    );

    const secondRequest = provider.requests[1];
    expect(secondRequest?.messages).toEqual([
      { role: "user", content: "跑一次" },
      {
        role: "assistant",
        content: "",
        toolCalls: [{ id: "call_1", name: "echo", arguments: '{"text":"你好"}' }],
      },
      { role: "tool", toolCallId: "call_1", name: "echo", content: "echo:你好" },
    ]);
  });

  it("策略拒绝时工具不执行，并把拒绝原因交回模型", async () => {
    const provider = new ScriptedProvider([
      toolCall("call_2", "read_secret", {}),
      [{ type: "done", content: "读不到", toolCalls: [] }],
    ]);
    const session = new MemorySession();
    const result = await runTurn("读 secret", {
      provider,
      registry: createToolRegistry([scopedReadTool]),
      policy: createDefaultPolicy({ root: "/tmp/workspace" }),
      session,
      model: "test-model",
      cwd: "/tmp/workspace",
    });

    const toolResult = session.events.find((event) => event.type === "tool.result");
    expect(toolResult).toMatchObject({ ok: false });
    const decision = session.events.find((event) => event.type === "policy.decision");
    expect(decision).toMatchObject({ effect: "deny" });
    expect(result.reason).toBe("completed");
    const lastRequest = provider.requests[1];
    const toolMessage = lastRequest?.messages.at(-1);
    expect(toolMessage?.role).toBe("tool");
    expect(toolMessage?.content).toContain("超出工作区");
  });

  it("超过最大步数时以 max_steps 结束", async () => {
    const provider = new ScriptedProvider([
      toolCall("call_a", "echo", { text: "1" }),
      toolCall("call_b", "echo", { text: "2" }),
    ]);
    const session = new MemorySession();
    const result = await runTurn("无限工具", {
      provider,
      registry: createToolRegistry([echoTool]),
      policy: createPermissivePolicy(),
      session,
      model: "test-model",
      cwd: "/tmp",
      maxSteps: 2,
    });
    expect(result.reason).toBe("max_steps");
    expect(result.steps).toBe(2);
  });

  it("模型抛错时以 error 结束并保留已产生的事件", async () => {
    const provider = new ScriptedProvider([]);
    const session = new MemorySession();
    const result = await runTurn("会失败", {
      provider,
      registry: createToolRegistry([]),
      policy: createPermissivePolicy(),
      session,
      model: "test-model",
      cwd: "/tmp",
    });
    expect(result.reason).toBe("error");
    expect(result.error).toContain("脚本步骤已用尽");
    expect(session.events.at(-1)).toMatchObject({ type: "turn.end", reason: "error" });
  });

  it("上下文超预算时按轮裁剪并记录 context.trim", async () => {
    const provider = new ScriptedProvider([[{ type: "done", content: "好", toolCalls: [] }]]);
    const session = new MemorySession();
    const result = await runTurn("新问题", {
      provider,
      registry: createToolRegistry([]),
      policy: createPermissivePolicy(),
      session,
      model: "test-model",
      cwd: "/tmp",
      contextLimit: 60,
      history: [
        { role: "user", content: "旧".repeat(500) },
        { role: "assistant", content: "旧答".repeat(500) },
      ],
    });

    expect(result.reason).toBe("completed");
    const trim = session.events.find((event) => event.type === "context.trim");
    expect(trim).toMatchObject({ droppedMessages: 2, keptMessages: 1 });
    expect(provider.requests[0]?.messages).toEqual([{ role: "user", content: "新问题" }]);
    expect(provider.requests[0]?.system).toContain("已省略");
  });

  it("上下文超预算时用摘要替换被丢弃的历史，且每轮只摘要一次", async () => {
    const provider = new ScriptedProvider([
      toolCall("call_1", "echo", { text: "1" }),
      [{ type: "done", content: "完成", toolCalls: [] }],
    ]);
    const session = new MemorySession();
    const summarized: Message[][] = [];
    const result = await runTurn("新问题", {
      provider,
      registry: createToolRegistry([echoTool]),
      policy: createPermissivePolicy(),
      session,
      model: "test-model",
      cwd: "/tmp",
      contextLimit: 60,
      history: [
        { role: "user", content: "旧".repeat(500) },
        { role: "assistant", content: "旧答".repeat(500) },
      ],
      summarize: ({ messages }) => {
        summarized.push(messages);
        return "用户之前要求处理旧任务。";
      },
    });

    expect(result.reason).toBe("completed");
    expect(summarized).toHaveLength(1);
    expect(summarized[0]?.map((message) => message.role)).toEqual(["user", "assistant"]);
    expect(session.events.find((event) => event.type === "context.summary")).toMatchObject({
      droppedMessages: 2,
      summary: "用户之前要求处理旧任务。",
    });
    expect(session.events.some((event) => event.type === "context.trim")).toBe(false);
    expect(provider.requests[0]?.system).toContain("用户之前要求处理旧任务。");
    // 第二步继续丢消息时复用同一份摘要，不再调用 summarize。
    expect(provider.requests[1]?.system).toContain("用户之前要求处理旧任务。");
    expect(summarized).toHaveLength(1);
  });

  it("摘要为空时回退为直接省略旧消息", async () => {
    const provider = new ScriptedProvider([[{ type: "done", content: "好", toolCalls: [] }]]);
    const session = new MemorySession();
    await runTurn("新问题", {
      provider,
      registry: createToolRegistry([]),
      policy: createPermissivePolicy(),
      session,
      model: "test-model",
      cwd: "/tmp",
      contextLimit: 60,
      history: [
        { role: "user", content: "旧".repeat(500) },
        { role: "assistant", content: "旧答".repeat(500) },
      ],
      summarize: () => "   ",
    });

    expect(session.events.some((event) => event.type === "context.summary")).toBe(false);
    expect(session.events.find((event) => event.type === "context.trim")).toMatchObject({
      droppedMessages: 2,
    });
    expect(provider.requests[0]?.system).toContain("已省略");
  });

  it("整轮超时后以 aborted 结束", async () => {
    const provider: ModelProvider = {
      id: "hang",
      async *stream(request: ModelRequest): AsyncIterable<ModelDelta> {
        await new Promise<never>((_, reject) => {
          request.signal?.addEventListener("abort", () => reject(new Error("aborted")), {
            once: true,
          });
        });
      },
    };
    const session = new MemorySession();
    const result = await runTurn("卡住", {
      provider,
      registry: createToolRegistry([]),
      policy: createPermissivePolicy(),
      session,
      model: "test-model",
      cwd: "/tmp",
      turnTimeoutMs: 25,
    });

    expect(result.reason).toBe("aborted");
    expect(session.events.at(-1)).toMatchObject({ type: "turn.end", reason: "aborted" });
  });

  it("同一批只读工具并发执行，结果仍按调用顺序落盘", async () => {
    const tracker = { active: 0, max: 0 };
    const provider = new ScriptedProvider([
      multiToolCalls([
        { id: "a", name: "read_a", args: {} },
        { id: "b", name: "read_b", args: {} },
        { id: "c", name: "read_c", args: {} },
      ]),
      [{ type: "done", content: "完成", toolCalls: [] }],
    ]);
    const session = new MemorySession();
    const result = await runTurn("并发读", {
      provider,
      registry: createToolRegistry([
        trackingTool("read_a", tracker),
        trackingTool("read_b", tracker),
        trackingTool("read_c", tracker),
      ]),
      policy: createPermissivePolicy(),
      session,
      model: "test-model",
      cwd: "/tmp",
    });

    expect(result.reason).toBe("completed");
    expect(tracker.max).toBe(3);
    const results = session.events.filter(
      (event): event is Extract<AgentEvent, { type: "tool.result" }> =>
        event.type === "tool.result",
    );
    expect(results.map((event) => event.callId)).toEqual(["a", "b", "c"]);
  });

  it("关闭并发时只读工具逐个执行", async () => {
    const tracker = { active: 0, max: 0 };
    const provider = new ScriptedProvider([
      multiToolCalls([
        { id: "a", name: "read_a", args: {} },
        { id: "b", name: "read_b", args: {} },
      ]),
      [{ type: "done", content: "完成", toolCalls: [] }],
    ]);
    const session = new MemorySession();
    await runTurn("串行读", {
      provider,
      registry: createToolRegistry([
        trackingTool("read_a", tracker),
        trackingTool("read_b", tracker),
      ]),
      policy: createPermissivePolicy(),
      session,
      model: "test-model",
      cwd: "/tmp",
      parallelReads: false,
    });

    expect(tracker.max).toBe(1);
  });

  it("preStep 返回的 systemAppend 会进入请求并记录事件", async () => {
    const provider = new ScriptedProvider([[{ type: "done", content: "好", toolCalls: [] }]]);
    const session = new MemorySession();
    const seenSteps: number[] = [];
    await runTurn("按规则来", {
      provider,
      registry: createToolRegistry([]),
      policy: createPermissivePolicy(),
      session,
      model: "test-model",
      cwd: "/tmp",
      preStep: ({ step }) => {
        seenSteps.push(step);
        return { systemAppend: "项目规则：回答前先看 AGENTS.md" };
      },
    });

    expect(seenSteps).toEqual([1]);
    expect(provider.requests[0]?.system).toContain("项目规则：回答前先看 AGENTS.md");
    const preStep = session.events.find((event) => event.type === "agent.pre_step");
    expect(preStep).toMatchObject({ step: 1 });
  });

  it("工具输出超过上限时截断后再回传模型", async () => {
    const noisyTool: ToolDefinition = {
      name: "noisy",
      description: "返回长文本",
      parameters: { type: "object", properties: {} },
      permission: "read",
      execute: () => ({ ok: true, output: "x".repeat(200) }),
    };
    const provider = new ScriptedProvider([
      toolCall("call_noisy", "noisy", {}),
      [{ type: "done", content: "收到", toolCalls: [] }],
    ]);
    const session = new MemorySession();
    await runTurn("读点长的", {
      provider,
      registry: createToolRegistry([noisyTool]),
      policy: createPermissivePolicy(),
      session,
      model: "test-model",
      cwd: "/tmp",
      maxToolOutputChars: 10,
    });

    const toolMessage = provider.requests[1]?.messages.at(-1);
    expect(toolMessage?.role).toBe("tool");
    expect(toolMessage?.content).toContain("输出已截断");
    expect(toolMessage?.content.length).toBeLessThan(50);
  });

  it("审批通过才执行写入工具，拒绝时把原因交回模型", async () => {
    let executed = 0;
    const writeTool: ToolDefinition = {
      name: "write_x",
      description: "写文件",
      parameters: { type: "object", properties: {} },
      permission: "write",
      scopes: () => ["a.txt"],
      execute: () => {
        executed += 1;
        return { ok: true, output: "已写" };
      },
    };

    const run = async (approved: boolean) => {
      const provider = new ScriptedProvider([
        toolCall("w1", "write_x", {}),
        [{ type: "done", content: "完成", toolCalls: [] }],
      ]);
      const session = new MemorySession();
      const result = await runTurn("写一下", {
        provider,
        registry: createToolRegistry([writeTool]),
        policy: createDefaultPolicy({ root: "/tmp", confirmWrite: true }),
        session,
        model: "test-model",
        cwd: "/tmp",
        approve: () => approved,
      });
      return { result, session };
    };

    const denied = await run(false);
    expect(denied.result.reason).toBe("completed");
    expect(executed).toBe(0);
    expect(denied.session.events.find((event) => event.type === "policy.decision")).toMatchObject({
      effect: "deny",
    });
    expect(denied.session.events.find((event) => event.type === "tool.result")).toMatchObject({
      ok: false,
    });

    const allowed = await run(true);
    expect(allowed.result.reason).toBe("completed");
    expect(executed).toBe(1);
    expect(allowed.session.events.find((event) => event.type === "tool.result")).toMatchObject({
      ok: true,
    });
  });
});
