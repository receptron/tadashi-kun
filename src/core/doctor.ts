import { hideSecrets, secretsIn } from "./secrets.js";
import { sentences } from "./sentences.js";
import {
  chooseBackend,
  hasApiCredential,
  type BackendName,
  type BackendRequest,
  type CommandCheck,
} from "./backend.js";

// Kept in step with "engines" in package.json; a test compares the two.
export const MIN_NODE_MAJOR = 24;

// answer: what the command printed for --version, or null when it did not run.
export type LeanFound = { found: false } | { found: true; path: string; answer: string | null };

export type Prerequisites = {
  nodeVersion: string;
  lean: LeanFound;
  request: BackendRequest;
  env: Record<string, string | undefined>;
  commands: CommandCheck;
};

// "unchecked": usable as far as doctor can tell, but the part that decides it is not looked at.
type Status = "ok" | "missing" | "optional" | "unchecked";

type Item = { name: string; status: Status; lines: string[] };

export type DoctorReport = { ready: boolean; text: string };

const MARKS: Record<Status, string> = { ok: "○", missing: "×", optional: "△", unchecked: "？" };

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

const BACKEND_NAMES: Record<BackendName, string> = {
  api: "Claude の API（認証情報を見つけただけで、通るかまでは試していません）",
  claude: "Claude Code（claude コマンド）",
  openai: "OpenAI の API（キーを見つけただけで、通るかまでは試していません）",
  codex: "Codex（codex コマンド）",
};

const WEB_PROTOCOLS = ["http:", "https:"];
const UNREADABLE_URL = "（URL として読めません）";

// A base URL may carry a user name, a password or a key in its query; the origin and path have none.
// Other schemes are not shown at all: "user:pass@host" parses as scheme "user" with no host.
export const shownBaseUrl = (value: string): string => {
  if (!URL.canParse(value)) return UNREADABLE_URL;
  const url = new URL(value);
  if (!WEB_PROTOCOLS.includes(url.protocol) || url.host.length === 0) return UNREADABLE_URL;
  return `${url.origin}${url.pathname}`;
};

const baseUrlLines = (backend: BackendName, env: Record<string, string | undefined>): string[] => {
  const baseUrl = (env.OPENAI_BASE_URL ?? "").trim();
  return backend === "openai" && baseUrl.length > 0
    ? [`接続先: ${hideSecrets(shownBaseUrl(baseUrl), secretsIn(env))}（OPENAI_BASE_URL）`]
    : [];
};

// The SDK also finds credentials doctor does not open (what `ant auth login` saved, a profile).
const API_UNCHECKED_LINES = [
  "Claude の API を使います。ただし ANTHROPIC_API_KEY・ANTHROPIC_AUTH_TOKEN が無いので、使える認証情報があるかはここでは確かめていません",
  "止まるときは、ant auth login などで使える認証情報を用意してください",
];

const NO_MODEL_LINES = [
  "言語モデルが無いと、新しい文章を調べられません（check・ask・formalize）。保存済みの論理式を verify で調べ直すだけなら要りません",
  "質問だけを試すなら tadashi-kun ask <文章> --no-llm",
];

const modelItem = (prerequisites: Prerequisites): Item => {
  const { request, env, commands } = prerequisites;
  const choice = chooseBackend(request, env, commands);
  if (choice.ok && choice.backend === "api" && !hasApiCredential(env))
    return { name: "言語モデル", status: "unchecked", lines: API_UNCHECKED_LINES };
  if (choice.ok)
    return {
      name: "言語モデル",
      status: "ok",
      lines: [`${BACKEND_NAMES[choice.backend]}を使います`, ...baseUrlLines(choice.backend, env)],
    };
  return { name: "言語モデル", status: "missing", lines: [choice.message, ...NO_MODEL_LINES] };
};

const LEAN_INSTALL = "入れ方は https://lean-lang.org/install/ にあります";
const SKIP_LEAN =
  "直すまでは、check や verify に --no-lean を付けると Lean での確認を省いて調べられます";
// tadashi-kun writes Lean 4; Lean 3 or another program answering --version cannot check it.
const LEAN_4 = /^Lean \(version 4\./;

// A wrapper may print a note before passing --version on; the Lean 4 line wins wherever it is.
export const leanVersionLine = (answer: string): string => {
  const lines = answer
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return lines.find((line) => LEAN_4.test(line)) ?? lines[0] ?? "";
};

const silentLean = (leanPath: string): Item => ({
  name: "Lean",
  status: "unchecked",
  lines: [
    `${leanPath} は動きましたが、版を答えなかったので、Lean 4 かどうかはここでは確かめていません`,
    "調べるときに Lean での確認で止まったら、Lean 4 を入れ直すか、--no-lean を付けてください",
  ],
});

const brokenLean = (problem: string): Item => ({
  name: "Lean",
  status: "missing",
  lines: [sentences(problem, "このままでは Lean での確認で止まります"), SKIP_LEAN, LEAN_INSTALL],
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
  if (lean.answer === null) return brokenLean(`${lean.path} を動かせませんでした`);
  if (lean.answer === "") return silentLean(lean.path);
  const version = leanVersionLine(lean.answer);
  if (!LEAN_4.test(version))
    return brokenLean(`${lean.path} は Lean 4 ではないようです（「${version}」と答えました）`);
  return { name: "Lean", status: "ok", lines: [`${version}（${lean.path}）`] };
};

const itemText = (item: Item): string =>
  [`${MARKS[item.status]} ${item.name}`, ...item.lines.map((line) => `    ${line}`)].join("\n");

const SUMMARY_PARTS: { status: Status; text: string }[] = [
  { status: "unchecked", text: "？ の付いたものは、ここでは確かめていません。" },
  { status: "optional", text: "△ の付いたものを用意すると、結果をもっと確かめられます。" },
];

const summary = (ready: boolean, items: Item[]): string => {
  if (!ready) return "このままでは調べられません。× の付いたものを用意してください。";
  const notes = SUMMARY_PARTS.filter((part) => items.some((item) => item.status === part.status));
  if (notes.length === 0) return "使えます。必要なものはすべてそろっています。";
  const lead = notes.some((part) => part.status === "unchecked")
    ? "たぶん使えます。"
    : "使えます。";
  return [lead, ...notes.map((part) => part.text)].join("");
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
