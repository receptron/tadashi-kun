import type { BackendName, BackendRequest } from "./backend.js";

type AgentBackend = "claude" | "codex";

const AGENT_NAMES: Record<AgentBackend, string> = {
  claude: "claude（Claude Code）",
  codex: "codex（Codex）",
};

const isAgentBackend = (backend: BackendName): backend is AgentBackend =>
  backend === "claude" || backend === "codex";

export type AgentGate =
  { kind: "none" } | { kind: "notice"; line: string } | { kind: "refuse"; message: string };

const agentNotice = (agent: AgentBackend, material: string): string =>
  `言語モデルには、手元で動く ${AGENT_NAMES[agent]}を使います（自動で選びました）。${material}はそのまま指示の一部として渡り、エージェントはファイルを読めるので、信頼できない文章では --llm api か --llm openai を使ってください。`;

const agentRefusal = (agent: AgentBackend, material: string): string =>
  `--yes のため、手元で動く ${AGENT_NAMES[agent]}に${material}を渡す前に止めました（自動で選んだときは、確かめずには渡しません）。この文章を信頼できるなら --llm ${agent} を付けて実行してください。信頼できない文章なら --llm api か --llm openai を使ってください`;

// A tool that can run commands gets the document as part of its instructions. Chosen on purpose
// (--llm claude / --llm codex) it is the user's call; chosen automatically, the user may not know,
// so it is said out loud, and with --yes, where nobody reads that line, it is not done at all.
export const agentGate = (
  request: BackendRequest,
  backend: BackendName,
  assumeYes: boolean,
  material = "条文",
): AgentGate => {
  if (request !== "auto" || !isAgentBackend(backend)) return { kind: "none" };
  return assumeYes
    ? { kind: "refuse", message: agentRefusal(backend, material) }
    : { kind: "notice", line: agentNotice(backend, material) };
};
