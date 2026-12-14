import { mkdtemp, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { JsonlSessionStore, listSessions, type AgentEvent } from "@my-agent/core";

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("JsonlSessionStore", () => {
  it("写入后可以按顺序重放", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "my-agent-session-"));
    dirs.push(dir);
    const store = new JsonlSessionStore({ dir, sessionId: "s1" });

    const event: AgentEvent = {
      type: "turn.start",
      seq: 0,
      at: new Date(0).toISOString(),
      turnId: "turn_1",
      input: "你好",
      model: "m",
    };
    await store.append(event);
    await store.append({ ...event, type: "turn.end", reason: "completed", text: "好" });

    const events = await store.read();
    expect(events.map((item) => item.type)).toEqual(["turn.start", "turn.end"]);
    expect(events[0]).toEqual(event);
  });

  it("没有文件时返回空数组", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "my-agent-session-"));
    dirs.push(dir);
    const store = new JsonlSessionStore({ dir, sessionId: "missing" });
    expect(await store.read()).toEqual([]);
  });

  it("listSessions 按修改时间倒序列出会话", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "my-agent-session-"));
    dirs.push(dir);
    const older = new JsonlSessionStore({ dir, sessionId: "older" });
    const newer = new JsonlSessionStore({ dir, sessionId: "newer" });
    const event: AgentEvent = {
      type: "turn.start",
      seq: 0,
      at: new Date(0).toISOString(),
      turnId: "turn_1",
      input: "你好",
      model: "m",
    };
    await older.append(event);
    await newer.append(event);
    await utimes(older.file, new Date(1_000), new Date(1_000));
    await utimes(newer.file, new Date(2_000), new Date(2_000));

    const sessions = await listSessions(dir);
    expect(sessions.map((session) => session.id)).toEqual(["newer", "older"]);
    expect(sessions[0]?.size).toBeGreaterThan(0);
  });

  it("listSessions 在没有目录时返回空数组", async () => {
    expect(await listSessions(path.join(tmpdir(), "my-agent-no-such-dir"))).toEqual([]);
  });
});
