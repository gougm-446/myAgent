import type {
  Message,
  ModelDelta,
  ModelProvider,
  ModelRequest,
  ToolCall,
  Usage,
} from "@my-agent/core";
import { parseSSE } from "./sse.js";

export interface ResponsesProviderOptions {
  baseUrl: string;
  apiKey?: string;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
}

interface ResponseStreamEvent {
  type: string;
  delta?: string;
  arguments?: string;
  item_id?: string;
  item?: {
    id?: string;
    type?: string;
    call_id?: string;
    name?: string;
    arguments?: string;
  };
  response?: {
    usage?: { input_tokens?: number; output_tokens?: number };
    error?: { message?: string } | null;
    incomplete_details?: { reason?: string } | null;
  };
}

/**
 * OpenAI Responses API 适配器（也覆盖 JoyCode 桌面的本地路由）。
 */
export class ResponsesProvider implements ModelProvider {
  readonly id = "openai-responses";
  private readonly endpoint: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: ResponsesProviderOptions) {
    this.endpoint = `${options.baseUrl.replace(/\/+$/, "")}/responses`;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async *stream(request: ModelRequest): AsyncIterable<ModelDelta> {
    const body = {
      model: request.model,
      instructions: request.system,
      input: toResponsesInput(request.messages),
      tools: request.tools.map((tool) => ({
        type: "function",
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      })),
      stream: true,
      store: false,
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

    const calls = new Map<string, ToolCall>();
    let text = "";
    let usage: Usage | undefined;

    for await (const sse of parseSSE(response.body)) {
      if (sse.data === "[DONE]") continue;
      let event: ResponseStreamEvent;
      try {
        event = JSON.parse(sse.data) as ResponseStreamEvent;
      } catch {
        continue;
      }

      switch (event.type) {
        case "response.output_text.delta": {
          if (typeof event.delta !== "string") break;
          text += event.delta;
          yield { type: "text.delta", text: event.delta };
          break;
        }
        case "response.output_item.added": {
          const item = event.item;
          if (item?.type !== "function_call") break;
          const call: ToolCall = {
            id: item.call_id ?? item.id ?? "",
            name: item.name ?? "",
            arguments: item.arguments ?? "",
          };
          calls.set(item.id ?? call.id, call);
          break;
        }
        case "response.function_call_arguments.delta": {
          const call = event.item_id === undefined ? undefined : calls.get(event.item_id);
          if (call && typeof event.delta === "string") call.arguments += event.delta;
          break;
        }
        case "response.function_call_arguments.done": {
          const call = event.item_id === undefined ? undefined : calls.get(event.item_id);
          if (call && typeof event.arguments === "string") call.arguments = event.arguments;
          break;
        }
        case "response.output_item.done": {
          const item = event.item;
          if (item?.type !== "function_call" || item.id === undefined) break;
          const call = calls.get(item.id);
          if (!call) break;
          call.id = item.call_id ?? call.id;
          call.name = item.name ?? call.name;
          call.arguments = item.arguments ?? call.arguments;
          break;
        }
        case "response.completed": {
          const reported = event.response?.usage;
          if (reported) {
            usage = {
              inputTokens: reported.input_tokens ?? 0,
              outputTokens: reported.output_tokens ?? 0,
            };
          }
          yield {
            type: "done",
            content: text,
            toolCalls: [...calls.values()],
            ...(usage === undefined ? {} : { usage }),
          };
          return;
        }
        case "response.incomplete": {
          const reason = event.response?.incomplete_details?.reason ?? "unknown";
          throw new Error(`模型输出未完成：${reason}`);
        }
        case "response.failed": {
          throw new Error(event.response?.error?.message ?? "模型请求失败");
        }
        default:
          break;
      }
    }

    throw new Error("模型流在 response.completed 之前结束");
  }
}

function toResponsesInput(messages: Message[]): unknown[] {
  const items: unknown[] = [];
  for (const message of messages) {
    if (message.role === "user") {
      items.push({
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: message.content }],
      });
      continue;
    }
    if (message.role === "assistant") {
      if (message.content !== "") {
        items.push({
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: message.content }],
        });
      }
      for (const call of message.toolCalls ?? []) {
        items.push({
          type: "function_call",
          call_id: call.id,
          name: call.name,
          arguments: call.arguments,
        });
      }
      continue;
    }
    items.push({
      type: "function_call_output",
      call_id: message.toolCallId,
      output: message.content,
    });
  }
  return items;
}

async function safeText(response: Response): Promise<string> {
  try {
    return (await response.text()).slice(0, 500);
  } catch {
    return "<响应体不可读>";
  }
}
