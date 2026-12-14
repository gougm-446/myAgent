import { describe, expect, it } from "vitest";
import { createDefaultPolicy, isPathInside, type ToolDefinition } from "@my-agent/core";

function tool(permission: ToolDefinition["permission"]): ToolDefinition {
  return {
    name: `tool_${permission}`,
    description: "测试工具",
    parameters: { type: "object" },
    permission,
    execute: () => ({ ok: true, output: "" }),
  };
}

describe("createDefaultPolicy", () => {
  const root = "/tmp/workspace";

  it("允许读取工作区内的路径", async () => {
    const policy = createDefaultPolicy({ root });
    const decision = await policy.decide({
      tool: tool("read"),
      args: {},
      cwd: root,
      scopes: ["src/index.ts"],
    });
    expect(decision.effect).toBe("allow");
  });

  it("拒绝越过工作区的相对路径", async () => {
    const policy = createDefaultPolicy({ root });
    const decision = await policy.decide({
      tool: tool("read"),
      args: {},
      cwd: root,
      scopes: ["../secret.txt"],
    });
    expect(decision.effect).toBe("deny");
    expect(decision.reason).toContain("超出工作区");
  });

  it("拒绝绝对路径逃逸", async () => {
    const policy = createDefaultPolicy({ root });
    const decision = await policy.decide({
      tool: tool("read"),
      args: {},
      cwd: root,
      scopes: ["/etc/passwd"],
    });
    expect(decision.effect).toBe("deny");
  });

  it("写入与执行默认拒绝，显式开启后放行", async () => {
    const strict = createDefaultPolicy({ root });
    expect(
      (await strict.decide({ tool: tool("write"), args: {}, cwd: root, scopes: [] })).effect,
    ).toBe("deny");
    expect(
      (await strict.decide({ tool: tool("execute"), args: {}, cwd: root, scopes: [] })).effect,
    ).toBe("deny");

    const relaxed = createDefaultPolicy({ root, allowWrite: true, allowExecute: true });
    expect(
      (await relaxed.decide({ tool: tool("write"), args: {}, cwd: root, scopes: [] })).effect,
    ).toBe("allow");
    expect(
      (await relaxed.decide({ tool: tool("execute"), args: {}, cwd: root, scopes: [] })).effect,
    ).toBe("allow");
  });

  it("confirmWrite / confirmExecute 返回 ask，交给审批交互", async () => {
    const policy = createDefaultPolicy({ root, confirmWrite: true, confirmExecute: true });
    expect(
      (await policy.decide({ tool: tool("write"), args: {}, cwd: root, scopes: [] })).effect,
    ).toBe("ask");
    expect(
      (await policy.decide({ tool: tool("execute"), args: {}, cwd: root, scopes: [] })).effect,
    ).toBe("ask");
  });

  it("写入路径越界时即使 allowWrite 也拒绝", async () => {
    const policy = createDefaultPolicy({ root, allowWrite: true });
    const decision = await policy.decide({
      tool: tool("write"),
      args: {},
      cwd: root,
      scopes: ["../outside.txt"],
    });
    expect(decision.effect).toBe("deny");
    expect(decision.reason).toContain("超出工作区");
  });
});

describe("isPathInside", () => {
  it("识别同目录、子目录与前缀相似目录", () => {
    expect(isPathInside("/a/b", "/a/b")).toBe(true);
    expect(isPathInside("/a/b", "/a/b/c")).toBe(true);
    expect(isPathInside("/a/b", "/a/bc")).toBe(false);
    expect(isPathInside("/a/b", "/a")).toBe(false);
  });
});
