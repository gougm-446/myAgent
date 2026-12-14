#!/usr/bin/env node
import path from "node:path";
import process from "node:process";
import { createInterface } from "node:readline/promises";
import {
  JsonlSessionStore,
  createDefaultPolicy,
  createToolRegistry,
  runTurn,
  type AgentEvent,
  type Message,
  type ModelProvider,
} from "@my-agent/core";
import {
  ChatCompletionsProvider,
  MockProvider,
  ResponsesProvider,
} from "@my-agent/providers";
import { readOnlyTools } from "@my-agent/tools";
import { helpText, parseArgs, type CliOptions } from "./args.js";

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
  const registry = createToolRegistry(readOnlyTools);
  const policy = createDefaultPolicy({ root: cwd });
  const session = new JsonlSessionStore({
    dir: path.resolve(cwd, options.sessionDir),
    sessionId: `cli_${new Date().toISOString().replace(/[:.]/g, "-")}`,
  });
  const controller = new AbortController();
  process.on("SIGINT", () => controller.abort());

  let history: Message[] = [];
  const onEvent = renderEvents(options.verbose);

  const runOne = async (input: string): Promise<void> => {
    const result = await runTurn(input, {
      provider,
      registry,
      policy,
      session,
      model: options.model,
      cwd,
      history,
      maxSteps: options.maxSteps,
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

  process.stderr.write(`my-agent · api=${options.api} · model=${options.model} · cwd=${cwd}\n`);

  if (options.prompt !== "") {
    await runOne(options.prompt);
    return;
  }

  const repl = createInterface({ input: process.stdin, output: process.stdout });
  try {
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
    repl.close();
  }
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
