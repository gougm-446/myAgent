import type {
  Message,
  ModelDelta,
  ModelProvider,
  ModelRequest,
  ToolCall,
  Usage,
} from "@my-agent/core";
import { parseSSE } from "./sse.js";

export interface ChatCompletionsProviderOptions {
  baseUrl: string;
  apiKey?: string;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
}

interface ChatChunk {
  choices?: Array<{
    delta?: {
      content?: string | null;
      tool_calls?: Array<{
        index?: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
    finish_reason?: string | null;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

/**
 * OpenAI Chat Completions 适配器，兼容大多数自建网关。
 */
export class ChatCompletionsProvider implements ModelProvider {
  readonly id = "openai-chat";
  private readonly endpoint: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: ChatCompletionsProviderOptions) {
    this.endpoint = `${options.baseUrl.replace(/\/+$/, "")}/chat/completions`;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async *stream(request: ModelRequest): AsyncIterable<ModelDelta> {
    const body = {
      model: request.model,
      messages: [
        { role: "system", content: request.system },
        ...request.messages.map(toChatMessage),
      ],
      tools: request.tools.map((tool) => ({
        type: "function",
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        },
      })),
      stream: true,
      stream_options: { include_usage: true },
    };

    const response = await this.fetchImpl(this.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        ...(this.options.apiKey === undefined
          ? {}
          : { Authorization: `Bearer ${this.options.apiKey}` }),
        ...this.options.headers,
      },
      body: JSON.stringify(body),
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    });

    if (!response.ok || response.body === null) {
      throw new Error(`模型请求失败 ${response.status}: ${await safeText(response)}`);
    }

    const calls = new Map<number, ToolCall>();
    let text = "";
    let usage: Usage | undefined;

    for await (const sse of parseSSE(response.body)) {
      if (sse.data === "[DONE]") break;
      let chunk: ChatChunk;
      try {
        chunk = JSON.parse(sse.data) as ChatChunk;
      } catch {
        continue;
      }
      if (chunk.usage) {
        usage = {
          inputTokens: chunk.usage.prompt_tokens ?? 0,
          outputTokens: chunk.usage.completion_tokens ?? 0,
        };
      }
      const delta = chunk.choices?.[0]?.delta;
      if (!delta) continue;
      if (typeof delta.content === "string" && delta.content !== "") {
        text += delta.content;
        yield { type: "text.delta", text: delta.content };
      }
      for (const part of delta.tool_calls ?? []) {
        const index = part.index ?? calls.size;
        const existing = calls.get(index) ?? { id: "", name: "", arguments: "" };
        if (part.id !== undefined) existing.id = part.id;
        if (part.function?.name !== undefined) existing.name = part.function.name;
        if (part.function?.arguments !== undefined) existing.arguments += part.function.arguments;
        calls.set(index, existing);
      }
    }

    yield {
      type: "done",
      content: text,
      toolCalls: [...calls.entries()]
        .sort(([a], [b]) => a - b)
        .map(([, call], index) => ({
          ...call,
          id: call.id === "" ? `call_${index}` : call.id,
        })),
      ...(usage === undefined ? {} : { usage }),
    };
  }
}

function toChatMessage(message: Message): unknown {
  if (message.role === "user") return { role: "user", content: message.content };
  if (message.role === "tool") {
    return { role: "tool", tool_call_id: message.toolCallId, content: message.content };
  }
  return {
    role: "assistant",
    content: message.content === "" ? null : message.content,
    ...(message.toolCalls === undefined
      ? {}
      : {
          tool_calls: message.toolCalls.map((call) => ({
            id: call.id,
            type: "function",
            function: { name: call.name, arguments: call.arguments },
          })),
        }),
  };
}

async function safeText(response: Response): Promise<string> {
  try {
    return (await response.text()).slice(0, 500);
  } catch {
    return "<响应体不可读>";
  }
}
