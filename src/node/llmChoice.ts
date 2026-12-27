import { agentGate, type AgentGate } from "../core/agentGate.js";
import { SEND_ARTICLES_QUESTION } from "../core/articleList.js";
import { chooseBackend, isBackendRequest } from "../core/backend.js";
import { createGenerator, isCommandAvailable, type GenerateJson } from "./llm.js";
import type { Io } from "./pipeline.js";
import { askedBeforeFirstSend } from "./sendGate.js";

export type Llm = {
  generate: GenerateJson;
  gate: AgentGate;
  exampleGate: AgentGate;
  readBackGate: AgentGate;
  permissionsGate: AgentGate;
};

export type LlmOptions = {
  "no-llm"?: boolean | undefined;
  llm?: string | undefined;
  model?: string | undefined;
  yes?: boolean | undefined;
};

export const createLlm = (values: LlmOptions): Llm | null => {
  if (values["no-llm"]) return null;
  const request = values.llm ?? "auto";
  if (!isBackendRequest(request))
    throw new Error(
      `--llm には auto、api、claude、openai、codex のどれかを指定してください（指定: ${request}）`,
    );
  const choice = chooseBackend(request, process.env, (command) => isCommandAvailable(command));
  if (!choice.ok) throw new Error(choice.message);
  return {
    generate: createGenerator(choice.backend, values.model ?? null),
    gate: agentGate(request, choice.backend, values.yes === true),
    exampleGate: agentGate(request, choice.backend, values.yes === true, "例と述語の一覧"),
    readBackGate: agentGate(
      request,
      choice.backend,
      values.yes === true,
      "条文と式の読み・述語の一覧",
    ),
    permissionsGate: agentGate(
      request,
      choice.backend,
      values.yes === true,
      "条文・質問と答え・述語の一覧",
    ),
  };
};

// Checked at the first send, so a run that only uses what was saved is neither told nor stopped.
const consentToSend = (gate: AgentGate, io: Io): Promise<boolean> => {
  if (gate.kind === "refuse") throw new Error(gate.message);
  if (gate.kind === "notice") io.print(gate.line);
  return io.confirm(SEND_ARTICLES_QUESTION);
};

export const gatedLlm = (llm: Llm | null, io: Io): GenerateJson | null =>
  llm === null ? null : askedBeforeFirstSend(llm.generate, () => consentToSend(llm.gate, io));
