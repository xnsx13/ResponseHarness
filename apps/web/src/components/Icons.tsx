import type { SVGProps } from "react";

const PATHS: Record<string, string> = {
  plus: "M12 5v14M5 12h14",
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm10 2-4.35-4.35",
  chat: "M21 12a8 8 0 0 1-8 8H7l-4 3v-6.5A8 8 0 0 1 11 4h2a8 8 0 0 1 8 8Z",
  diff: "M7 4v12M7 20v-2M17 8v12M17 4v2M4 7h6M14 17h6",
  settings:
    "M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm8.4-2.6.1-1.9-.1-1.9 1.8-1.4-1.7-3-2.1.7a7.6 7.6 0 0 0-1.6-.9L16.5 3h-3.4l-.3 2.2c-.6.2-1.1.5-1.6.9l-2.1-.7-1.7 3 1.8 1.4-.1 1.9.1 1.9-1.8 1.4 1.7 3 2.1-.7c.5.4 1 .7 1.6.9l.3 2.2h3.4l.3-2.2c.6-.2 1.1-.5 1.6-.9l2.1.7 1.7-3-1.8-1.4Z",
  menu: "M4 7h16M4 12h16M4 17h16",
  close: "M6 6l12 12M18 6 6 18",
  send: "M4 12 20 4l-6 16-2.5-6.5L4 12Z",
  stop: "M7 7h10v10H7z",
  play: "M8 5v14l11-7-11-7Z",
  pause: "M9 5v14M15 5v14",
  copy: "M9 9h10v10H9zM5 15V5h10",
  check: "M5 12.5 10 17l9-10",
  chevronDown: "M6 9l6 6 6-6",
  chevronRight: "M9 6l6 6-6 6",
  file: "M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7l-4-4Zm0 0v4h4",
  folder: "M3 7a1 1 0 0 1 1-1h5l2 2h8a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7Z",
  trash: "M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13",
  alert: "M12 4 3 20h18L12 4Zm0 6v5m0 2.5v.5",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-13v5l3 2",
  refresh: "M20 12a8 8 0 1 1-2.6-5.9M20 4v4h-4",
  terminal: "M5 7l5 5-5 5m7 0h7",
  arrowDown: "M12 5v14m0 0-6-6m6 6 6-6"
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, ...props }: { name: IconName } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

export function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      H
    </span>
  );
}
