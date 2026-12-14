import type { PolicyEffect, ToolCall } from "./types.js";

export type TurnId = string;

export type TurnEndReason = "completed" | "max_steps" | "aborted" | "error";

interface EventBase {
  seq: number;
  at: string;
  turnId: TurnId;
}

/**
 * 一次 turn 的全部状态变化都记录为事件。会话恢复就是重放事件。
 */
export type AgentEvent =
  | (EventBase & { type: "turn.start"; input: string; model: string })
  | (EventBase & { type: "step.start"; step: number })
  | (EventBase & { type: "model.delta"; text: string })
  | (EventBase & { type: "assistant.message"; text: string; toolCalls: ToolCall[] })
  | (EventBase & { type: "tool.call"; call: ToolCall })
  | (EventBase & { type: "policy.decision"; callId: string; effect: PolicyEffect; reason: string })
  | (EventBase & { type: "tool.result"; callId: string; name: string; ok: boolean; output: string })
  | (EventBase & {
      type: "context.trim";
      droppedMessages: number;
      keptMessages: number;
      estimatedTokens: number;
      budgetTokens: number;
    })
  | (EventBase & {
      type: "context.summary";
      droppedMessages: number;
      summary: string;
      estimatedTokens: number;
      budgetTokens: number;
    })
  | (EventBase & { type: "agent.pre_step"; step: number; note: string })
  | (EventBase & { type: "turn.end"; reason: TurnEndReason; text: string; error?: string });

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export type AgentEventDraft = DistributiveOmit<AgentEvent, "seq" | "at" | "turnId">;
