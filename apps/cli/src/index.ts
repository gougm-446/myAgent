#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import process from "node:process";
import { createInterface } from "node:readline/promises";
import {
  JsonlSessionStore,
  buildSystemPrompt,
  createDefaultPolicy,
  createToolRegistry,
  listSessions,
  replayMessages,
  runTurn,
  type AgentEvent,
  type Approver,
  type Message,
  type ModelProvider,
  type SummarizeHook,
} from "@my-agent/core";
import { MemoryStore, createMemoryTools } from "@my-agent/memory";
import {
  ChatCompletionsProvider,
  MockProvider,
  ResponsesProvider,
} from "@my-agent/providers";
import { createCodingTools } from "@my-agent/tools";
import { helpText, parseArgs, type CliOptions } from "./args.js";

const AGENTS_DOC_MAX_CHARS = 8_000;
const SUMMARY_INPUT_MAX_CHARS = 20_000;
const SUMMARY_SYSTEM_PROMPT =
  "把用户提供的历史对话压缩成不超过 200 字的事实摘要。保留结论、文件路径、命令与未完成事项；不要寒暄，只输出摘要。";
const CODING_GUIDE = [
  "工作流约定：",
  "1. 修改已有文件前先读取它；精确替换用 apply_patch，新建文件用 write_file。",
  "2. 修改后运行项目已有的验证命令（例如 pnpm typecheck、pnpm test），只有工具返回成功才能说验证通过。",
  "3. 不要修改工作区之外的文件；不要执行白名单之外或具有破坏性的命令。",
].join("\n");

