import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
  JsonlSessionStore,
  createDefaultPolicy,
  createToolRegistry,
  runTurn,
  type AgentEvent,
  type ModelProvider,
  type ToolCall,
} from "@my-agent/core";
import { ChatCompletionsProvider, ResponsesProvider } from "@my-agent/providers";
import { readOnlyTools } from "@my-agent/tools";
import { cases } from "./cases.ts";

const evalsRoot = path.dirname(fileURLToPath(import.meta.url));

function createProvider(): ModelProvider {
  const baseUrl = process.env.MY_AGENT_BASE_URL;
  if (baseUrl === undefined) {
    process.stderr.write("缺少 MY_AGENT_BASE_URL，无法跑真实模型评测\n");
    process.exit(2);
  }
  const api = process.env.MY_AGENT_API ?? "responses";
  const common = {
    baseUrl,
    ...(process.env.MY_AGENT_API_KEY === undefined
      ? {}
      : { apiKey: process.env.MY_AGENT_API_KEY }),
  };
  return api === "chat"
    ? new ChatCompletionsProvider(common)
    : new ResponsesProvider(common);
}

const provider = createProvider();
const model = process.env.MY_AGENT_MODEL ?? "GLM-5.4";
let failures = 0;

for (const item of cases) {
  const cwd = path.join(evalsRoot, item.cwd);
  const events: AgentEvent[] = [];
  const session = new JsonlSessionStore({
    dir: path.join(evalsRoot, ".runs"),
    sessionId: `${item.name}-${Date.now()}`,
  });
  const started = Date.now();
  const result = await runTurn(item.input, {
    provider,
    registry: createToolRegistry(readOnlyTools),
    policy: createDefaultPolicy({ root: cwd }),
    session,
    model,
    cwd,
    maxSteps: 6,
    turnTimeoutMs: item.timeoutMs ?? 60_000,
    onEvent: (event) => events.push(event),
  });

  const toolCalls = events
    .filter((event): event is Extract<AgentEvent, { type: "tool.call" }> => event.type === "tool.call")
    .map((event) => event.call);
  const problems: string[] = [];
  for (const expected of item.expect.tools ?? []) {
    if (!usedTool(toolCalls, expected)) {
      problems.push(`没有按预期调用 ${expected.name}(${expected.argsIncludes ?? "*"})`);
    }
  }
  if (item.expect.forbidTools === true && toolCalls.length > 0) {
    problems.push(`不应该调用工具，实际调用了 ${toolCalls.map((call) => call.name).join("、")}`);
  }
  const finalText = result.text.toLowerCase();
  for (const needle of item.expect.textIncludes ?? []) {
    if (!finalText.includes(needle.toLowerCase())) problems.push(`回答中缺少 "${needle}"`);
  }
  if (result.reason !== "completed") problems.push(`turn 结束原因：${result.reason}`);

  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (problems.length === 0) {
    process.stdout.write(`PASS ${item.name} (${seconds}s)\n`);
    process.stdout.write(`     工具：${toolCalls.map((call) => call.name).join(" → ") || "无"}\n`);
    process.stdout.write(`     回答：${firstLine(result.text)}\n`);
    continue;
  }
  failures += 1;
  process.stdout.write(`FAIL ${item.name} (${seconds}s)\n`);
  for (const problem of problems) process.stdout.write(`     - ${problem}\n`);
  process.stdout.write(`     工具：${toolCalls.map((call) => call.name).join(" → ") || "无"}\n`);
  process.stdout.write(`     回答：${firstLine(result.text)}\n`);
}

process.stdout.write(failures === 0 ? "\n全部通过\n" : `\n${failures} 条失败\n`);
process.exit(failures === 0 ? 0 : 1);

function usedTool(
  calls: ToolCall[],
  expected: { name: string; argsIncludes?: string },
): boolean {
  return calls.some(
    (call) =>
      call.name === expected.name &&
      (expected.argsIncludes === undefined || call.arguments.includes(expected.argsIncludes)),
  );
}

function firstLine(text: string): string {
  const line = text.split("\n").find((candidate) => candidate.trim() !== "") ?? "";
  return line.length > 120 ? `${line.slice(0, 120)}…` : line;
}
