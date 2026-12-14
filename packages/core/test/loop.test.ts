import { describe, expect, it } from "vitest";
import {
  createDefaultPolicy,
  createPermissivePolicy,
  createToolRegistry,
  runTurn,
  type AgentEvent,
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
});
