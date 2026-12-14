import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { listDirectoryTool, readFileTool } from "@my-agent/tools";

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function workspace(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "my-agent-tools-"));
  dirs.push(dir);
  return dir;
}

describe("readFileTool", () => {
  it("读取工作区内的文件", async () => {
    const cwd = await workspace();
    await writeFile(path.join(cwd, "a.txt"), "hello", "utf8");
    const result = await readFileTool.execute({ path: "a.txt" }, { cwd });
    expect(result).toEqual({ ok: true, output: "hello" });
  });

  it("拒绝越界路径", async () => {
    const cwd = await workspace();
    const result = await readFileTool.execute({ path: "../outside.txt" }, { cwd });
    expect(result.ok).toBe(false);
    expect(result.output).toContain("超出工作区");
  });

  it("路径不存在时返回错误而不是抛出", async () => {
    const cwd = await workspace();
    const result = await readFileTool.execute({ path: "missing.txt" }, { cwd });
    expect(result.ok).toBe(false);
  });
});

describe("listDirectoryTool", () => {
  it("列出一层目录并标记子目录", async () => {
    const cwd = await workspace();
    await writeFile(path.join(cwd, "a.txt"), "a", "utf8");
    await writeFile(path.join(cwd, "b.txt"), "b", "utf8");
    const result = await listDirectoryTool.execute({}, { cwd });
    expect(result.ok).toBe(true);
    expect(result.output.split("\n").sort()).toEqual(["a.txt", "b.txt"]);
  });
});
