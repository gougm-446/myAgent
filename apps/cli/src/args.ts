import process from "node:process";

export type ApiKind = "responses" | "chat" | "mock";

export interface CliOptions {
  prompt: string;
  cwd: string;
  model: string;
  api: ApiKind;
  baseUrl: string | undefined;
  apiKey: string | undefined;
  headers: Record<string, string> | undefined;
  sessionDir: string;
  maxSteps: number;
  verbose: boolean;
}

export const DEFAULT_MODEL = "GLM-5.4";
export const DEFAULT_SESSION_DIR = ".my-agent/sessions";

export function parseArgs(argv: string[]): CliOptions {
  let cwd = process.env.MY_AGENT_CWD ?? process.cwd();
  let model = process.env.MY_AGENT_MODEL ?? DEFAULT_MODEL;
  let api = (process.env.MY_AGENT_API ?? "responses") as ApiKind;
  let baseUrl = process.env.MY_AGENT_BASE_URL;
  let apiKey = process.env.MY_AGENT_API_KEY;
  let sessionDir = process.env.MY_AGENT_SESSION_DIR ?? DEFAULT_SESSION_DIR;
  let maxSteps = 20;
  let verbose = false;
  const headers = parseHeaders(process.env.MY_AGENT_HEADERS);
  const words: string[] = [];

  const next = (index: number, flag: string): string => {
    const value = argv[index];
    if (value === undefined) throw new Error(`${flag} 缺少取值`);
    return value;
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] as string;
    switch (arg) {
      case "-h":
      case "--help":
        process.stdout.write(helpText());
        process.exit(0);
      case "--cwd":
        cwd = next(index + 1, arg);
        index += 1;
        break;
      case "--model":
        model = next(index + 1, arg);
        index += 1;
        break;
      case "--api": {
        const value = next(index + 1, arg);
        if (value !== "responses" && value !== "chat" && value !== "mock") {
          throw new Error(`--api 只支持 responses / chat / mock，收到 ${value}`);
        }
        api = value;
        index += 1;
        break;
      }
      case "--base-url":
        baseUrl = next(index + 1, arg);
        index += 1;
        break;
      case "--api-key":
        apiKey = next(index + 1, arg);
        index += 1;
        break;
      case "--session-dir":
        sessionDir = next(index + 1, arg);
        index += 1;
        break;
      case "--max-steps":
        maxSteps = Number.parseInt(next(index + 1, arg), 10);
        index += 1;
        break;
      case "--verbose":
        verbose = true;
        break;
      default:
        if (arg.startsWith("--")) throw new Error(`未知参数：${arg}`);
        words.push(arg);
    }
  }

  if (!Number.isFinite(maxSteps) || maxSteps <= 0) throw new Error("--max-steps 必须是正整数");

  return {
    prompt: words.join(" ").trim(),
    cwd,
    model,
    api,
    baseUrl,
    apiKey,
    headers,
    sessionDir,
    maxSteps,
    verbose,
  };
}

function parseHeaders(raw: string | undefined): Record<string, string> | undefined {
  if (raw === undefined || raw.trim() === "") return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("MY_AGENT_HEADERS 必须是 JSON 对象");
  }
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("MY_AGENT_HEADERS 必须是 JSON 对象");
  }
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value === "string") headers[key] = value;
  }
  return headers;
}

export function helpText(): string {
  return [
    "my-agent — 开发 Agent（Phase 0）",
    "",
    "用法",
    "  my-agent [选项] [问题]",
    "  不带问题进入交互模式，输入 exit 退出。",
    "",
    "选项",
    "  --cwd <dir>          工作区根目录，默认当前目录",
    `  --model <name>       模型名，默认 ${DEFAULT_MODEL}`,
    "  --api <kind>         responses | chat | mock，默认 responses",
    "  --base-url <url>     模型服务根地址",
    "  --api-key <key>      Authorization Bearer 使用的密钥",
    `  --session-dir <dir>  事件日志目录，默认 ${DEFAULT_SESSION_DIR}`,
    "  --max-steps <n>      单轮最多步数，默认 20",
    "  --verbose            打印全部事件",
    "  -h, --help           显示帮助",
    "",
    "环境变量",
    "  MY_AGENT_BASE_URL / MY_AGENT_API_KEY / MY_AGENT_MODEL / MY_AGENT_API",
    "  MY_AGENT_HEADERS     额外请求头，JSON 对象",
    "",
    "示例",
    "  MY_AGENT_BASE_URL=http://127.0.0.1:65534/api/saas/openai/v1 \\",
    '    my-agent --cwd . "这个项目用了哪些依赖？"',
    '  my-agent --api mock --cwd . "演示一次工具调用"',
    "",
  ].join("\n");
}
