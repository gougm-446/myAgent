import { describe, expect, it } from "vitest";
import type { ModelRequest } from "@my-agent/core";
import { ResponsesProvider } from "@my-agent/providers";

const sse = [
  'event: response.created\ndata: {"type":"response.created","response":{"id":"resp_1"}}',
  'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"Hi "}',
  'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"there"}',
  'event: response.output_item.added\ndata: {"type":"response.output_item.added","item":{"id":"fc_1","type":"function_call","call_id":"call_1","name":"read_file","arguments":""}}',
  'event: response.function_call_arguments.delta\ndata: {"type":"response.function_call_arguments.delta","item_id":"fc_1","delta":"{\\"path\\":"}',
  'event: response.function_call_arguments.delta\ndata: {"type":"response.function_call_arguments.delta","item_id":"fc_1","delta":"\\"a.txt\\"}"}',
  'event: response.completed\ndata: {"type":"response.completed","response":{"usage":{"input_tokens":20,"output_tokens":7}}}',
].join("\n\n") + "\n\n";

function request(): ModelRequest {
  return {
    model: "test-model",
    system: "你是测试助手",
    messages: [
      { role: "user", content: "读文件" },
      {
        role: "assistant",
        content: "",
        toolCalls: [{ id: "call_0", name: "read_file", arguments: '{"path":"b.txt"}' }],
      },
      { role: "tool", toolCallId: "call_0", name: "read_file", content: "hello" },
    ],
    tools: [{ name: "read_file", description: "读文件", parameters: { type: "object" } }],
  };
}

describe("ResponsesProvider", () => {
  it("把 SSE 事件映射成文本增量、工具调用和用量", async () => {
    const captured: { url: string; init: RequestInit }[] = [];
    const provider = new ResponsesProvider({
      baseUrl: "http://localhost:9999/v1/",
      apiKey: "test-key",
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        captured.push({ url: String(url), init: init ?? {} });
        return new Response(sse, {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        });
      }) as typeof fetch,
    });

    const deltas = [];
    for await (const delta of provider.stream(request())) deltas.push(delta);

    expect(deltas).toEqual([
      { type: "text.delta", text: "Hi " },
      { type: "text.delta", text: "there" },
      {
        type: "done",
        content: "Hi there",
        toolCalls: [{ id: "call_1", name: "read_file", arguments: '{"path":"a.txt"}' }],
        usage: { inputTokens: 20, outputTokens: 7 },
      },
    ]);

    expect(captured[0]?.url).toBe("http://localhost:9999/v1/responses");
    const headers = captured[0]?.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer test-key");

    const body = JSON.parse(String(captured[0]?.init.body)) as {
      model: string;
      instructions: string;
      input: Array<{ type: string }>;
      tools: Array<{ name: string }>;
    };
    expect(body.model).toBe("test-model");
    expect(body.instructions).toBe("你是测试助手");
    expect(body.input.map((item) => item.type)).toEqual([
      "message",
      "function_call",
      "function_call_output",
    ]);
    expect(body.tools[0]?.name).toBe("read_file");
  });

  it("非 2xx 响应直接报错", async () => {
    const provider = new ResponsesProvider({
      baseUrl: "http://localhost:9999/v1",
      fetchImpl: (async () => new Response("boom", { status: 500 })) as typeof fetch,
    });
    await expect(async () => {
      for await (const _delta of provider.stream(request())) {
        // 不应产生任何增量
      }
    }).rejects.toThrow("模型请求失败 500");
  });
});
