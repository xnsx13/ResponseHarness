import { useEffect, useRef, useState } from "react";
import { isActiveState, uiStatusFor } from "../lib/format";
import { useHarness } from "../state/store";
import { Composer } from "./Composer";
import { BrandMark, Icon } from "./Icons";
import { StatusBadge } from "./StatusBadge";
import { TaskItem } from "./TaskItem";

const SUGGESTIONS = [
  "阅读工作区，列出主要文件并说明它们的作用。",
  "找到项目入口文件，解释它做了什么。",
  "在工作区写一个 README.md，说明项目结构。"
];

export function ChatPanel() {
  const { state, tasks, activeSession, setView } = useHarness();
  const [draft, setDraft] = useState("");
  const scrollerRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const [unread, setUnread] = useState(0);

  const lastTask = tasks[tasks.length - 1];
  const signature = tasks.map((task) => `${task.id}:${task.lastSeq}:${task.state}`).join("|");

  useEffect(() => {
    const element = scrollerRef.current;
    if (!element) return;
    if (stickRef.current) {
      element.scrollTop = element.scrollHeight;
      setUnread(0);
    } else {
      setUnread((current) => current + 1);
    }
  }, [signature]);

  useEffect(() => {
    stickRef.current = true;
    setUnread(0);
    const element = scrollerRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [state.activeSessionId]);

  const handleScroll = () => {
    const element = scrollerRef.current;
    if (!element) return;
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
    stickRef.current = distance <= 80;
    if (stickRef.current) setUnread(0);
  };

  const scrollToBottom = () => {
    const element = scrollerRef.current;
    if (!element) return;
    element.scrollTo({ top: element.scrollHeight, behavior: "smooth" });
    stickRef.current = true;
    setUnread(0);
  };

  return (
    <div className="chat">
      <header className="chat-head">
        <div className="chat-title-group">
          <h1 className="chat-title">{activeSession?.title ?? "新任务"}</h1>
          <span className="chip">{state.workspaceId || "未选择工作区"}</span>
        </div>
        {lastTask ? <StatusBadge status={uiStatusFor(lastTask.state)} /> : null}
      </header>

      <div className="chat-scroll">
        <div className="chat-body" ref={scrollerRef} onScroll={handleScroll}>
          {tasks.length === 0 ? (
            <div className="welcome">
              <BrandMark />
              <h2>Response Harness</h2>
              {state.models.length === 0 ? (
                <div className="welcome-setup">
                  <p>
                    首次使用需要连接一个模型服务。你可以填写自己的 DeepSeek / OpenAI
                    兼容接口密钥，或先用内置 Mock 离线体验；密钥只保存在本机。
                  </p>
                  <button
                    type="button"
                    className="button button-primary"
                    onClick={() => setView("settings")}
                  >
                    配置模型
                  </button>
                </div>
              ) : (
                <p>
                  提交一个编程任务，Agent
                  会在限定的工作区内读取、执行命令并修改文件；写文件与命令执行前会请求审批，每次文件变更都可以接受或回滚。
                </p>
              )}
              {state.workspaces.length === 0 ? (
                <p className="welcome-note">
                  还没有工作区：请在左侧点击「新建工作区」，或通过「文件 →
                  选择工作区根目录…」打开本机目录。
                </p>
              ) : null}
              <div className="suggestions">
                {SUGGESTIONS.map((text) => (
                  <button
                    key={text}
                    type="button"
                    className="suggestion"
                    onClick={() => setDraft(text)}
                  >
                    {text}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            tasks.map((task) => <TaskItem key={task.id} task={task} />)
          )}
        </div>

        {unread > 0 ? (
          <button type="button" className="scroll-bottom" onClick={scrollToBottom}>
            <Icon name="arrowDown" />
            回到底部
            <span className="scroll-count">{unread}</span>
          </button>
        ) : null}
      </div>

      <Composer
        draft={draft}
        onDraftChange={setDraft}
        running={tasks.some((task) => isActiveState(task.state))}
      />
    </div>
  );
}
