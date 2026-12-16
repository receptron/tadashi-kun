import { chooseBackend } from "./backend.js";

// Kept in step with "engines" in package.json; a test compares the two.
export const MIN_NODE_MAJOR = 24;

export type LeanFound = { found: false } | { found: true; path: string; version: string | null };

export type Prerequisites = {
  nodeVersion: string;
  lean: LeanFound;
  env: Record<string, string | undefined>;
  claudeAvailable: boolean;
};

type Status = "ok" | "missing" | "optional";

type Item = { name: string; status: Status; lines: string[] };

export type DoctorReport = { ready: boolean; text: string };

const MARKS: Record<Status, string> = { ok: "○", missing: "×", optional: "△" };

const nodeMajor = (version: string): number | null => {
  const major = /^v?(\d+)\./.exec(version)?.[1];
  return major === undefined ? null : Number.parseInt(major, 10);
};

const nodeItem = (version: string): Item => {
  const major = nodeMajor(version);
  if (major !== null && major >= MIN_NODE_MAJOR)
    return { name: "Node.js", status: "ok", lines: [`バージョン ${version}`] };
  return {
    name: "Node.js",
    status: "missing",
    lines: [
      `バージョン ${version} です。${MIN_NODE_MAJOR} 以上が要ります`,
      "https://nodejs.org/ja から新しいものを入れてください",
    ],
  };
};

const BACKEND_NAMES = {
  api: "Claude の API（ANTHROPIC_API_KEY）",
  claude: "Claude Code（claude コマンド）",
};

const modelItem = (env: Record<string, string | undefined>, claudeAvailable: boolean): Item => {
  const choice = chooseBackend("auto", env, claudeAvailable);
  if (choice.ok)
    return {
      name: "言語モデル",
      status: "ok",
      lines: [`${BACKEND_NAMES[choice.backend]}を使います`],
    };
  return {
    name: "言語モデル",
    status: "missing",
    lines: [
      "Claude の API の認証情報（ANTHROPIC_API_KEY）も、Claude Code（claude コマンド）も見つかりません",
      "どちらかを用意してください。言語モデルなしで試すだけなら --no-llm を付けます",
    ],
  };
};

const LEAN_INSTALL = "入れ方は https://lean-lang.org/install/ にあります";

const leanItem = (lean: LeanFound): Item => {
  if (!lean.found)
    return {
      name: "Lean",
      status: "optional",
      lines: [
        "見つかりません。無くても使えますが、結果を Lean で確かめる段階を省きます",
        LEAN_INSTALL,
      ],
    };
  if (lean.version === null)
    return {
      name: "Lean",
      status: "optional",
      lines: [
        `${lean.path} を動かせませんでした。場所が合っているかを確かめるか、入れ直してください`,
        LEAN_INSTALL,
      ],
    };
  return { name: "Lean", status: "ok", lines: [`${lean.version}（${lean.path}）`] };
};

const itemText = (item: Item): string =>
  [`${MARKS[item.status]} ${item.name}`, ...item.lines.map((line) => `    ${line}`)].join("\n");

const summary = (ready: boolean, items: Item[]): string => {
  if (!ready) return "使う前に、× の付いたものを用意してください。";
  return items.some((item) => item.status === "optional")
    ? "使えます。△ の付いたものを用意すると、結果をもっと確かめられます。"
    : "使えます。必要なものはすべてそろっています。";
};

// The summary comes first so a reader who stops after one line still knows whether to go on.
export const doctorReport = (prerequisites: Prerequisites): DoctorReport => {
  const items = [
    nodeItem(prerequisites.nodeVersion),
    modelItem(prerequisites.env, prerequisites.claudeAvailable),
    leanItem(prerequisites.lean),
  ];
  const ready = items.every((item) => item.status !== "missing");
  return { ready, text: [summary(ready, items), "", ...items.map(itemText)].join("\n") };
};
