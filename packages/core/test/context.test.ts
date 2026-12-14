import { describe, expect, it } from "vitest";
import {
  estimateMessagesTokens,
  estimateTextTokens,
  estimateToolsTokens,
  splitTurns,
  trimToBudget,
  type Message,
} from "@my-agent/core";

describe("token 估算", () => {
  it("ASCII 按 4 字符 1 token，中文按 1 字符 1 token", () => {
    expect(estimateTextTokens("")).toBe(0);
    expect(estimateTextTokens("abcd")).toBe(1);
    expect(estimateTextTokens("abcdefgh")).toBe(2);
    expect(estimateTextTokens("你好")).toBe(2);
    expect(estimateTextTokens("ab你好")).toBe(3);
  });

  it("更长的文本估算值不会更小", () => {
    const short = "hello";
    const long = `${short}${"world".repeat(20)}`;
    expect(estimateTextTokens(long)).toBeGreaterThanOrEqual(estimateTextTokens(short));
  });

  it("消息与工具 schema 都计入估算", () => {
    const messages: Message[] = [
      { role: "user", content: "读取 package.json" },
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "read_file", arguments: "{}" }] },
      { role: "tool", toolCallId: "c1", name: "read_file", content: "{}" },
    ];
    expect(estimateMessagesTokens(messages)).toBeGreaterThan(estimateTextTokens("读取 package.json"));
    expect(estimateToolsTokens([])).toBe(0);
    expect(
      estimateToolsTokens([{ name: "read_file", description: "读文件", parameters: { type: "object" } }]),
    ).toBeGreaterThan(0);
  });
});

describe("splitTurns", () => {
  it("按 user 消息切分，assistant 与 tool 跟随所属轮次", () => {
    const messages: Message[] = [
      { role: "user", content: "一" },
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "t", arguments: "{}" }] },
      { role: "tool", toolCallId: "c1", name: "t", content: "ok" },
      { role: "assistant", content: "答一" },
      { role: "user", content: "二" },
      { role: "assistant", content: "答二" },
    ];
    expect(splitTurns(messages).map((turn) => turn.length)).toEqual([4, 2]);
  });
});

describe("trimToBudget", () => {
  it("预算足够时原样返回", () => {
    const messages: Message[] = [{ role: "user", content: "你好" }];
    const result = trimToBudget(messages, 1_000);
    expect(result.dropped).toBe(0);
    expect(result.messages).toEqual(messages);
  });

  it("丢弃最旧的整轮，且不拆散 tool_calls 与 tool 结果", () => {
    const messages: Message[] = [
      { role: "user", content: "第一个问题" },
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "read_file", arguments: "{}" }] },
      { role: "tool", toolCallId: "c1", name: "read_file", content: "x".repeat(400) },
      { role: "assistant", content: "第一轮回答" },
      { role: "user", content: "第二个问题" },
      { role: "assistant", content: "第二轮回答" },
    ];

    const result = trimToBudget(messages, 40);
    expect(result.dropped).toBe(4);
    expect(result.messages).toEqual(messages.slice(4));

    for (const [index, message] of result.messages.entries()) {
      if (message.role !== "tool") continue;
      const owner = result.messages[index - 1];
      expect(owner?.role).toBe("assistant");
      expect(
        owner?.role === "assistant"
          ? owner.toolCalls?.some((call) => call.id === message.toolCallId)
          : false,
      ).toBe(true);
    }
  });

  it("即使最新一轮超出预算也保留它", () => {
    const messages: Message[] = [
      { role: "user", content: "旧问题" },
      { role: "assistant", content: "旧回答" },
      { role: "user", content: "y".repeat(2_000) },
      { role: "assistant", content: "最新回答" },
    ];
    const result = trimToBudget(messages, 10);
    expect(result.messages).toEqual(messages.slice(2));
    expect(result.dropped).toBe(2);
  });
});
