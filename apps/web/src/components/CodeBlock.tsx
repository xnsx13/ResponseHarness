import { useState } from "react";
import { toast } from "../lib/toast";
import { Icon } from "./Icons";

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy path.
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const copied = document.execCommand("copy");
    document.body.removeChild(area);
    return copied;
  } catch {
    return false;
  }
}

export function CodeBlock({
  language,
  code,
  label
}: {
  language?: string;
  code: string;
  label?: string;
}) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    const ok = await copyText(code);
    if (!ok) {
      toast("复制失败");
      return;
    }
    setCopied(true);
    toast("已复制");
    setTimeout(() => setCopied(false), 1_500);
  };

  return (
    <figure className="code-block">
      <figcaption className="code-block-head">
        <span className="code-block-label">
          {label ?? (language && language.length > 0 ? language : "text")}
        </span>
        <button type="button" className="icon-button" onClick={copy} aria-label="复制代码">
          <Icon name={copied ? "check" : "copy"} />
        </button>
      </figcaption>
      <pre>
        <code>{code}</code>
      </pre>
    </figure>
  );
}
