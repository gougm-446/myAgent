const MAX_DIFF_CHARS = 4_000;
const CONTEXT_LINES = 2;

/**
 * 审批展示用的简化 diff：折叠公共前后缀，只展示变化附近的上下文。
 * 不追求与 git diff 完全一致，够审批人判断改了什么即可。
 */
export function formatDiff(file: string, before: string, after: string): string {
  if (before === after) return "（内容无变化）";
  const beforeLines = splitLines(before);
  const afterLines = splitLines(after);

  let start = 0;
  while (
    start < beforeLines.length &&
    start < afterLines.length &&
    beforeLines[start] === afterLines[start]
  ) {
    start += 1;
  }

  let endBefore = beforeLines.length;
  let endAfter = afterLines.length;
  while (
    endBefore > start &&
    endAfter > start &&
    beforeLines[endBefore - 1] === afterLines[endAfter - 1]
  ) {
    endBefore -= 1;
    endAfter -= 1;
  }

  const from = Math.max(0, start - CONTEXT_LINES);
  const toBefore = Math.min(beforeLines.length, endBefore + CONTEXT_LINES);
  const toAfter = Math.min(afterLines.length, endAfter + CONTEXT_LINES);
  const lines = [
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -${from + 1},${toBefore - from} +${from + 1},${toAfter - from} @@`,
  ];
  for (let index = from; index < start; index += 1) lines.push(` ${beforeLines[index] ?? ""}`);
  for (let index = start; index < endBefore; index += 1) lines.push(`-${beforeLines[index] ?? ""}`);
  for (let index = start; index < endAfter; index += 1) lines.push(`+${afterLines[index] ?? ""}`);
  for (let index = endBefore; index < toBefore; index += 1) {
    lines.push(` ${beforeLines[index] ?? ""}`);
  }

  const text = lines.join("\n");
  return text.length > MAX_DIFF_CHARS ? `${text.slice(0, MAX_DIFF_CHARS)}\n…（diff 已截断）` : text;
}

function splitLines(text: string): string[] {
  return text === "" ? [] : text.split("\n");
}
