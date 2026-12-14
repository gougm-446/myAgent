import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export type MemoryScope = "user" | "project";

export interface MemoryEntry {
  scope: MemoryScope;
  title: string;
  content: string;
}

export interface MemoryStoreOptions {
  /** 项目级记忆文件，通常在工作区的 .my-agent/memory.md。 */
  projectFile: string;
  /** 用户级记忆文件，通常在 ~/.my-agent/memory.md。 */
  userFile: string;
}

const FILE_HEADER = "# my-agent memory（长期记忆，可手动编辑）";

/**
 * 简单的 Markdown 长期记忆：每个 `## 标题` 是一条，内容到下一个标题为止。
 * 用户级与项目级分开存，加载时合并。
 */
export class MemoryStore {
  readonly projectFile: string;
  readonly userFile: string;
  private entries: MemoryEntry[] = [];
  private loaded = false;

  constructor(options: MemoryStoreOptions) {
    this.projectFile = path.resolve(options.projectFile);
    this.userFile = path.resolve(options.userFile);
  }

  async load(): Promise<void> {
    if (this.loaded) return;
    await this.reload();
  }

  async reload(): Promise<void> {
    const [userEntries, projectEntries] = await Promise.all([
      readEntries(this.userFile, "user"),
      readEntries(this.projectFile, "project"),
    ]);
    this.entries = [...userEntries, ...projectEntries];
    this.loaded = true;
  }

  list(): MemoryEntry[] {
    return this.entries.map((entry) => ({ ...entry }));
  }

  search(query: string, limit = 5): MemoryEntry[] {
    const terms = tokenize(query);
    if (terms.length === 0) return [];
    const scored = this.entries
      .map((entry) => {
        const title = entry.title.toLowerCase();
        const content = entry.content.toLowerCase();
        let score = 0;
        for (const term of terms) {
          if (title.includes(term)) score += 5;
          score += countOccurrences(content, term);
        }
        return { entry, score };
      })
      .filter((item) => item.score > 0)
      .sort((left, right) => right.score - left.score);
    return scored.slice(0, Math.max(1, limit)).map((item) => ({ ...item.entry }));
  }

  async upsert(scope: MemoryScope, title: string, content: string): Promise<MemoryEntry> {
    const cleanTitle = title.trim().replace(/\s+/g, " ").slice(0, 80);
    if (cleanTitle === "") throw new Error("记忆标题不能为空");
    const cleanContent = content.trim().slice(0, 4_000);
    if (cleanContent === "") throw new Error("记忆内容不能为空");

    await this.reload();
    const entry: MemoryEntry = { scope, title: cleanTitle, content: cleanContent };
    const index = this.entries.findIndex(
      (item) => item.scope === scope && item.title === cleanTitle,
    );
    if (index === -1) this.entries.push(entry);
    else this.entries[index] = entry;
    await writeEntries(this.fileFor(scope), this.entries.filter((item) => item.scope === scope));
    return { ...entry };
  }

  /** 拼进 system prompt 的记忆文本；没有记忆时返回空字符串。 */
  formatForSystem(maxChars = 4_000): string {
    if (this.entries.length === 0) return "";
    const lines = ["长期记忆（用户偏好与项目约定，可用 memory_search 检索）："];
    for (const entry of this.entries) {
      lines.push(`[${entry.scope}] ${entry.title}：${entry.content}`);
    }
    const text = lines.join("\n");
    return text.length > maxChars ? `${text.slice(0, maxChars)}\n…（记忆已截断）` : text;
  }

  fileFor(scope: MemoryScope): string {
    return scope === "user" ? this.userFile : this.projectFile;
  }
}

async function readEntries(file: string, scope: MemoryScope): Promise<MemoryEntry[]> {
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return parseEntries(raw, scope);
}

function parseEntries(raw: string, scope: MemoryScope): MemoryEntry[] {
  const entries: MemoryEntry[] = [];
  let title: string | undefined;
  let buffer: string[] = [];
  const flush = (): void => {
    if (title === undefined) return;
    const content = buffer.join("\n").trim();
    if (content !== "") entries.push({ scope, title, content });
  };

  for (const line of raw.split("\n")) {
    if (line.startsWith("## ")) {
      flush();
      title = line.slice(3).trim();
      buffer = [];
      continue;
    }
    if (title !== undefined) buffer.push(line);
  }
  flush();
  return entries;
}

async function writeEntries(file: string, entries: MemoryEntry[]): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const lines = [FILE_HEADER, ""];
  for (const entry of entries) {
    lines.push(`## ${entry.title}`, entry.content, "");
  }
  await writeFile(file, `${lines.join("\n").trimEnd()}\n`, "utf8");
}

function tokenize(query: string): string[] {
  const terms = new Set<string>();
  for (const raw of query.toLowerCase().split(/[\s,，。;；:：!?！？、/\\()[\]{}"'`]+/)) {
    const term = raw.trim();
    if (term === "") continue;
    terms.add(term);
    if (/^[\u4e00-\u9fff]{2,8}$/.test(term)) {
      for (let index = 0; index < term.length - 1; index += 1) {
        terms.add(term.slice(index, index + 2));
      }
    }
  }
  return [...terms];
}

function countOccurrences(text: string, term: string): number {
  if (term === "") return 0;
  return text.split(term).length - 1;
}
