import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MemoryStore } from "@my-agent/memory";

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function store(): Promise<MemoryStore> {
  const dir = await mkdtemp(path.join(tmpdir(), "my-agent-memory-"));
  dirs.push(dir);
  return new MemoryStore({
    projectFile: path.join(dir, ".my-agent/memory.md"),
    userFile: path.join(dir, "home/.my-agent/memory.md"),
  });
}

describe("MemoryStore", () => {
  it("没有记忆文件时返回空列表", async () => {
    const memory = await store();
    await memory.load();
    expect(memory.list()).toEqual([]);
    expect(memory.formatForSystem()).toBe("");
  });

  it("upsert 新增后写盘，同名 upsert 覆盖而不是追加", async () => {
    const memory = await store();
    await memory.upsert("project", "包管理器", "使用 pnpm。");
    await memory.upsert("project", "包管理器", "使用 pnpm，不要用 npm。");

    const entries = memory.list();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.content).toBe("使用 pnpm，不要用 npm。");
    const raw = await readFile(memory.projectFile, "utf8");
    expect(raw.match(/^## 包管理器$/gm)).toHaveLength(1);
    expect(raw).toContain("使用 pnpm，不要用 npm。");
  });

  it("用户级与项目级分开写，互不覆盖", async () => {
    const memory = await store();
    await memory.upsert("user", "语言", "回答用中文。");
    await memory.upsert("project", "目录", "源码在 packages/。");

    const userRaw = await readFile(memory.userFile, "utf8");
    const projectRaw = await readFile(memory.projectFile, "utf8");
    expect(userRaw).toContain("回答用中文。");
    expect(userRaw).not.toContain("源码在 packages/。");
    expect(projectRaw).toContain("源码在 packages/。");
    expect(projectRaw).not.toContain("回答用中文。");

    const reloaded = new MemoryStore({
      projectFile: memory.projectFile,
      userFile: memory.userFile,
    });
    await reloaded.load();
    expect(reloaded.list().map((entry) => `${entry.scope}:${entry.title}`)).toEqual([
      "user:语言",
      "project:目录",
    ]);
  });

  it("检索命中标题与正文，支持中文关键词", async () => {
    const memory = await store();
    await memory.upsert("project", "包管理器", "统一使用 pnpm。");
    await memory.upsert("user", "输出风格", "回答尽量简短。");
    await memory.upsert("project", "测试", "pnpm test 必须是离线用例。");

    expect(memory.search("pnpm").map((entry) => entry.title)).toEqual(["包管理器", "测试"]);
    expect(memory.search("包管理").map((entry) => entry.title)).toEqual(["包管理器"]);
    expect(memory.search("不存在的词")).toEqual([]);
  });

  it("formatForSystem 标注作用域并按字符上限截断", async () => {
    const memory = await store();
    await memory.upsert("project", "包管理器", "使用 pnpm。");
    const text = memory.formatForSystem();
    expect(text).toContain("[project] 包管理器：使用 pnpm。");

    const truncated = memory.formatForSystem(20);
    expect(truncated.startsWith(text.slice(0, 20))).toBe(true);
    expect(truncated).toContain("记忆已截断");
  });

  it("拒绝空标题与空内容", async () => {
    const memory = await store();
    await expect(memory.upsert("project", "  ", "内容")).rejects.toThrow("标题不能为空");
    await expect(memory.upsert("project", "标题", "  ")).rejects.toThrow("内容不能为空");
  });
});
