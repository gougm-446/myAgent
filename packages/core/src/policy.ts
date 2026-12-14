import path from "node:path";
import type { ToolDefinition } from "./tool.js";
import type { PolicyEffect } from "./types.js";

export interface PolicyRequest {
  tool: ToolDefinition;
  args: unknown;
  cwd: string;
  scopes: string[];
}

export interface PolicyDecision {
  effect: PolicyEffect;
  reason: string;
}

export interface Policy {
  decide(request: PolicyRequest): Promise<PolicyDecision> | PolicyDecision;
}

export interface DefaultPolicyOptions {
  /** 允许访问的工作区根目录，越界一律拒绝。 */
  root: string;
  allowWrite?: boolean;
  allowExecute?: boolean;
}

export function isPathInside(root: string, target: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

/**
 * 默认策略：读自动、写需批准、命令需批准，且所有路径必须落在工作区内。
 * 裁决由程序执行，不依赖提示词。
 */
export function createDefaultPolicy(options: DefaultPolicyOptions): Policy {
  const root = path.resolve(options.root);
  return {
    decide({ tool, scopes, cwd }) {
      if (tool.permission === "read") {
        for (const scope of scopes) {
          const absolute = path.isAbsolute(scope) ? scope : path.resolve(cwd, scope);
          if (!isPathInside(root, absolute)) {
            return {
              effect: "deny",
              reason: `${absolute} 超出工作区 ${root}`,
            };
          }
        }
        return { effect: "allow", reason: "读取工作区内文件" };
      }
      if (tool.permission === "write" && options.allowWrite) {
        return { effect: "allow", reason: "本次运行已允许写入" };
      }
      if (tool.permission === "execute" && options.allowExecute) {
        return { effect: "allow", reason: "本次运行已允许执行命令" };
      }
      return {
        effect: "deny",
        reason: `${tool.permission} 类工具默认需要人工批准`,
      };
    },
  };
}

export function createPermissivePolicy(): Policy {
  return { decide: () => ({ effect: "allow", reason: "测试策略放行" }) };
}