async function main(): Promise<void> {
  let options: CliOptions;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${describe(error)}\n\n${helpText()}`);
    process.exit(2);
  }

  let provider: ModelProvider;
  try {
    provider = createProvider(options);
  } catch (error) {
    process.stderr.write(`${describe(error)}\n`);
    process.exit(2);
  }

  const cwd = path.resolve(options.cwd);
  const memory = new MemoryStore({
    projectFile: path.join(cwd, ".my-agent/memory.md"),
    userFile: path.join(homedir(), ".my-agent/memory.md"),
  });
  try {
    await memory.load();
  } catch (error) {
    process.stderr.write(`读取长期记忆失败：${describe(error)}\n`);
  }
  const registry = createToolRegistry([
    ...createCodingTools({ allowCommands: options.allowCommands }),
    ...createMemoryTools(memory),
  ]);
  const policy = createDefaultPolicy({ root: cwd, confirmWrite: true, confirmExecute: true });
  const sessionDir = path.resolve(cwd, options.sessionDir);
  const agentsDoc = await loadAgentsDoc(cwd);
  const system = [buildSystemPrompt(cwd), agentsDoc, memory.formatForSystem(), CODING_GUIDE]
    .filter((part) => part !== undefined)
    .join("\n\n");

  let sessionId = options.sessionId ?? `cli_${new Date().toISOString().replace(/[:.]/g, "-")}`;
  let history: Message[] = [];
  if (options.resume) {
    const sessions = await listSessions(sessionDir);
    const target =
      options.sessionId === undefined
        ? sessions[0]
        : sessions.find((session) => session.id === options.sessionId);
    if (target === undefined) {
      process.stderr.write(
        options.sessionId === undefined
          ? "没有可恢复的会话，开始新会话\n"
          : `没有找到会话 ${options.sessionId}，开始新会话\n`,
      );
    } else {
      sessionId = target.id;
      const replay = replayMessages(await new JsonlSessionStore({ dir: sessionDir, sessionId }).read());
      history = replay.messages;
      const synthesized =
        replay.synthesizedToolResults > 0
          ? `，补齐 ${replay.synthesizedToolResults} 条中断结果`
          : "";
      process.stderr.write(`已恢复会话 ${sessionId}：${replay.turns} 轮（${history.length} 条消息${synthesized}）\n`);
    }
  }

  const session = new JsonlSessionStore({
    dir: sessionDir,
    sessionId,
  });
  const controller = new AbortController();
  process.on("SIGINT", () => controller.abort());

  const interactive = process.stdin.isTTY === true;
  let readline: ReturnType<typeof createInterface> | undefined;
  const getReadline = (): ReturnType<typeof createInterface> =>
    (readline ??= createInterface({ input: process.stdin, output: process.stdout }));

  const approve: Approver = async (request) => {
    let preview: string | undefined;
    try {
      preview = await request.tool.preview?.(request.args, { cwd: request.cwd });
    } catch (error) {
      preview = `预览生成失败：${describe(error)}`;
    }
    if (preview !== undefined && preview !== "") process.stderr.write(`\n${preview}\n`);
    if (options.yes) {
      process.stderr.write(`  [审批] 自动批准 ${request.tool.name}\n`);
      return true;
    }
    if (!interactive) {
      process.stderr.write(`  [审批] 非交互环境未加 --yes，拒绝 ${request.tool.name}\n`);
      return false;
    }
    const answer = await getReadline().question(`批准执行 ${request.tool.name}？[y/N] `);
    return /^y(es)?$/i.test(answer.trim());
  };

  const onEvent = renderEvents(options.verbose);
  const summarize: SummarizeHook | undefined = options.noSummary
    ? undefined
    : async ({ messages, signal }) => {
        let text = "";
        for await (const delta of provider.stream({
          model: options.model,
          system: SUMMARY_SYSTEM_PROMPT,
          messages: [{ role: "user", content: renderHistory(messages) }],
          tools: [],
          signal,
        })) {
          if (delta.type === "text.delta") text += delta.text;
          else if (delta.content !== "") text = delta.content;
        }
        return text.trim();
      };

  const runOne = async (input: string): Promise<void> => {
    const result = await runTurn(input, {
      provider,
      registry,
      policy,
      session,
      model: options.model,
      cwd,
      system,
      history,
      maxSteps: options.maxSteps,
      ...(options.contextLimit === undefined ? {} : { contextLimit: options.contextLimit }),
      summarize,
      ...(options.timeoutSeconds === undefined
        ? {}
        : { turnTimeoutMs: Math.round(options.timeoutSeconds * 1000) }),
      approve,
      signal: controller.signal,
      onEvent,
    });
    history = result.messages;
    if (result.reason === "error") {
      process.exitCode = 1;
      process.stderr.write(`\n请求失败：${result.error ?? "未知错误"}\n`);
    }
    if (result.usage.inputTokens + result.usage.outputTokens > 0) {
      process.stderr.write(
        `[tokens] in=${result.usage.inputTokens} out=${result.usage.outputTokens}\n`,
      );
    }
  };

  process.stderr.write(
    [
      `my-agent · api=${options.api} · model=${options.model}`,
      `session=${sessionId}`,
      `cwd=${cwd}`,
      `memory=${memory.list().length}`,
      `approve=${options.yes ? "auto" : interactive ? "ask" : "deny"}`,
      `commands=${options.allowCommands.join(",") || "none"}`,
    ].join(" · ") + "\n",
  );

  try {
    if (options.prompt !== "") {
      await runOne(options.prompt);
      return;
    }

    const repl = getReadline();
    while (true) {
      let line: string;
      try {
        line = (await repl.question("› ")).trim();
      } catch {
        break;
      }
      if (line === "") continue;
      if (line === "exit" || line === "quit") break;
      await runOne(line);
    }
  } finally {
    readline?.close();
  }
}

function renderHistory(messages: Message[]): string {
  const lines: string[] = [];
  for (const message of messages) {
    if (message.role === "user") {
      lines.push(`用户：${message.content}`);
      continue;
    }
    if (message.role === "assistant") {
      if (message.content !== "") lines.push(`助手：${message.content}`);
      for (const call of message.toolCalls ?? []) {
        lines.push(`助手调用工具 ${call.name}(${call.arguments})`);
      }
      continue;
    }
    lines.push(`工具 ${message.name} 返回：${message.content}`);
  }
  const text = lines.join("\n");
  return text.length > SUMMARY_INPUT_MAX_CHARS
    ? `${text.slice(0, SUMMARY_INPUT_MAX_CHARS)}\n…（更早内容已截断）`
    : text;
}

/** 读取工作区约定文件；读不到就当作没有，不影响运行。 */
async function loadAgentsDoc(cwd: string): Promise<string | undefined> {
  for (const name of ["AGENTS.md", "AGENT.md"]) {
    try {
      const raw = await readFile(path.join(cwd, name), "utf8");
      const text =
        raw.length > AGENTS_DOC_MAX_CHARS
          ? `${raw.slice(0, AGENTS_DOC_MAX_CHARS)}\n…（已截断）`
          : raw;
      return `工作区约定（${name}）：\n${text}`;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      process.stderr.write(`读取 ${name} 失败：${describe(error)}\n`);
    }
  }
  return undefined;
}

function createProvider(options: CliOptions): ModelProvider {
  if (options.api === "mock") {
    return new MockProvider([
      {
        toolCalls: [
          {
            id: "call_demo",
            name: "read_file",
            arguments: JSON.stringify({ path: "package.json" }),
          },
        ],
      },
    ]);
  }
  if (options.baseUrl === undefined) {
    throw new Error(
      "缺少模型地址。设置 MY_AGENT_BASE_URL，或加 --base-url（--api mock 可离线演示）",
    );
  }
  const common = {
    baseUrl: options.baseUrl,
    ...(options.apiKey === undefined ? {} : { apiKey: options.apiKey }),
    ...(options.headers === undefined ? {} : { headers: options.headers }),
  };
  return options.api === "chat"
    ? new ChatCompletionsProvider(common)
    : new ResponsesProvider(common);
}

function renderEvents(verbose: boolean): (event: AgentEvent) => void {
  return (event) => {
    switch (event.type) {
      case "model.delta":
        process.stdout.write(event.text);
        break;
      case "tool.call":
        process.stderr.write(`\n→ ${event.call.name} ${event.call.arguments}\n`);
        break;
      case "policy.decision":
        if (verbose || event.effect !== "allow") {
          process.stderr.write(`  策略 ${event.effect}：${event.reason}\n`);
        }
        break;
      case "tool.result":
        process.stderr.write(`  ← ${event.ok ? "ok" : "error"}：${firstLine(event.output)}\n`);
        break;
      case "context.trim":
        process.stderr.write(
          `  [上下文] 省略 ${event.droppedMessages} 条较早消息（≈${event.estimatedTokens} tokens，预算 ${event.budgetTokens}）\n`,
        );
        break;
      case "context.summary":
        process.stderr.write(
          `  [上下文] 已摘要 ${event.droppedMessages} 条较早消息（≈${event.estimatedTokens} tokens，预算 ${event.budgetTokens}）\n`,
        );
        break;
      case "agent.pre_step":
        if (verbose) process.stderr.write(`  · pre_step ${event.step}：${firstLine(event.note)}\n`);
        break;
      case "turn.end":
        process.stderr.write(
          `\n[结束 ${event.reason}${event.error === undefined ? "" : `：${event.error}`}]\n`,
        );
        break;
      default:
        if (verbose) process.stderr.write(`  · ${event.type}\n`);
    }
  };
}

function firstLine(text: string): string {
  const line = text.split("\n")[0] ?? "";
  return line.length > 160 ? `${line.slice(0, 160)}…` : line;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

await main();
