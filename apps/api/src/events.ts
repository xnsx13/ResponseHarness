import type { TaskEvent } from "@response-harness/core";

type Listener = (event: TaskEvent) => void;

/** In-process fan-out of persisted task events to live SSE subscribers. */
export class EventHub {
  private readonly listeners = new Map<string, Set<Listener>>();

  subscribe(taskId: string, listener: Listener): () => void {
    const existing = this.listeners.get(taskId) ?? new Set<Listener>();
    existing.add(listener);
    this.listeners.set(taskId, existing);
    return () => {
      const current = this.listeners.get(taskId);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) this.listeners.delete(taskId);
    };
  }

  publish(event: TaskEvent): void {
    const listeners = this.listeners.get(event.taskId);
    if (!listeners) return;
    for (const listener of [...listeners]) {
      try {
        listener(event);
      } catch {
        // A broken subscriber must not break the task.
      }
    }
  }
}
