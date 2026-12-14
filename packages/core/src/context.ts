import type { Message, ToolSpec } from "./provider.js";

/**
 * 粗略 token 估算：ASCII 约 4 字符 1 token，非 ASCII 按 1 字符 1 token。
 * 目标是在本地判断是否接近窗口，不追求与厂商计费一致。
 */
export function estimateTextTokens(text: string): number {
  let ascii = 0;
  let wide = 0;
  for (const char of text) {
    if (char.codePointAt(0) !== undefined && char.codePointAt(0)! < 128) ascii += 1;
    else wide += 1;
  }
  return Math.ceil(ascii / 4) + wide;
}

export function estimateMessagesTokens(messages: Message[]): number {
  let total = 0;
  for (const message of messages) {
    total += 4;
    total += estimateTextTokens(message.content);
    if (message.role === "tool") {
      total += estimateTextTokens(message.name);
      continue;
    }
    for (const call of message.role === "assistant" ? message.toolCalls ?? [] : []) {
      total += estimateTextTokens(call.name) + estimateTextTokens(call.arguments);
    }
  }
  return total;
}

export function estimateToolsTokens(tools: ToolSpec[]): number {
  return tools.length === 0 ? 0 : estimateTextTokens(JSON.stringify(tools));
}

export interface TrimResult {
  messages: Message[];
  dropped: number;
}

/**
 * 按“轮”裁剪上下文：从最新一轮往前保留，丢掉更早的整轮。
 * 按轮而不是按条，避免把 assistant 的 tool_calls 和对应的 tool 结果拆开。
 */
export function trimToBudget(messages: Message[], budgetTokens: number): TrimResult {
  if (messages.length === 0) return { messages, dropped: 0 };
  if (estimateMessagesTokens(messages) <= budgetTokens) return { messages, dropped: 0 };

  const turns = splitTurns(messages);
  const kept: Message[][] = [];
  let used = 0;
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const turn = turns[index];
    if (turn === undefined) continue;
    const cost = estimateMessagesTokens(turn);
    if (kept.length === 0 || used + cost <= budgetTokens) {
      kept.unshift(turn);
      used += cost;
      continue;
    }
    break;
  }

  const trimmed = kept.flat();
  return { messages: trimmed, dropped: messages.length - trimmed.length };
}

export function splitTurns(messages: Message[]): Message[][] {
  const turns: Message[][] = [];
  let current: Message[] | undefined;
  for (const message of messages) {
    if (message.role === "user" || current === undefined) {
      if (current !== undefined) turns.push(current);
      current = [message];
      continue;
    }
    current.push(message);
  }
  if (current !== undefined) turns.push(current);
  return turns;
}
