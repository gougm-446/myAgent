import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@my-agent/core": path.join(root, "packages/core/src/index.ts"),
      "@my-agent/memory": path.join(root, "packages/memory/src/index.ts"),
      "@my-agent/providers": path.join(root, "packages/providers/src/index.ts"),
      "@my-agent/tools": path.join(root, "packages/tools/src/index.ts"),
    },
  },
  test: {
    include: ["packages/*/test/**/*.test.ts"],
    environment: "node",
  },
});
