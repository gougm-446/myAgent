import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createRunCommandTool } from "@my-agent/tools";

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function workspace(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "my-agent-command-"));
  dirs.push(dir);
  return dir;
}

describe("createRunCommandTool", () => {
  it("执行白名单命令并返回退出码与输出", async () => {
    const cwd = await workspace();
    const tool = createRunCommandTool({ allowPrefixes: ["node"], timeoutMs: 5_000 });
    const result = await tool.execute(
      { command: "node", args: ["-e", "console.log('ok')"] },
      { cwd },
    );
    expect(result.ok).toBe(true);
    expect(result.output).toContain("退出码 0");
    expect(result.output).toContain("ok");
  });

  it("非零退出码返回失败", async () => {
    const cwd = await workspace();
    const tool = createRunCommandTool({ allowPrefixes: ["node"], timeoutMs: 5_000 });
    const result = await tool.execute(
      { command: "node", args: ["-e", "process.exit(3)"] },
      { cwd },
    );
    expect(result.ok).toBe(false);
    expect(result.output).toContain("退出码 3");
  });

  it("命令不在白名单时拒绝", async () => {
    const cwd = await workspace();
    const tool = createRunCommandTool({ allowPrefixes: ["pnpm test"] });
    const result = await tool.execute({ command: "node", args: ["-e", "1"] }, { cwd });
    expect(result.ok).toBe(false);
    expect(result.output).toContain("白名单");
  });

  it("未配置白名单时全部拒绝", async () => {
    const cwd = await workspace();
    const tool = createRunCommandTool({ allowPrefixes: [] });
    const result = await tool.execute({ command: "node", args: [] }, { cwd });
    expect(result.ok).toBe(false);
    expect(result.output).toContain("未配置命令白名单");
  });

  it("超时后终止进程", async () => {
    const cwd = await workspace();
    const tool = createRunCommandTool({ allowPrefixes: ["node"], timeoutMs: 100 });
    const result = await tool.execute(
      { command: "node", args: ["-e", "setTimeout(() => {}, 5000)"] },
      { cwd },
    );
    expect(result.ok).toBe(false);
    expect(result.output).toContain("超时");
  });

  it("可执行文件名不能包含路径", async () => {
    const cwd = await workspace();
    const tool = createRunCommandTool({ allowPrefixes: ["node"] });
    const result = await tool.execute({ command: "./evil", args: [] }, { cwd });
    expect(result.ok).toBe(false);
    expect(result.output).toContain("路径");
  });

  it("args 必须是字符串数组", async () => {
    const cwd = await workspace();
    const tool = createRunCommandTool({ allowPrefixes: ["node"] });
    const result = await tool.execute({ command: "node", args: [1] }, { cwd });
    expect(result.ok).toBe(false);
    expect(result.output).toContain("字符串数组");
  });
});
