import type { Message, ModelDelta, ModelProvider, ModelRequest, ToolCall } from "@my-agent/core";

export interface MockStep {
  text?: string;
  toolCalls?: ToolCall[];
}

/**
 * 离线演示与单测用的脚本化 provider。
 */
export class MockProvider implements ModelProvider {
  readonly id = "mock";
  private readonly script: MockStep[];

  constructor(script: MockStep[] = []) {
    this.script = [...script];
  }

  async *stream(request: ModelRequest): AsyncIterable<ModelDelta> {
    const step = this.script.shift() ?? { text: summarize(request.messages) };
    const text = step.text ?? "";
    for (const chunk of chunks(text)) {
      yield { type: "text.delta", text: chunk };
    }
    yield { type: "done", content: text, toolCalls: step.toolCalls ?? [] };
  }
}

function summarize(messages: Message[]): string {
  const lastTool = [...messages].reverse().find((message) => message.role === "tool");
  if (lastTool) {
    const firstLine = lastTool.content.split("\n")[0] ?? "";
    return `工具 ${lastTool.name} 返回：${firstLine.slice(0, 120)}`;
  }
  return "（mock）已收到请求，脚本里没有更多步骤。";
}

function chunks(text: string): string[] {
  if (text === "") return [];
  const result: string[] = [];
  for (let index = 0; index < text.length; index += 8) {
    result.push(text.slice(index, index + 8));
  }
  return result;
}
