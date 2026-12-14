export { describeError, readPathArg, resolveInside } from "./paths.js";
export { readFileTool } from "./read-file.js";
export { listDirectoryTool } from "./list-directory.js";

import { listDirectoryTool } from "./list-directory.js";
import { readFileTool } from "./read-file.js";

/** Phase 0 只读工具集，写工具要等策略与审批链路就绪后再加。 */
export const readOnlyTools = [readFileTool, listDirectoryTool];
