import { UI_STATUS_LABELS, type UiStatus } from "../lib/format";

export function StatusBadge({ status, compact = false }: { status: UiStatus; compact?: boolean }) {
  return (
    <span className={`badge badge-${status}${compact ? " badge-compact" : ""}`}>
      <span className="badge-dot" aria-hidden="true" />
      {UI_STATUS_LABELS[status]}
    </span>
  );
}
