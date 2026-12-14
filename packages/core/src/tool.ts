import type { ToolSpec } from "./provider.js";
import type { JsonSchema } from "./types.js";

export type ToolPermission = "read" | "write" | "execute";

export interface ToolContext {
  cwd: string;
  signal?: AbortSignal;
}

export interface ToolResult {
  ok: boolean;
  output: string;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: JsonSchema;
  permission: ToolPermission;
  /**
   * 工具自己声明本次调用会触碰哪些路径，供权限层裁决。
   * 权限判断不写在工具实现里。
   */
  scopes?(args: unknown): string[];
  /**
   * 执行前给审批人看的预览，例如 diff 或完整命令。
   * 只负责展示，不参与权限判断。
   */
  preview?(args: unknown, context: ToolContext): Promise<string> | string;
  execute(args: unknown, context: ToolContext): Promise<ToolResult> | ToolResult;
}

export interface ToolRegistry {
  list(): ToolDefinition[];
  get(name: string): ToolDefinition | undefined;
}

export function createToolRegistry(tools: ToolDefinition[]): ToolRegistry {
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  return {
    list: () => [...byName.values()],
    get: (name) => byName.get(name),
  };
}

export function toToolSpec(tool: ToolDefinition): ToolSpec {
  return {
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
  };
}
