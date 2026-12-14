export { describeError, readPathArg, resolveInside } from "./paths.js";
export { formatDiff } from "./diff.js";
export { readFileTool } from "./read-file.js";
export { listDirectoryTool } from "./list-directory.js";
export { writeFileTool } from "./write-file.js";
export { applyPatchTool } from "./apply-patch.js";
export { createRunCommandTool, type RunCommandOptions } from "./run-command.js";

import type { ToolDefinition } from "@my-agent/core";
import { applyPatchTool } from "./apply-patch.js";
import { listDirectoryTool } from "./list-directory.js";
import { readFileTool } from "./read-file.js";
import { createRunCommandTool } from "./run-command.js";
import { writeFileTool } from "./write-file.js";

/** 只读工具集，可用于审查类 Agent。 */
export const readOnlyTools = [readFileTool, listDirectoryTool];

export interface CodingToolsOptions {
  /** run_command 的命令前缀白名单，空数组表示禁止执行。 */
  allowCommands?: string[];
}

/** 读写 + 受控命令，Coding Agent 使用。 */
export function createCodingTools(options: CodingToolsOptions = {}): ToolDefinition[] {
  return [
    ...readOnlyTools,
    writeFileTool,
    applyPatchTool,
    createRunCommandTool({ allowPrefixes: options.allowCommands ?? [] }),
  ];
}
