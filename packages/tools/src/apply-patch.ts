import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ToolDefinition, ToolResult } from "@my-agent/core";
import { formatDiff } from "./diff.js";
import { describeError, resolveInside } from "./paths.js";

const MAX_FILES = 20;
const MAX_EDITS_PER_FILE = 200;

interface Edit {
  oldText: string;
  newText: string;
}

interface FileChange {
  path: string;
  edits: Edit[];
}

interface PlannedFile {
  path: string;
  absolute: string;
  before: string;
  after: string;
}

type PlanResult =
  | { ok: true; files: PlannedFile[] }
  | { ok: false; error: string };

export const applyPatchTool: ToolDefinition = {
  name: "apply_patch",
  description:
    "对工作区内已有文件做精确文本替换，可一次改多个文件；oldText 必须在文件中唯一匹配。新建文件请用 write_file。",
  parameters: {
    type: "object",
    properties: {
      changes: {
        type: "array",
        description: "要修改的文件与替换列表",
        items: {
          type: "object",
          properties: {
            path: { type: "string", description: "相对工作区根目录的文件路径" },
            edits: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  oldText: { type: "string", description: "要被替换的原文，必须唯一匹配" },
                  newText: { type: "string", description: "替换后的文本" },
                },
                required: ["oldText", "newText"],
                additionalProperties: false,
              },
            },
          },
          required: ["path", "edits"],
          additionalProperties: false,
        },
      },
    },
    required: ["changes"],
    additionalProperties: false,
  },
  permission: "write",
  scopes: (args) => {
    const parsed = parseArgs(args);
    return parsed.ok ? parsed.changes.map((change) => change.path) : [];
  },
  async preview(args, context) {
    const plan = await planChanges(args, context.cwd);
    if (!plan.ok) return `无法预览：${plan.error}`;
    return plan.files
      .map((file) => `修改 ${file.path}\n${formatDiff(file.path, file.before, file.after)}`)
      .join("\n\n");
  },
  async execute(args, context): Promise<ToolResult> {
    const plan = await planChanges(args, context.cwd);
    if (!plan.ok) return { ok: false, output: plan.error };
    try {
      for (const file of plan.files) {
        await mkdir(path.dirname(file.absolute), { recursive: true });
        await writeFile(file.absolute, file.after, "utf8");
      }
      return {
        ok: true,
        output: `已修改 ${plan.files.length} 个文件：${plan.files.map((file) => file.path).join("、")}`,
      };
    } catch (error) {
      return { ok: false, output: `写入失败：${describeError(error)}` };
    }
  },
};

async function planChanges(args: unknown, cwd: string): Promise<PlanResult> {
  const parsed = parseArgs(args);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const files: PlannedFile[] = [];
  for (const change of parsed.changes) {
    let absolute: string;
    try {
      absolute = resolveInside(cwd, change.path);
    } catch (error) {
      return { ok: false, error: describeError(error) };
    }
    let before: string;
    try {
      before = await readFile(absolute, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return {
          ok: false,
          error: `文件不存在：${change.path}（新建文件请用 write_file）`,
        };
      }
      return { ok: false, error: describeError(error) };
    }
    const applied = applyEdits(before, change.edits, change.path);
    if (!applied.ok) return applied;
    files.push({ path: change.path, absolute, before, after: applied.text });
  }
  return { ok: true, files };
}

function applyEdits(
  text: string,
  edits: Edit[],
  file: string,
): { ok: true; text: string } | { ok: false; error: string } {
  let current = text;
  for (const [index, edit] of edits.entries()) {
    const first = current.indexOf(edit.oldText);
    if (first === -1) {
      return { ok: false, error: `${file} 第 ${index + 1} 处替换没有匹配到 oldText` };
    }
    const second = current.indexOf(edit.oldText, first + edit.oldText.length);
    if (second !== -1) {
      return {
        ok: false,
        error: `${file} 第 ${index + 1} 处 oldText 匹配到多处，请提供更多上下文`,
      };
    }
    current =
      current.slice(0, first) + edit.newText + current.slice(first + edit.oldText.length);
  }
  return { ok: true, text: current };
}

function parseArgs(
  args: unknown,
): { ok: true; changes: FileChange[] } | { ok: false; error: string } {
  if (typeof args !== "object" || args === null) return { ok: false, error: "参数必须是对象" };
  const raw = args as { changes?: unknown };
  if (!Array.isArray(raw.changes) || raw.changes.length === 0) {
    return { ok: false, error: "changes 必须是非空数组" };
  }
  if (raw.changes.length > MAX_FILES) {
    return { ok: false, error: `一次最多修改 ${MAX_FILES} 个文件` };
  }
  const changes: FileChange[] = [];
  const seen = new Set<string>();
  for (const [index, rawChange] of raw.changes.entries()) {
    if (typeof rawChange !== "object" || rawChange === null) {
      return { ok: false, error: `changes[${index}] 必须是对象` };
    }
    const change = rawChange as { path?: unknown; edits?: unknown };
    if (typeof change.path !== "string" || change.path === "") {
      return { ok: false, error: `changes[${index}].path 必须是非空字符串` };
    }
    if (seen.has(change.path)) {
      return { ok: false, error: `同一个文件出现多次：${change.path}` };
    }
    seen.add(change.path);
    if (!Array.isArray(change.edits) || change.edits.length === 0) {
      return { ok: false, error: `${change.path} 的 edits 必须是非空数组` };
    }
    if (change.edits.length > MAX_EDITS_PER_FILE) {
      return { ok: false, error: `${change.path} 一次最多 ${MAX_EDITS_PER_FILE} 处替换` };
    }
    const edits: Edit[] = [];
    for (const [editIndex, rawEdit] of change.edits.entries()) {
      if (typeof rawEdit !== "object" || rawEdit === null) {
        return { ok: false, error: `${change.path} 的 edits[${editIndex}] 必须是对象` };
      }
      const edit = rawEdit as { oldText?: unknown; newText?: unknown };
      if (typeof edit.oldText !== "string" || edit.oldText === "") {
        return { ok: false, error: `${change.path} 的 edits[${editIndex}].oldText 必须是非空字符串` };
      }
      if (typeof edit.newText !== "string") {
        return { ok: false, error: `${change.path} 的 edits[${editIndex}].newText 必须是字符串` };
      }
      edits.push({ oldText: edit.oldText, newText: edit.newText });
    }
    changes.push({ path: change.path, edits });
  }
  return { ok: true, changes };
}
