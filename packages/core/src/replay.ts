import type { AgentEvent } from "./events.js";
import type { Message } from "./provider.js";

export interface ReplayResult {
  messages: Message[];
  turns: number;
  synthesizedToolResults: number;
}

/**
 * 从事件日志重建可继续对话的消息序列。
 * 中断的轮次如果缺工具结果，会补一条显式说明，保证 tool_calls 与 tool 消息成对。
 */
export function replayMessages(events: AgentEvent[]): ReplayResult {
  const messages: Message[] = [];
  const pending = new Map<string, string>();
  let turns = 0;
  let synthesized = 0;

  const flushPending = (): void => {
    for (const [callId, name] of pending) {
      messages.push({
        role: "tool",
        toolCallId: callId,
        name,
        content: "（上一轮中断，该工具没有返回结果）",
      });
      synthesized += 1;
    }
    pending.clear();
  };

  for (const event of events) {
    switch (event.type) {
      case "turn.start":
        flushPending();
        turns += 1;
        messages.push({ role: "user", content: event.input });
        break;
      case "assistant.message":
        flushPending();
        messages.push(
          event.toolCalls.length > 0
            ? { role: "assistant", content: event.text, toolCalls: event.toolCalls }
            : { role: "assistant", content: event.text },
        );
        for (const call of event.toolCalls) pending.set(call.id, call.name);
        break;
      case "tool.result":
        if (pending.delete(event.callId)) {
          messages.push({
            role: "tool",
            toolCallId: event.callId,
            name: event.name,
            content: event.output,
          });
        }
        break;
      case "turn.end":
        flushPending();
        break;
      default:
        break;
    }
  }
  flushPending();

  return { messages, turns, synthesizedToolResults: synthesized };
}
