export interface EvalCase {
  name: string;
  input: string;
  /** 相对 evals 目录的 fixture 路径。 */
  cwd: string;
  expect: {
    tools?: Array<{ name: string; argsIncludes?: string }>;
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
];
