import { readdir } from "node:fs/promises";
import path from "node:path";
import type { ToolDefinition, ToolResult } from "@my-agent/core";
import { describeError, readPathArg, resolveInside } from "./paths.js";

const IGNORED = new Set(["node_modules", ".git", "dist", ".my-agent"]);
const MAX_ENTRIES = 300;

export const listDirectoryTool: ToolDefinition = {
  name: "list_directory",
  description: "列出工作区内某个目录的文件与子目录，默认只看一层。",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "相对工作区根目录的目录路径，默认 ." },
      depth: { type: "number", description: "递归层数，0 到 2，默认 1" },
    },
    additionalProperties: false,
  },
  permission: "read",
  scopes: (args) => [readPathArg(args)],
  async execute(args, context): Promise<ToolResult> {
    const requestedDepth = (args as { depth?: unknown }).depth;
    const depth =
      typeof requestedDepth === "number" ? Math.max(0, Math.min(2, Math.floor(requestedDepth))) : 1;
    const root = context.cwd;
    const relative = readPathArg(args);
    const entries: string[] = [];
    try {
      const absolute = resolveInside(root, relative);
      await walk(absolute, "", depth, entries);
      if (entries.length === 0) return { ok: true, output: "（空目录）" };
      return { ok: true, output: [...entries].sort().join("\n") };
    } catch (error) {
      return { ok: false, output: describeError(error) };
    }
  },
};

async function walk(
  absolute: string,
  prefix: string,
  depth: number,
  entries: string[],
): Promise<void> {
  if (entries.length >= MAX_ENTRIES) return;
  const children = await readdir(absolute, { withFileTypes: true });
  for (const child of children) {
    if (entries.length >= MAX_ENTRIES) return;
    if (IGNORED.has(child.name)) continue;
    const display = prefix === "" ? child.name : `${prefix}/${child.name}`;
    if (child.isDirectory()) {
      entries.push(`${display}/`);
      if (depth > 0) await walk(path.join(absolute, child.name), display, depth - 1, entries);
    } else {
      entries.push(display);
    }
  }
}
