import { spawn } from "node:child_process";
import type { ToolDefinition, ToolResult } from "@my-agent/core";

export interface RunCommandOptions {
  /** 允许的命令前缀，按“命令 + 参数”拼出的完整字符串匹配。空数组表示全部拒绝。 */
  allowPrefixes: string[];
  timeoutMs?: number;
  maxOutputChars?: number;
}

const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_OUTPUT_CHARS = 20_000;

export function createRunCommandTool(options: RunCommandOptions): ToolDefinition {
  const allowPrefixes = options.allowPrefixes.map((prefix) => prefix.trim()).filter(Boolean);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxOutputChars = options.maxOutputChars ?? DEFAULT_MAX_OUTPUT_CHARS;

  return {
    name: "run_command",
    description:
      "在工作区执行白名单内的命令（不经过 shell），返回退出码与输出。白名单由启动参数配置。",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "可执行文件名，例如 pnpm" },
        args: {
          type: "array",
          items: { type: "string" },
          description: "命令参数，例如 [\"test\"]",
        },
      },
      required: ["command"],
      additionalProperties: false,
    },
    permission: "execute",
    scopes: () => [],
    preview(args, context) {
      const parsed = parseArgs(args);
      if (!parsed.ok) return `无法预览：${parsed.error}`;
      return `执行命令：${fullCommand(parsed.command, parsed.args)}\n目录：${context.cwd}\n超时：${timeoutMs}ms`;
    },
    async execute(args, context): Promise<ToolResult> {
      const parsed = parseArgs(args);
      if (!parsed.ok) return { ok: false, output: parsed.error };
      const full = fullCommand(parsed.command, parsed.args);
      if (!isAllowed(full, allowPrefixes)) {
        return {
          ok: false,
          output:
            allowPrefixes.length === 0
              ? `未配置命令白名单，拒绝执行：${full}`
              : `命令不在白名单：${full}（允许：${allowPrefixes.join("、")}）`,
        };
      }
      return await run(parsed.command, parsed.args, full, context, timeoutMs, maxOutputChars);
    },
  };
}

type ParsedArgs =
  | { ok: true; command: string; args: string[] }
  | { ok: false; error: string };

function parseArgs(args: unknown): ParsedArgs {
  if (typeof args !== "object" || args === null) return { ok: false, error: "参数必须是对象" };
  const raw = args as { command?: unknown; args?: unknown };
  if (typeof raw.command !== "string" || raw.command === "") {
    return { ok: false, error: "缺少参数 command" };
  }
  if (!/^[\w.-]+$/.test(raw.command)) {
    return { ok: false, error: `command 只能是可执行文件名，不能包含路径：${raw.command}` };
  }
  if (raw.args !== undefined) {
    if (!Array.isArray(raw.args) || raw.args.some((arg) => typeof arg !== "string")) {
      return { ok: false, error: "args 必须是字符串数组" };
    }
  }
  return {
    ok: true,
    command: raw.command,
    args: (raw.args as string[] | undefined) ?? [],
  };
}

function fullCommand(command: string, args: string[]): string {
  return [command, ...args].join(" ");
}

function isAllowed(full: string, prefixes: string[]): boolean {
  return prefixes.some((prefix) => full === prefix || full.startsWith(`${prefix} `));
}

async function run(
  command: string,
  args: string[],
  full: string,
  context: { cwd: string; signal?: AbortSignal },
  timeoutMs: number,
  maxOutputChars: number,
): Promise<ToolResult> {
  return await new Promise<ToolResult>((resolve) => {
    let settled = false;
    let timedOut = false;
    let captured = 0;
    const chunks: string[] = [];
    const append = (data: Buffer): void => {
      if (captured >= maxOutputChars * 2) return;
      const text = data.toString("utf8");
      chunks.push(text);
      captured += text.length;
    };

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(command, args, {
        cwd: context.cwd,
        env: process.env,
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      resolve({ ok: false, output: `启动命令失败：${describeError(error)}` });
      return;
    }

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill("SIGKILL");
      } catch {
        // 进程已经退出时忽略。
      }
    }, timeoutMs);
    const onAbort = (): void => {
      try {
        child.kill("SIGKILL");
      } catch {
        // 同上。
      }
    };
    context.signal?.addEventListener("abort", onAbort, { once: true });

    const done = (result: ToolResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      context.signal?.removeEventListener("abort", onAbort);
      resolve(result);
    };

    child.stdout?.on("data", append);
    child.stderr?.on("data", append);
    child.on("error", (error) => {
      done({ ok: false, output: `启动命令失败：${error.message}` });
    });
    child.on("close", (code, signal) => {
      const output = truncate(chunks.join("").trimEnd(), maxOutputChars);
      if (timedOut) {
        done({
          ok: false,
          output: `命令超时（${timeoutMs}ms）：${full}${output === "" ? "" : `\n${output}`}`,
        });
        return;
      }
      if (context.signal?.aborted) {
        done({ ok: false, output: `命令已被取消：${full}` });
        return;
      }
      if (code === 0) {
        done({ ok: true, output: output === "" ? "退出码 0（无输出）" : `退出码 0\n${output}` });
        return;
      }
      done({
        ok: false,
        output: `退出码 ${code ?? signal ?? "unknown"}${output === "" ? "" : `\n${output}`}`,
      });
    });
  });
}

function truncate(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}\n…（输出已截断）` : text;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
