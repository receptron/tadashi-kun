import { chooseBackend, hasApiCredential, type BackendRequest } from "./backend.js";

// Kept in step with "engines" in package.json; a test compares the two.
export const MIN_NODE_MAJOR = 24;

export type LeanFound = { found: false } | { found: true; path: string; version: string | null };

export type Prerequisites = {
  nodeVersion: string;
  lean: LeanFound;
  request: BackendRequest;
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
  api: "Claude の API（認証情報を見つけただけで、通るかまでは試していません）",
  claude: "Claude Code（claude コマンド）",
};

// The SDK also reads what `ant auth login` saved, which doctor does not open.
const API_BY_LOGIN =
  "Claude の API を、ant auth login で入った認証情報で使います（ANTHROPIC_API_KEY・ANTHROPIC_AUTH_TOKEN はありません。入っていなければ、調べるときに止まります）";

const NO_MODEL_LINES = [
  "言語モデルが無いと、新しい文章を調べられません（check・ask・formalize）。保存済みの論理式を verify で調べ直すだけなら要りません",
  "質問だけを試すなら tadashi-kun ask <文章> --no-llm",
];

const modelItem = (prerequisites: Prerequisites): Item => {
  const { request, env, claudeAvailable } = prerequisites;
  const choice = chooseBackend(request, env, claudeAvailable);
  if (choice.ok && choice.backend === "api" && !hasApiCredential(env))
    return { name: "言語モデル", status: "ok", lines: [API_BY_LOGIN] };
  if (choice.ok)
    return {
      name: "言語モデル",
      status: "ok",
      lines: [`${BACKEND_NAMES[choice.backend]}を使います`],
    };
  return { name: "言語モデル", status: "missing", lines: [choice.message, ...NO_MODEL_LINES] };
};

const LEAN_INSTALL = "入れ方は https://lean-lang.org/install/ にあります";
const SKIP_LEAN =
  "直すまでは、check や verify に --no-lean を付けると Lean での確認を省いて調べられます";
// tadashi-kun writes Lean 4; Lean 3 or another program answering --version cannot check it.
const LEAN_4 = /^Lean \(version 4\./;

const brokenLean = (problem: string): Item => ({
  name: "Lean",
  status: "missing",
  lines: [`${problem}。このままでは Lean での確認で止まります`, SKIP_LEAN, LEAN_INSTALL],
});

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
  if (lean.version === null) return brokenLean(`${lean.path} を動かせませんでした`);
  if (!LEAN_4.test(lean.version))
    return brokenLean(`${lean.path} は Lean 4 ではないようです（「${lean.version}」と答えました）`);
  return { name: "Lean", status: "ok", lines: [`${lean.version}（${lean.path}）`] };
};

const itemText = (item: Item): string =>
  [`${MARKS[item.status]} ${item.name}`, ...item.lines.map((line) => `    ${line}`)].join("\n");

const summary = (ready: boolean, items: Item[]): string => {
  if (!ready) return "このままでは調べられません。× の付いたものを用意してください。";
  return items.some((item) => item.status === "optional")
    ? "使えます。△ の付いたものを用意すると、結果をもっと確かめられます。"
    : "使えます。必要なものはすべてそろっています。";
};

// The summary comes first so a reader who stops after one line still knows whether to go on.
export const doctorReport = (prerequisites: Prerequisites): DoctorReport => {
  const items = [
    nodeItem(prerequisites.nodeVersion),
    modelItem(prerequisites),
    leanItem(prerequisites.lean),
  ];
  const ready = items.every((item) => item.status !== "missing");
  return { ready, text: [summary(ready, items), "", ...items.map(itemText)].join("\n") };
};
