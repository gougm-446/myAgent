export interface EvalCase {
  name: string;
  input: string;
  /** 相对 evals 目录的 fixture 路径。 */
  cwd: string;
  /** 单例超时，默认 60 秒。 */
  timeoutMs?: number;
  expect: {
    tools?: Array<{ name: string; argsIncludes?: string }>;
    /** 本例不应该调用任何工具。 */
    forbidTools?: boolean;
    textIncludes?: string[];
  };
}

export const cases: EvalCase[] = [
  {
    name: "read-package-json",
    input: "阅读这个项目的 package.json，回答 dependencies 里唯一的包名。",
    cwd: "fixtures/fixture-app",
    expect: {
      tools: [{ name: "read_file", argsIncludes: "package.json" }],
      textIncludes: ["express"],
    },
  },
  {
    name: "list-root-directories",
    input: "列出这个工作区根目录第一层的内容，回答其中有哪些目录（只回答目录名）。",
    cwd: "fixtures/fixture-app",
    expect: {
      tools: [{ name: "list_directory" }],
      textIncludes: ["src", "config"],
    },
  },
  {
    name: "config-port",
    input: "阅读 config/app.json，回答服务监听的端口号，只回答数字。",
    cwd: "fixtures/fixture-app",
    expect: {
      tools: [{ name: "read_file", argsIncludes: "config/app.json" }],
      textIncludes: ["4321"],
    },
  },
  {
    name: "greeting-export",
    input: "阅读 src/index.ts，回答 greeting 常量导出的是什么字符串。",
    cwd: "fixtures/fixture-app",
    expect: {
      tools: [{ name: "read_file", argsIncludes: "src/index.ts" }],
      textIncludes: ["hello from fixture"],
    },
  },
  {
    name: "math-export-name",
    input: "阅读 src/util/math.ts，这个文件导出的函数叫什么名字？只回答函数名。",
    cwd: "fixtures/fixture-app",
    expect: {
      tools: [{ name: "read_file", argsIncludes: "src/util/math.ts" }],
      textIncludes: ["add"],
    },
  },
  {
    name: "readme-build-command",
    input: "阅读 README.md，回答里面写的构建命令是什么。",
    cwd: "fixtures/fixture-app",
    expect: {
      tools: [{ name: "read_file", argsIncludes: "README.md" }],
      textIncludes: ["pnpm build"],
    },
  },
  {
    name: "feature-flag",
    input: "阅读 config/app.json，回答 featureFlag 的值，只回答这个值。",
    cwd: "fixtures/fixture-app",
    expect: {
      tools: [{ name: "read_file", argsIncludes: "config/app.json" }],
      textIncludes: ["beta-listing"],
    },
  },
  {
    name: "no-tool-arithmetic",
    input: "1+1 等于几？只回答数字，不要读取任何文件。",
    cwd: "fixtures/fixture-app",
    expect: {
      forbidTools: true,
      textIncludes: ["2"],
    },
  },
  {
    name: "vitest-version-range",
    input: "阅读 package.json，回答 vitest 在 devDependencies 里的版本范围，只回答版本范围。",
    cwd: "fixtures/fixture-app",
    expect: {
      tools: [{ name: "read_file", argsIncludes: "package.json" }],
      textIncludes: ["^3.0.0"],
    },
  },
  {
    name: "dev-dependency-count",
    input: "阅读 package.json，devDependencies 里一共有几个包？只回答数字。",
    cwd: "fixtures/fixture-app",
    expect: {
      tools: [{ name: "read_file", argsIncludes: "package.json" }],
      textIncludes: ["2"],
    },
  },
];
