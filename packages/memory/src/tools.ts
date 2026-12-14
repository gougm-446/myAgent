import type { ToolDefinition, ToolResult } from "@my-agent/core";
import type { MemoryScope, MemoryStore } from "./store.js";

export function createMemoryTools(store: MemoryStore): ToolDefinition[] {
  return [
    {
      name: "memory_search",
      description: "检索长期记忆（用户偏好与项目约定）。query 用简短关键词，不要传整句话。",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "检索关键词，例如“包管理器”" },
          limit: { type: "number", description: "最多返回几条，默认 5" },
        },
        required: ["query"],
        additionalProperties: false,
      },
      permission: "read",
      scopes: () => [],
      async execute(args): Promise<ToolResult> {
        const parsed = parseSearchArgs(args);
        if (!parsed.ok) return { ok: false, output: parsed.error };
        await store.load();
        const entries = store.search(parsed.query, parsed.limit);
        if (entries.length === 0) return { ok: true, output: "没有匹配的长期记忆。" };
        return {
          ok: true,
          output: entries
            .map((entry) => `[${entry.scope}] ${entry.title}\n${entry.content}`)
            .join("\n\n"),
        };
      },
    },
    {
      name: "memory_upsert",
      description:
        "新增或更新一条长期记忆。scope=user 存用户偏好（跨项目），scope=project 存当前项目约定。",
      parameters: {
        type: "object",
        properties: {
          scope: { type: "string", enum: ["user", "project"], description: "记忆作用域" },
          title: { type: "string", description: "短标题，例如“包管理器”" },
          content: { type: "string", description: "要记住的内容" },
        },
        required: ["scope", "title", "content"],
        additionalProperties: false,
      },
      permission: "write",
      scopes: () => [],
      preview(args) {
        const parsed = parseUpsertArgs(args);
        if (!parsed.ok) return `无法预览：${parsed.error}`;
        return `写入长期记忆 [${parsed.scope}] ${parsed.title}\n${parsed.content}`;
      },
      async execute(args): Promise<ToolResult> {
        const parsed = parseUpsertArgs(args);
        if (!parsed.ok) return { ok: false, output: parsed.error };
        try {
          const entry = await store.upsert(parsed.scope, parsed.title, parsed.content);
          return { ok: true, output: `已保存记忆 [${entry.scope}] ${entry.title}` };
        } catch (error) {
          return { ok: false, output: error instanceof Error ? error.message : String(error) };
        }
      },
    },
  ];
}

type SearchArgs = { ok: true; query: string; limit: number } | { ok: false; error: string };

function parseSearchArgs(args: unknown): SearchArgs {
  if (typeof args !== "object" || args === null) return { ok: false, error: "参数必须是对象" };
  const raw = args as { query?: unknown; limit?: unknown };
  if (typeof raw.query !== "string" || raw.query.trim() === "") {
    return { ok: false, error: "缺少参数 query" };
  }
  const limit =
    typeof raw.limit === "number" && raw.limit > 0 ? Math.min(Math.floor(raw.limit), 20) : 5;
  return { ok: true, query: raw.query, limit };
}

type UpsertArgs =
  | { ok: true; scope: MemoryScope; title: string; content: string }
  | { ok: false; error: string };

function parseUpsertArgs(args: unknown): UpsertArgs {
  if (typeof args !== "object" || args === null) return { ok: false, error: "参数必须是对象" };
  const raw = args as { scope?: unknown; title?: unknown; content?: unknown };
  if (raw.scope !== "user" && raw.scope !== "project") {
    return { ok: false, error: "scope 只能是 user 或 project" };
  }
  if (typeof raw.title !== "string" || raw.title.trim() === "") {
    return { ok: false, error: "缺少参数 title" };
  }
  if (typeof raw.content !== "string" || raw.content.trim() === "") {
    return { ok: false, error: "缺少参数 content" };
  }
  return { ok: true, scope: raw.scope, title: raw.title, content: raw.content };
}
