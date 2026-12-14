import { describe, expect, it } from "vitest";
import { replayMessages, type AgentEvent, type AgentEventDraft } from "@my-agent/core";

function eventLog(turnId: string): (draft: AgentEventDraft) => AgentEvent {
  let seq = 0;
  return (draft) =>
    ({
      ...draft,
      seq: seq++,
      at: new Date(0).toISOString(),
      turnId,
    }) as AgentEvent;
}

describe("replayMessages", () => {
  it("重放出完整的一轮工具调用", () => {
    const make = eventLog("turn_1");
    const events: AgentEvent[] = [
      make({ type: "turn.start", input: "看一下 package.json", model: "m" }),
      make({ type: "step.start", step: 1 }),
      make({
        type: "assistant.message",
        text: "",
        toolCalls: [{ id: "c1", name: "read_file", arguments: '{"path":"package.json"}' }],
      }),
      make({ type: "tool.call", call: { id: "c1", name: "read_file", arguments: '{"path":"package.json"}' } }),
      make({ type: "policy.decision", callId: "c1", effect: "allow", reason: "读操作" }),
      make({ type: "tool.result", callId: "c1", name: "read_file", ok: true, output: '{"name":"x"}' }),
      make({ type: "step.start", step: 2 }),
      make({ type: "assistant.message", text: "项目名是 x", toolCalls: [] }),
      make({ type: "turn.end", reason: "completed", text: "项目名是 x" }),
    ];

    const result = replayMessages(events);
    expect(result.turns).toBe(1);
    expect(result.synthesizedToolResults).toBe(0);
    expect(result.messages).toEqual([
      { role: "user", content: "看一下 package.json" },
      {
        role: "assistant",
        content: "",
        toolCalls: [{ id: "c1", name: "read_file", arguments: '{"path":"package.json"}' }],
      },
      { role: "tool", toolCallId: "c1", name: "read_file", content: '{"name":"x"}' },
      { role: "assistant", content: "项目名是 x" },
    ]);
  });

  it("中断的轮次补齐缺失的工具结果，保持消息合法", () => {
    const make = eventLog("turn_1");
    const events: AgentEvent[] = [
      make({ type: "turn.start", input: "同时读两个文件", model: "m" }),
      make({
        type: "assistant.message",
        text: "",
        toolCalls: [
          { id: "c1", name: "read_file", arguments: "{}" },
          { id: "c2", name: "read_file", arguments: "{}" },
        ],
      }),
      make({ type: "tool.result", callId: "c1", name: "read_file", ok: true, output: "a" }),
      make({ type: "turn.end", reason: "aborted", text: "" }),
    ];

    const result = replayMessages(events);
    expect(result.synthesizedToolResults).toBe(1);
    expect(result.messages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "tool",
      "tool",
    ]);
    const synthesized = result.messages.at(-1);
    expect(synthesized).toMatchObject({ toolCallId: "c2", name: "read_file" });
    expect(synthesized?.content).toContain("中断");
  });

  it("统计多轮并保留每轮用户输入", () => {
    const make1 = eventLog("turn_1");
    const make2 = eventLog("turn_2");
    const events: AgentEvent[] = [
      make1({ type: "turn.start", input: "第一问", model: "m" }),
      make1({ type: "assistant.message", text: "第一答", toolCalls: [] }),
      make1({ type: "turn.end", reason: "completed", text: "第一答" }),
      make2({ type: "turn.start", input: "第二问", model: "m" }),
      make2({ type: "assistant.message", text: "第二答", toolCalls: [] }),
      make2({ type: "turn.end", reason: "completed", text: "第二答" }),
    ];

    const result = replayMessages(events);
    expect(result.turns).toBe(2);
    expect(result.messages).toEqual([
      { role: "user", content: "第一问" },
      { role: "assistant", content: "第一答" },
      { role: "user", content: "第二问" },
      { role: "assistant", content: "第二答" },
    ]);
  });
});
