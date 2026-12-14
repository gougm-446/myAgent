import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { JsonlSessionStore, type AgentEvent } from "@my-agent/core";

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
});
