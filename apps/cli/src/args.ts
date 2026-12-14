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
  /** 指定会话 id；不给时按启动时间生成。 */
  sessionId: string | undefined;
  resume: boolean;
  maxSteps: number;
  /** 单次请求的上下文预算，默认由 core 决定。 */
  contextLimit: number | undefined;
  /** 关闭超限时的模型摘要，退回直接省略。 */
  noSummary: boolean;
  timeoutSeconds: number | undefined;
  /** 自动批准写文件与执行命令。 */
  yes: boolean;
  /** run_command 的命令前缀白名单。 */
  allowCommands: string[];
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
  let sessionId: string | undefined = process.env.MY_AGENT_SESSION;
  let resume = false;
  let maxSteps = 20;
  let contextLimit: number | undefined;
  let noSummary = false;
  let timeoutSeconds: number | undefined;
  let yes = false;
  const allowCommands = (process.env.MY_AGENT_ALLOW_COMMANDS ?? "")
    .split(/[,\n]/)
    .map((item) => item.trim())
    .filter((item) => item !== "");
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
      case "--session":
        sessionId = next(index + 1, arg);
        index += 1;
        break;
      case "--resume":
        resume = true;
        break;
      case "--max-steps":
        maxSteps = Number.parseInt(next(index + 1, arg), 10);
        index += 1;
        break;
      case "--context-limit": {
        const value = Number.parseInt(next(index + 1, arg), 10);
        if (!Number.isFinite(value) || value <= 0) {
          throw new Error("--context-limit 必须是正整数");
        }
        contextLimit = value;
        index += 1;
        break;
      }
      case "--no-summary":
        noSummary = true;
        break;
      case "--timeout": {
        const value = Number.parseFloat(next(index + 1, arg));
        if (!Number.isFinite(value) || value <= 0) throw new Error("--timeout 必须是正数（秒）");
        timeoutSeconds = value;
        index += 1;
        break;
      }
      case "-y":
      case "--yes":
        yes = true;
        break;
      case "--allow-command": {
        const value = next(index + 1, arg).trim();
        if (value === "") throw new Error("--allow-command 不能为空");
        allowCommands.push(value);
        index += 1;
        break;
      }
      case "--verbose":
        verbose = true;
        break;
      default:
        if (arg.startsWith("--")) throw new Error(`未知参数：${arg}`);
        words.push(arg);
    }
  }

  if (!Number.isFinite(maxSteps) || maxSteps <= 0) throw new Error("--max-steps 必须是正整数");
  if (sessionId !== undefined) {
    if (sessionId.trim() === "" || /[/\\]/.test(sessionId) || sessionId.includes("..")) {
      throw new Error("--session 只能使用不含路径分隔符的会话名");
    }
  }

  return {
    prompt: words.join(" ").trim(),
    cwd,
    model,
    api,
    baseUrl,
    apiKey,
    headers,
    sessionDir,
    sessionId,
    resume,
    maxSteps,
    contextLimit,
    noSummary,
    timeoutSeconds,
    yes,
    allowCommands,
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
    "my-agent — 开发 Agent（Phase 1）",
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
    "  --session <id>       指定会话名；配合 --resume 恢复该会话",
    "  --resume             恢复最近的会话（或 --session 指定的会话）",
    "  --max-steps <n>      单轮最多步数，默认 20",
    "  --context-limit <n>  单次请求上下文预算（tokens 估算）",
    "  --no-summary         超限时直接省略旧消息，不调用模型做摘要",
    "  --timeout <秒>       单轮总超时，超时以 aborted 结束",
    "  -y, --yes            自动批准写入与命令执行（非交互环境必须显式开启）",
    "  --allow-command <前缀>  允许 run_command 执行的前缀，可重复",
    "  --verbose            打印全部事件",
    "  -h, --help           显示帮助",
    "",
    "环境变量",
    "  MY_AGENT_BASE_URL / MY_AGENT_API_KEY / MY_AGENT_MODEL / MY_AGENT_API",
    "  MY_AGENT_HEADERS     额外请求头，JSON 对象",
    "  MY_AGENT_SESSION     会话名，等价于 --session",
    "  MY_AGENT_ALLOW_COMMANDS  命令白名单，逗号分隔",
    "",
    "示例",
    "  MY_AGENT_BASE_URL=http://127.0.0.1:65534/api/saas/openai/v1 \\",
    '    my-agent --cwd . "这个项目用了哪些依赖？"',
    '  my-agent --api mock --cwd . "演示一次工具调用"',
    "  my-agent --cwd . --resume",
    "  my-agent --cwd . --session refactor --resume --timeout 120",
    '  my-agent --cwd . -y --allow-command "pnpm test" "修一下这个 bug"',
    "",
  ].join("\n");
}
