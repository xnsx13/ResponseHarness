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
  const [executionMode, setExecutionMode] = useState("");
  const [memoryMode, setMemoryMode] = useState<"default" | "on" | "off">("default");

  useEffect(() => {
    let cancelled = false;
    void api
      .config()
      .then((snapshot) => {
        if (cancelled) return;
        const enabled = snapshot.workflows.filter((workflow) => workflow.enabled);
        setWorkflows(enabled);
        setExecutionMode((current) =>
          current === "" ||
          current === "__multi_agent__" ||
          enabled.some((workflow) => workflow.id === current)
            ? current
            : ""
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
  const multiAgentSelected = executionMode === "__multi_agent__";
  const selectedWorkflow = multiAgentSelected
    ? undefined
    : workflows.find((workflow) => workflow.id === executionMode);
  const canSend =
    draft.trim().length > 0 && state.workspaceId !== "" && enabledModels.length > 0 && !running;

  const submit = () => {
    if (!canSend) return;
    const value = draft;
    onDraftChange("");
    const memoryOverride = memoryMode === "default" ? undefined : { enabled: memoryMode === "on" };
    void send(
      value,
      selectedWorkflow?.id,
      multiAgentSelected ? { requirePlanConfirmation: true } : undefined,
      memoryOverride
    );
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
      {multiAgentSelected ? (
        <p className="composer-hint">
          将以多智能体模式执行：先生成子任务计划并等待你确认（可修改或拒绝），子 Agent 在父 Agent
          的工具、审批与预算边界内并行/串行执行，最后由主 Agent 汇总。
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
              : multiAgentSelected
                ? "输入需要拆解协作的任务，例如：并行分析模块结构并分别实现独立子模块"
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
          <label
            className="select"
            title="记忆默认关闭；可在此为单次任务覆盖全局记忆开关（工作流/多智能体任务暂不注入记忆）"
          >
            <span className="select-label">记忆</span>
            <select
              aria-label="记忆开关"
              value={memoryMode}
              onChange={(event) => setMemoryMode(event.target.value as "default" | "on" | "off")}
            >
              <option value="default">跟随全局</option>
              <option value="on">本次开启</option>
              <option value="off">本次关闭</option>
            </select>
          </label>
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

          <label className="select">
            <span className="select-label">执行方式</span>
            <select
              value={executionMode}
              onChange={(event) => setExecutionMode(event.target.value)}
            >
              <option value="">单 Agent（默认）</option>
              <option value="__multi_agent__">多智能体（确认计划后并行协作）</option>
              {workflows.map((workflow) => (
                <option key={workflow.id} value={workflow.id}>
                  工作流：{workflow.name} · v{workflow.version}
                </option>
              ))}
            </select>
          </label>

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
