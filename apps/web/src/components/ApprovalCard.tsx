import { useState } from "react";
import type { ApprovalInfo, ApprovalValue } from "@response-harness/core";
import { APPROVAL_VALUE_LABELS } from "../lib/format";
import { useHarness } from "../state/store";
import { Icon } from "./Icons";

export function ApprovalCard({ taskId, approval }: { taskId: string; approval: ApprovalInfo }) {
  const { respondApproval } = useHarness();
  const [busy, setBusy] = useState(false);
  const pending = approval.status === "pending";
  const canRemember = approval.riskLevel !== "L2";

  const decide = async (value: ApprovalValue) => {
    setBusy(true);
    await respondApproval(taskId, approval.id, value);
    setBusy(false);
  };

  return (
    <section className={`approval-card${pending ? " approval-pending" : ""}`}>
      <header className="approval-head">
        <Icon name="alert" />
        <span className="approval-title">需要审批：{approval.toolName}</span>
        <span className="chip">{approval.riskLevel}</span>
      </header>

      <code className="tool-args">{approval.argsPreview}</code>

      {pending ? (
        <div className="approval-actions">
          <button
            type="button"
            className="button button-primary"
            disabled={busy}
            onClick={() => void decide("allow")}
          >
            <Icon name="check" />
            允许一次
          </button>
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={() => void decide("allow_always")}
            hidden={!canRemember}
          >
            始终允许该工具
          </button>
          <button
            type="button"
            className="button button-danger"
            disabled={busy}
            onClick={() => void decide("deny")}
          >
            拒绝
          </button>
        </div>
      ) : null}
      {pending && !canRemember ? (
        <p className="approval-resolved">命令类工具仅支持单次授权，每次执行都需要审批。</p>
      ) : null}
      {!pending ? (
        <p className="approval-resolved">
          已处理：{APPROVAL_VALUE_LABELS[approval.value ?? ""] ?? approval.value ?? "未知"}
        </p>
      ) : null}
    </section>
  );
}
