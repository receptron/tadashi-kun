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
import { sentDescriptionCollisions } from "../core/sentDescriptions.js";
import type { Formalization } from "../core/schema.js";
import { splitSections } from "../core/sections.js";
import {
  sectionAnswers,
  sectionsAt,
  sentAnswers,
  unplacedAnswers,
  unplacedLine,
  type SectionAt,
} from "../core/splitPlaces.js";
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

type Plan = { sections: Article[][]; placed: SectionAt[]; payloads: PermissionPayload[] };

// One request per section the formulas were made in, with the answers that section was given.
const planned = (
  formalization: Formalization,
  articles: readonly Article[],
  answers: Answer[],
): Plan => {
  const sections = splitSections(articles);
  const placed = sectionsAt(sections);
  const routed = sectionAnswers(placed, answers);
  return {
    sections,
    placed,
    payloads: placed.map((section, index) =>
      permissionPayload(
        formalization,
        section.articles,
        sentAnswers(section, routed[index] ?? []),
        {
          index,
          total: sections.length,
        },
      ),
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

type Asked = { ok: true; replies: PermissionReply[] } | { ok: false; problems: string[] };

// One after another. What has come back so far goes through the same check as the whole, and
// adding a section can only add problems, so a failure there cannot be undone by the rest:
// the whole is saved or nothing is, and the rest would be sent for nothing.
const askFrom = async (
  formalization: Formalization,
  plan: Plan,
  generate: GenerateJson,
  replies: PermissionReply[],
): Promise<Asked> => {
  const index = replies.length;
  const payload = plan.payloads[index];
  if (payload === undefined) return { ok: true, replies };
  const reply = await generate(permissionReplySchema, buildPermissionPrompt(payload));
  const received = [...replies, reply];
  const sections = plan.sections.slice(0, received.length);
  const merged = mergePermissionReplies(formalization, sections, received);
  if (!merged.ok) return { ok: false, problems: merged.problems };
  return askFrom(formalization, plan, generate, received);
};

export const extractPermissions = async (
  formalization: Formalization,
  read: { articles: readonly Article[]; answers: Answer[] },
  llm: PermissionsLlm,
  io: Io,
): Promise<Extracted> => {
  if (llm.permissionsGate.kind === "refuse")
    return { kind: "refused", message: llm.permissionsGate.message };
  const ambiguous = sentDescriptionCollisions(formalization, []);
  if (ambiguous.length > 0) return { kind: "failed", problems: ambiguous };
  const plan = planned(formalization, read.articles, read.answers);
  const unplaced = unplacedAnswers(plan.placed, read.answers);
  if (unplaced.length > 0) io.print(unplacedLine(unplaced));
  if (!(await consented(llm, plan.payloads, io))) return { kind: "declined" };
  try {
    const asked = await askFrom(formalization, plan, llm.generate, []);
    if (!asked.ok) return { kind: "failed", problems: asked.problems };
    const merged = mergePermissionReplies(formalization, plan.sections, asked.replies);
    return merged.ok
      ? { kind: "done", block: merged.block }
      : { kind: "failed", problems: merged.problems };
  } catch (error) {
    return { kind: "failed", problems: [errorText(error)] };
  }
};
