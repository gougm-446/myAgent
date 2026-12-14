import type { JsonSchema, ToolCall, Usage } from "./types.js";

export interface ToolSpec {
  name: string;
  description: string;
  parameters: JsonSchema;
}

export type Message =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: ToolCall[] }
  | { role: "tool"; toolCallId: string; name: string; content: string };

export type ModelDelta =
  | { type: "text.delta"; text: string }
  | { type: "done"; content: string; toolCalls: ToolCall[]; usage?: Usage };

export interface ModelRequest {
  model: string;
  system: string;
  messages: Message[];
  tools: ToolSpec[];
  signal?: AbortSignal;
}

/**
 * 模型适配层唯一契约。换厂商只换实现，不动 Agent 循环。
 */
export interface ModelProvider {
  readonly id: string;
  stream(request: ModelRequest): AsyncIterable<ModelDelta>;
}
