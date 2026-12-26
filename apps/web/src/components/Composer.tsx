import { useEffect, useRef, useState } from "react";
import type { WorkflowConfig } from "@response-harness/core";
import { api } from "../api/client";
import { useHarness } from "../state/store";
import { Icon } from "./Icons";

interface ComposerProps {
  draft: string;
  onDraftChange: (value: string) => void;
  running: boolean;
}

const STEP_PRESETS = [2, 4, 8];

export function Composer({ draft, onDraftChange, running }: ComposerProps) {
  const { state, send, stop, setModel, setMaxSteps, setView } = useHarness();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const serverMaxSteps = state.health?.limits.maxSteps ?? 8;
  const [workflows, setWorkflows] = useState<WorkflowConfig[]>([]);
  const [workflowId, setWorkflowId] = useState("");

  useEffect(() => {
    let cancelled = false;
    void api
      .config()
      .then((snapshot) => {
        if (cancelled) return;
        const enabled = snapshot.workflows.filter((workflow) => workflow.enabled);
        setWorkflows(enabled);
        setWorkflowId((current) =>
          current === "" || enabled.some((workflow) => workflow.id === current) ? current : ""
        );
      })
      .catch(() => {
        // Workflow selection is optional; single-agent tasks stay available.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 160)}px`;
  }, [draft]);

  const enabledModels = state.models.filter((model) => model.enabled);
  const selectedModel = enabledModels.find((model) => model.id === state.modelId);
  const selectedWorkflow = workflows.find((workflow) => workflow.id === workflowId);
  const canSend =
    draft.trim().length > 0 && state.workspaceId !== "" && enabledModels.length > 0 && !running;

  const submit = () => {
    if (!canSend) return;
    const value = draft;
    onDraftChange("");
    void send(value, selectedWorkflow?.id);
  };

  const stepOptions = Array.from(
    new Set([...STEP_PRESETS.filter((value) => value < serverMaxSteps), serverMaxSteps])
  ).sort((left, right) => left - right);

  return (
    <div className="composer">
      {!state.workspaceId ? (
        <p className="composer-hint">请先在左侧选择或创建一个工作区。</p>
      ) : null}
      {enabledModels.length === 0 ? (
        <p className="composer-hint">
          尚未配置可用模型。
          <button type="button" className="link-button" onClick={() => setView("settings")}>
            前往设置
          </button>
        </p>
      ) : null}
      {selectedModel && selectedModel.kind !== "mock" && !selectedModel.hasKey ? (
        <p className="composer-hint">
          「{selectedModel.label}」还没有保存 API Key。
          <button type="button" className="link-button" onClick={() => setView("settings")}>
            配置密钥
          </button>
        </p>
      ) : null}
      {selectedWorkflow ? (
        <p className="composer-hint">
          将按工作流「{selectedWorkflow.name}」执行，可查看每个步骤的状态、决策与汇总结果。
        </p>
      ) : null}
      <div className="composer-box">
        <textarea
          ref={textareaRef}
          value={draft}
          rows={1}
          placeholder={
            selectedWorkflow
              ? "输入工作流任务描述，例如：检查项目并总结需要修改的地方"
              : "描述一个编程任务，例如：阅读工作区并说明入口文件"
          }
          aria-label="任务描述"
          onChange={(event) => onDraftChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
        />
        <div className="composer-toolbar">
          <label className="select">
            <span className="select-label">模型</span>
            <select
              value={state.modelId}
              onChange={(event) => setModel(event.target.value)}
              disabled={enabledModels.length === 0}
            >
              {enabledModels.length === 0 ? (
                <option value="">未配置</option>
              ) : (
                enabledModels.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.label}
                    {model.kind === "mock" ? "（Mock）" : ""}
                  </option>
                ))
              )}
            </select>
          </label>

          {workflows.length > 0 ? (
            <label className="select">
              <span className="select-label">工作流</span>
              <select value={workflowId} onChange={(event) => setWorkflowId(event.target.value)}>
                <option value="">单 Agent（默认）</option>
                {workflows.map((workflow) => (
                  <option key={workflow.id} value={workflow.id}>
                    {workflow.name} · v{workflow.version}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          <label className="select">
            <span className="select-label">最大步数</span>
            <select
              value={state.maxSteps ?? ""}
              onChange={(event) =>
                setMaxSteps(event.target.value === "" ? null : Number(event.target.value))
              }
            >
              <option value="">默认（{serverMaxSteps}）</option>
              {stepOptions.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>

          {running ? (
            <button type="button" className="button button-danger" onClick={() => void stop()}>
              <Icon name="stop" />
              停止
            </button>
          ) : (
            <button
              type="button"
              className="button button-primary"
              onClick={submit}
              disabled={!canSend}
              aria-label="发送"
            >
              <Icon name="send" />
              发送
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
