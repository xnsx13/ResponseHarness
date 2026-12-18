import { RuntimeEngine, type RuntimeEngineDeps } from "./runtime/runtime-engine.js";

export type TaskRunnerDeps = RuntimeEngineDeps;

/**
 * Compatibility alias kept for earlier imports. All task execution now goes
 * through RuntimeEngine (the unified Stage 2 execution entry point).
 */
export class TaskRunner extends RuntimeEngine {}
