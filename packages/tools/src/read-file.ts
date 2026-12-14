import { readFile, stat } from "node:fs/promises";
import type { ToolDefinition, ToolResult } from "@my-agent/core";
import { describeError, readPathArg, resolveInside } from "./paths.js";

const DEFAULT_MAX_BYTES = 64 * 1024;
const HARD_MAX_BYTES = 256 * 1024;

export const readFileTool: ToolDefinition = {
  name: "read_file",
  description: "读取工作区内一个文本文件的完整内容，超出上限会截断。",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "相对工作区根目录的文件路径" },
      maxBytes: { type: "number", description: "最多读取字节数，默认 65536" },
    },
    required: ["path"],
    additionalProperties: false,
  },
  permission: "read",
  scopes: (args) => [readPathArg(args)],
  async execute(args, context): Promise<ToolResult> {
    const pathArg = (args as { path?: unknown }).path;
    if (typeof pathArg !== "string" || pathArg === "") {
      return { ok: false, output: "缺少参数 path" };
    }
    const requested = (args as { maxBytes?: unknown }).maxBytes;
    const maxBytes =
      typeof requested === "number" && requested > 0
        ? Math.min(requested, HARD_MAX_BYTES)
        : DEFAULT_MAX_BYTES;
    try {
      const absolute = resolveInside(context.cwd, pathArg);
      const info = await stat(absolute);
      if (!info.isFile()) return { ok: false, output: `不是文件：${pathArg}` };
      const buffer = await readFile(absolute);
      const slice = buffer.subarray(0, maxBytes);
      const text = slice.toString("utf8");
      return {
        ok: true,
        output:
          buffer.byteLength > slice.byteLength
            ? `${text}\n…（文件共 ${buffer.byteLength} 字节，仅展示前 ${slice.byteLength} 字节）`
            : text,
      };
    } catch (error) {
      return { ok: false, output: describeError(error) };
    }
  },
};
