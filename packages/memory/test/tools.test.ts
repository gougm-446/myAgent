import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MemoryStore, createMemoryTools } from "@my-agent/memory";

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function setup(): Promise<{ memory: MemoryStore; cwd: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), "my-agent-memory-tools-"));
  dirs.push(dir);
  const memory = new MemoryStore({
    projectFile: path.join(dir, ".my-agent/memory.md"),
    userFile: path.join(dir, "home/.my-agent/memory.md"),
  });
  return { memory, cwd: dir };
}

describe("createMemoryTools", () => {
  it("memory_search 命中已保存的记忆", async () => {
    const { memory, cwd } = await setup();
    await memory.upsert("project", "包管理器", "统一使用 pnpm。");
    const [search] = createMemoryTools(memory);
    const result = await search?.execute({ query: "pnpm" }, { cwd });

    expect(result?.ok).toBe(true);
    expect(result?.output).toContain("[project] 包管理器");
    expect(result?.output).toContain("统一使用 pnpm。");
  });

  it("memory_search 无结果时给出明确提示", async () => {
    const { memory, cwd } = await setup();
    const [search] = createMemoryTools(memory);
    const result = await search?.execute({ query: "pnpm" }, { cwd });

    expect(result).toEqual({ ok: true, output: "没有匹配的长期记忆。" });
  });

  it("memory_upsert 写入项目级与用户级文件", async () => {
    const { memory, cwd } = await setup();
    const [, upsert] = createMemoryTools(memory);

    const project = await upsert?.execute(
      { scope: "project", title: "包管理器", content: "统一使用 pnpm。" },
      { cwd },
    );
    const user = await upsert?.execute(
      { scope: "user", title: "语言", content: "回答用中文。" },
      { cwd },
    );

    expect(project).toEqual({ ok: true, output: "已保存记忆 [project] 包管理器" });
    expect(user).toEqual({ ok: true, output: "已保存记忆 [user] 语言" });
    expect(await readFile(memory.projectFile, "utf8")).toContain("统一使用 pnpm。");
    expect(await readFile(memory.userFile, "utf8")).toContain("回答用中文。");
  });

  it("memory_upsert 的 preview 展示作用域、标题与内容", async () => {
    const { memory } = await setup();
    const [, upsert] = createMemoryTools(memory);
    const preview = upsert?.preview?.(
      { scope: "user", title: "语言", content: "回答用中文。" },
      { cwd: "/tmp" },
    );

    expect(preview).toContain("[user] 语言");
    expect(preview).toContain("回答用中文。");
  });

  it("缺少参数时返回错误而不是抛异常", async () => {
    const { memory, cwd } = await setup();
    const [search, upsert] = createMemoryTools(memory);

    expect(await search?.execute({}, { cwd })).toEqual({ ok: false, output: "缺少参数 query" });
    expect(
      await upsert?.execute({ scope: "project", title: "包管理器" }, { cwd }),
    ).toEqual({ ok: false, output: "缺少参数 content" });
    expect(
      await upsert?.execute({ scope: "global", title: "x", content: "y" }, { cwd }),
    ).toEqual({ ok: false, output: "scope 只能是 user 或 project" });
  });
});
