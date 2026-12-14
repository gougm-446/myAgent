import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ToolDefinition, ToolResult } from "@my-agent/core";
import { formatDiff } from "./diff.js";
import { describeError, resolveInside } from "./paths.js";

const MAX_CONTENT_BYTES = 1024 * 1024;

type ParsedArgs =
  | { ok: true; path: string; content: string }
  | { ok: false; error: string };

export const writeFileTool: ToolDefinition = {
  name: "write_file",
  description: "创建或覆盖工作区内的文本文件，审批时会展示 diff。",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "相对工作区根目录的文件路径" },
      content: { type: "string", description: "文件的完整新内容" },
    },
    required: ["path", "content"],
    additionalProperties: false,
  },
  permission: "write",
  scopes: (args) => {
    const parsed = parseArgs(args);
    return parsed.ok ? [parsed.path] : [];
  },
  async preview(args, context) {
    const parsed = parseArgs(args);
    if (!parsed.ok) return `无法预览：${parsed.error}`;
    try {
      const absolute = resolveInside(context.cwd, parsed.path);
      const before = await readIfExists(absolute);
      return `写入 ${parsed.path}\n${formatDiff(parsed.path, before, parsed.content)}`;
    } catch (error) {
      return `无法预览：${describeError(error)}`;
    }
  },
  async execute(args, context): Promise<ToolResult> {
    const parsed = parseArgs(args);
    if (!parsed.ok) return { ok: false, output: parsed.error };
    const bytes = Buffer.byteLength(parsed.content, "utf8");
    if (bytes > MAX_CONTENT_BYTES) {
      return { ok: false, output: `内容过大：${bytes} 字节，上限 ${MAX_CONTENT_BYTES} 字节` };
    }
    try {
      const absolute = resolveInside(context.cwd, parsed.path);
      await mkdir(path.dirname(absolute), { recursive: true });
      await writeFile(absolute, parsed.content, "utf8");
      return { ok: true, output: `已写入 ${parsed.path}（${bytes} 字节）` };
    } catch (error) {
      return { ok: false, output: describeError(error) };
    }
  },
};

function parseArgs(args: unknown): ParsedArgs {
  if (typeof args !== "object" || args === null) return { ok: false, error: "参数必须是对象" };
  const raw = args as { path?: unknown; content?: unknown };
  if (typeof raw.path !== "string" || raw.path === "") {
    return { ok: false, error: "缺少参数 path" };
  }
  if (typeof raw.content !== "string") {
    return { ok: false, error: "缺少参数 content" };
  }
  return { ok: true, path: raw.path, content: raw.content };
}

async function readIfExists(absolute: string): Promise<string> {
  try {
    return await readFile(absolute, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}
