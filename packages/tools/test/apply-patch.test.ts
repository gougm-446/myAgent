import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyPatchTool } from "@my-agent/tools";

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function workspace(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "my-agent-patch-"));
  dirs.push(dir);
  return dir;
}

describe("applyPatchTool", () => {
  it("一次修改多个文件的多处文本", async () => {
    const cwd = await workspace();
    await writeFile(path.join(cwd, "a.ts"), "const a = 1;\nconst b = 2;\n", "utf8");
    await writeFile(path.join(cwd, "b.ts"), "hello world\n", "utf8");

    const result = await applyPatchTool.execute(
      {
        changes: [
          {
            path: "a.ts",
            edits: [
              { oldText: "const a = 1;", newText: "const a = 10;" },
              { oldText: "const b = 2;", newText: "const b = 20;" },
            ],
          },
          { path: "b.ts", edits: [{ oldText: "world", newText: "agent" }] },
        ],
      },
      { cwd },
    );

    expect(result.ok).toBe(true);
    expect(await readFile(path.join(cwd, "a.ts"), "utf8")).toBe(
      "const a = 10;\nconst b = 20;\n",
    );
    expect(await readFile(path.join(cwd, "b.ts"), "utf8")).toBe("hello agent\n");
  });

  it("任一替换失败时整批不落盘", async () => {
    const cwd = await workspace();
    await writeFile(path.join(cwd, "a.ts"), "const a = 1;\n", "utf8");
    await writeFile(path.join(cwd, "b.ts"), "hello\n", "utf8");

    const result = await applyPatchTool.execute(
      {
        changes: [
          { path: "a.ts", edits: [{ oldText: "const a = 1;", newText: "const a = 2;" }] },
          { path: "b.ts", edits: [{ oldText: "missing", newText: "x" }] },
        ],
      },
      { cwd },
    );

    expect(result.ok).toBe(false);
    expect(result.output).toContain("没有匹配到");
    expect(await readFile(path.join(cwd, "a.ts"), "utf8")).toBe("const a = 1;\n");
  });

  it("oldText 匹配到多处时拒绝", async () => {
    const cwd = await workspace();
    await writeFile(path.join(cwd, "a.txt"), "x x", "utf8");
    const result = await applyPatchTool.execute(
      { changes: [{ path: "a.txt", edits: [{ oldText: "x", newText: "y" }] }] },
      { cwd },
    );
    expect(result.ok).toBe(false);
    expect(result.output).toContain("多处");
  });

  it("文件不存在时提示改用 write_file", async () => {
    const cwd = await workspace();
    const result = await applyPatchTool.execute(
      { changes: [{ path: "missing.ts", edits: [{ oldText: "a", newText: "b" }] }] },
      { cwd },
    );
    expect(result.ok).toBe(false);
    expect(result.output).toContain("write_file");
  });

  it("拒绝越界路径", async () => {
    const cwd = await workspace();
    const result = await applyPatchTool.execute(
      { changes: [{ path: "../outside.ts", edits: [{ oldText: "a", newText: "b" }] }] },
      { cwd },
    );
    expect(result.ok).toBe(false);
    expect(result.output).toContain("超出工作区");
  });

  it("preview 展示 diff", async () => {
    const cwd = await workspace();
    await writeFile(path.join(cwd, "a.txt"), "old\n", "utf8");
    const preview = await applyPatchTool.preview?.(
      { changes: [{ path: "a.txt", edits: [{ oldText: "old", newText: "new" }] }] },
      { cwd },
    );
    expect(preview).toContain("-old");
    expect(preview).toContain("+new");
  });
});
