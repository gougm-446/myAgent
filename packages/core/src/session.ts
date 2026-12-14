import { appendFile, mkdir, readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { AgentEvent } from "./events.js";

export interface SessionAppender {
  append(event: AgentEvent): Promise<void>;
}

export interface JsonlSessionOptions {
  dir: string;
  sessionId: string;
}

/**
 * 事件日志即会话。append-only，重放即可恢复状态。
 */
export class JsonlSessionStore implements SessionAppender {
  readonly sessionId: string;
  readonly file: string;
  private ready: Promise<void> | undefined;

  constructor(options: JsonlSessionOptions) {
    this.sessionId = options.sessionId;
    this.file = path.join(path.resolve(options.dir), `${options.sessionId}.jsonl`);
  }

  async append(event: AgentEvent): Promise<void> {
    this.ready ??= mkdir(path.dirname(this.file), { recursive: true }).then(() => undefined);
    await this.ready;
    await appendFile(this.file, `${JSON.stringify(event)}\n`, "utf8");
  }

  async read(): Promise<AgentEvent[]> {
    let raw: string;
    try {
      raw = await readFile(this.file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    const events: AgentEvent[] = [];
    for (const line of raw.split("\n")) {
      if (line.trim() === "") continue;
      try {
        events.push(JSON.parse(line) as AgentEvent);
      } catch {
        // 半行写入或损坏行直接跳过，不影响后续重放。
      }
    }
    return events;
  }
}

export interface SessionInfo {
  id: string;
  file: string;
  mtimeMs: number;
  size: number;
}

export async function listSessions(dir: string): Promise<SessionInfo[]> {
  let files: string[];
  try {
    files = await readdir(path.resolve(dir));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const sessions: SessionInfo[] = [];
  for (const file of files) {
    if (!file.endsWith(".jsonl")) continue;
    const full = path.resolve(dir, file);
    const info = await stat(full);
    sessions.push({
      id: file.slice(0, -".jsonl".length),
      file: full,
      mtimeMs: info.mtimeMs,
      size: info.size,
    });
  }
  return sessions.sort((a, b) => b.mtimeMs - a.mtimeMs);
}
