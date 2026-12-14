import path from "node:path";

export function resolveInside(root: string, target: string): string {
  const absolute = path.resolve(root, target);
  const relative = path.relative(root, absolute);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`路径超出工作区：${target}`);
  }
  return absolute;
}

export function readPathArg(args: unknown): string {
  if (typeof args !== "object" || args === null) return ".";
  const pathArg = (args as { path?: unknown }).path;
  return typeof pathArg === "string" && pathArg !== "" ? pathArg : ".";
}

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
