import { useEffect, useRef } from "react";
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

  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 160)}px`;
  }, [draft]);

  const canSend =
    draft.trim().length > 0 && state.workspaceId !== "" && state.models.length > 0 && !running;

  const submit = () => {
    if (!canSend) return;
    const value = draft;
    onDraftChange("");
    void send(value);
  };

  const stepOptions = Array.from(
    new Set([...STEP_PRESETS.filter((value) => value < serverMaxSteps), serverMaxSteps])
  ).sort((left, right) => left - right);

  return (
    <div className="composer">
      {!state.workspaceId ? (
        <p className="composer-hint">请先在左侧选择或创建一个工作区。</p>
      ) : null}
      {state.models.length === 0 ? (
        <p className="composer-hint">
          尚未配置模型。
          <button type="button" className="link-button" onClick={() => setView("settings")}>
            前往设置
          </button>
        </p>
      ) : null}
      <div className="composer-box">
        <textarea
          ref={textareaRef}
          value={draft}
          rows={1}
          placeholder="描述一个编程任务，例如：阅读工作区并说明入口文件"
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
              disabled={state.models.length === 0}
            >
              {state.models.length === 0 ? (
                <option value="">未配置</option>
              ) : (
                state.models.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.label}
                    {model.kind === "mock" ? "（Mock）" : ""}
                  </option>
                ))
              )}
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
