import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { writeFileTool } from "@my-agent/tools";

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function workspace(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "my-agent-write-"));
  dirs.push(dir);
  return dir;
}

describe("writeFileTool", () => {
  it("创建新文件并自动建目录", async () => {
    const cwd = await workspace();
    const result = await writeFileTool.execute(
      { path: "src/util/a.txt", content: "hello" },
      { cwd },
    );
    expect(result.ok).toBe(true);
    expect(await readFile(path.join(cwd, "src/util/a.txt"), "utf8")).toBe("hello");
  });

  it("覆盖已有文件", async () => {
    const cwd = await workspace();
    await writeFile(path.join(cwd, "a.txt"), "old", "utf8");
    const result = await writeFileTool.execute({ path: "a.txt", content: "new" }, { cwd });
    expect(result.ok).toBe(true);
    expect(await readFile(path.join(cwd, "a.txt"), "utf8")).toBe("new");
  });

  it("拒绝越界路径", async () => {
    const cwd = await workspace();
    const result = await writeFileTool.execute(
      { path: "../outside.txt", content: "x" },
      { cwd },
    );
    expect(result.ok).toBe(false);
    expect(result.output).toContain("超出工作区");
  });

  it("preview 展示新旧内容", async () => {
    const cwd = await workspace();
    await writeFile(path.join(cwd, "a.txt"), "old line", "utf8");
    const preview = await writeFileTool.preview?.({ path: "a.txt", content: "new line" }, { cwd });
    expect(preview).toContain("-old line");
    expect(preview).toContain("+new line");
  });

  it("参数不合法时返回错误", async () => {
    const cwd = await workspace();
    const result = await writeFileTool.execute({ path: "a.txt" }, { cwd });
    expect(result.ok).toBe(false);
    expect(result.output).toContain("content");
  });
});
