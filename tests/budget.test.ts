import { describe, expect, it } from "vitest";
import { BudgetTracker, DEFAULT_AGENT_BUDGET, resolveBudget } from "@response-harness/core";

describe("BudgetTracker", () => {
  it("stops on the step budget before sending another model request", () => {
    const tracker = new BudgetTracker({
      ...DEFAULT_AGENT_BUDGET,
      maxSteps: 1,
      maxModelRequests: 5
    });

    expect(tracker.checkBeforeModelRequest()).toBeNull();
    tracker.beginModelRequest();
    expect(tracker.checkBeforeModelRequest()).toBe("max_steps");
    expect(tracker.steps).toBe(1);
    expect(tracker.modelRequests).toBe(1);
  });

  it("stops on the model request budget even when steps remain", () => {
    const tracker = new BudgetTracker({
      ...DEFAULT_AGENT_BUDGET,
      maxSteps: 5,
      maxModelRequests: 1
    });

    tracker.beginModelRequest();
    expect(tracker.checkBeforeModelRequest()).toBe("max_model_requests");
  });

  it("stops on the tool-call budget", () => {
    const tracker = new BudgetTracker({ ...DEFAULT_AGENT_BUDGET, maxToolCalls: 2 });

    expect(tracker.checkBeforeToolCall()).toBeNull();
    tracker.beginToolCall();
    tracker.beginToolCall();
    expect(tracker.checkBeforeToolCall()).toBe("max_tool_calls");
  });

  it("ignores the token budget when it is disabled", () => {
    const tracker = new BudgetTracker({ ...DEFAULT_AGENT_BUDGET, maxTotalTokens: null });

    expect(tracker.recordUsage(1_000_000)).toBeNull();
    expect(tracker.totalTokens).toBe(1_000_000);
  });

  it("stops once cumulative tokens exceed the budget", () => {
    const tracker = new BudgetTracker({ ...DEFAULT_AGENT_BUDGET, maxTotalTokens: 100 });

    expect(tracker.recordUsage(60)).toBeNull();
    expect(tracker.recordUsage(60)).toBe("max_tokens");
    expect(tracker.totalTokens).toBe(120);
  });

  it("allows repeated edits to the same file but limits distinct files", () => {
    const tracker = new BudgetTracker({ ...DEFAULT_AGENT_BUDGET, maxChangedFiles: 2 });

    expect(tracker.reserveChange("a.ts")).toBeNull();
    expect(tracker.reserveChange("a.ts")).toBeNull();
    expect(tracker.reserveChange("b.ts")).toBeNull();
    expect(tracker.reserveChange("c.ts")).toBe("max_changed_files");
    expect([...tracker.changedFiles]).toEqual(["a.ts", "b.ts"]);
  });

  it("merges overrides onto the default budget", () => {
    expect(resolveBudget({ maxSteps: 3 })).toEqual({ ...DEFAULT_AGENT_BUDGET, maxSteps: 3 });
  });
});
