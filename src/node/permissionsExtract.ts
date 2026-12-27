import type { AgentGate } from "../core/agentGate.js";
import { visibleText } from "../core/articleList.js";
import type { Article } from "../core/articles.js";
import {
  buildPermissionPrompt,
  mergePermissionReplies,
  permissionPayload,
  permissionReplySchema,
  type PermissionBlock,
  type PermissionPayload,
  type PermissionReply,
} from "../core/permissionExtraction.js";
import { permissionConsentLines } from "../core/permissionPreview.js";
import { answersForSections } from "../core/prompts.js";
import type { Formalization } from "../core/schema.js";
import { splitSections } from "../core/sections.js";
import type { Answer } from "../core/state.js";
import { withSentNotice } from "./articleShow.js";
import type { GenerateJson } from "./llm.js";
import type { Io } from "./pipeline.js";

export const PERMISSIONS_SEND_QUESTION =
  "条文・質問と答え・述語の一覧を言語モデルに送って、許可を読み取りますか？";

export type PermissionsLlm = { generate: GenerateJson; permissionsGate: AgentGate };

export type Extracted =
  | { kind: "done"; block: PermissionBlock }
  | { kind: "declined" }
  | { kind: "refused"; message: string }
  | { kind: "failed"; problems: string[] };

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

type Plan = { sections: Article[][]; payloads: PermissionPayload[] };

// One request per section the formulas were made in, with the answers that section was given.
const planned = (
  formalization: Formalization,
  articles: readonly Article[],
  answers: Answer[],
): Plan => {
  const sections = splitSections(articles);
  const sectionAnswers = answersForSections(sections, answers);
  return {
    sections,
    payloads: sections.map((section, index) =>
      permissionPayload(formalization, section, sectionAnswers[index] ?? [], {
        index,
        total: sections.length,
      }),
    ),
  };
};

// Asked on its own: agreeing to send the articles to make formulas is not agreeing to this.
const consented = async (
  llm: PermissionsLlm,
  payloads: PermissionPayload[],
  io: Io,
): Promise<boolean> => {
  io.print("");
  if (llm.permissionsGate.kind === "notice") io.print(llm.permissionsGate.line);
  withSentNotice(permissionConsentLines(payloads))
    .map(visibleText)
    .forEach((line) => io.print(line));
  return io.confirm(PERMISSIONS_SEND_QUESTION);
};

// One after another, stopping at the first failure: a part must never pass for the whole.
const askAll = async (
  payloads: PermissionPayload[],
  generate: GenerateJson,
): Promise<PermissionReply[]> => {
  const replies: PermissionReply[] = [];
  await payloads.reduce(async (previous, payload) => {
    await previous;
    replies.push(await generate(permissionReplySchema, buildPermissionPrompt(payload)));
  }, Promise.resolve());
  return replies;
};

export const extractPermissions = async (
  formalization: Formalization,
  read: { articles: readonly Article[]; answers: Answer[] },
  llm: PermissionsLlm,
  io: Io,
): Promise<Extracted> => {
  if (llm.permissionsGate.kind === "refuse")
    return { kind: "refused", message: llm.permissionsGate.message };
  const plan = planned(formalization, read.articles, read.answers);
  if (!(await consented(llm, plan.payloads, io))) return { kind: "declined" };
  try {
    const replies = await askAll(plan.payloads, llm.generate);
    const merged = mergePermissionReplies(formalization, plan.sections, replies);
    return merged.ok
      ? { kind: "done", block: merged.block }
      : { kind: "failed", problems: merged.problems };
  } catch (error) {
    return { kind: "failed", problems: [errorText(error)] };
  }
};
