import { visibleText } from "../core/articleList.js";
import type { Article } from "../core/articles.js";
import { permissionClashes } from "../core/permissionClashes.js";
import { permissionsToSave, type PermissionBlock } from "../core/permissionExtraction.js";
import {
  describePermissionClashes,
  extractedCountLine,
  PERMISSIONS_HEADING,
  permissionNoticeLines,
  type PermissionNotice,
} from "../core/permissionReport.js";
import { savedPermissions, type PermissionsFound } from "../core/savedPermissions.js";
import { quietAssumptions } from "../core/scenes.js";
import type { Formalization } from "../core/schema.js";
import type { Analysis } from "../core/solve.js";
import { stateSchema, type State } from "../core/state.js";
import type { Io } from "./pipeline.js";
import type { PermissionsSaved } from "./permissionsSave.js";
import { extractPermissions, type PermissionsLlm } from "./permissionsExtract.js";

export type PermissionsCommand = "check" | "formalize" | "verify";

// What the run ended with: the articles it matched and the analysis when it verified (formalize
// does not). finished is false when the ordinary check could not finish.
export type PermissionsRun = {
  articles: readonly Article[];
  analysis: Analysis | null;
  finished: boolean;
};

export type PermissionsDeps = {
  io: Io;
  command: PermissionsCommand;
  offline: boolean;
  chooseLlm: () => PermissionsLlm | null;
  // The text of the save this run made (or found), which the permissions are added to.
  savedText: () => string | null;
  save: (expected: string, block: PermissionBlock) => Promise<PermissionsSaved>;
};

const NO_MODEL = "許可を読み取るには言語モデルが要ります";

type Usable = Extract<PermissionsFound, { kind: "usable" }>;

const usableLines = (
  formalization: Formalization,
  found: Usable,
  analysis: Analysis | null,
  reused: boolean,
): string[] => {
  if (analysis === null)
    return ["", PERMISSIONS_HEADING, extractedCountLine(found.permissions.length, reused)];
  if (found.permissions.length === 0) return permissionNoticeLines(["empty"]);
  if (analysis.assumptions.length > 0 && quietAssumptions(analysis).length === 0)
    return permissionNoticeLines(["allConflicting"]);
  const vocabulary = { ...formalization, predicates: found.predicates };
  return describePermissionClashes(
    vocabulary,
    permissionClashes(formalization, analysis, found.permissions),
  );
};

const foundIn = (state: State, formalization: Formalization): PermissionsFound =>
  savedPermissions(state.permissions, {
    sourceDigest: state.sourceDigest,
    answers: state.answers,
    formalization,
  });

const notUsable = (found: Exclude<PermissionsFound, Usable>): PermissionNotice => found.kind;

const detailsOf = (found: PermissionsFound): string[] =>
  found.kind === "invalid" ? found.problems.map(visibleText) : [];

const parsedJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

// The save read exactly as the next run will load it, so the fingerprint compared here and the
// one stamped on new permissions are the ones that run will make.
const reloaded = (text: string | null): State | null => {
  const parsed = text === null ? null : stateSchema.safeParse(parsedJson(text));
  return parsed?.success === true ? parsed.data : null;
};

const savedLines = (outcome: PermissionsSaved): string[] =>
  outcome === "changed" || outcome === "refused" ? permissionNoticeLines([outcome]) : [];

type Saved = { text: string; state: State };

const extractedLines = async (
  run: PermissionsRun,
  saved: Saved,
  formalization: Formalization,
  previous: PermissionNotice,
  deps: PermissionsDeps,
): Promise<string[]> => {
  const llm = deps.chooseLlm();
  if (llm === null) throw new Error(NO_MODEL);
  const read = { articles: run.articles, answers: saved.state.answers };
  const extracted = await extractPermissions(formalization, read, llm, deps.io);
  if (extracted.kind === "declined") return permissionNoticeLines([previous, "declined"]);
  if (extracted.kind === "refused")
    return permissionNoticeLines([previous], [visibleText(extracted.message)]);
  if (extracted.kind === "failed")
    return permissionNoticeLines(["failed"], extracted.problems.map(visibleText));
  const stamped = permissionsToSave(saved.state, extracted.block);
  const found =
    stamped === null ? null : foundIn({ ...saved.state, permissions: stamped }, formalization);
  if (found?.kind !== "usable") return permissionNoticeLines(["failed"]);
  const outcome = await deps.save(saved.text, extracted.block);
  return [...usableLines(formalization, found, run.analysis, false), ...savedLines(outcome)];
};

const missingLines = async (
  run: PermissionsRun,
  saved: Saved,
  formalization: Formalization,
  found: Exclude<PermissionsFound, Usable>,
  deps: PermissionsDeps,
): Promise<string[]> => {
  const previous = notUsable(found);
  const details = detailsOf(found);
  if (deps.command === "verify") return permissionNoticeLines([previous, "hint"], details);
  if (deps.offline) return permissionNoticeLines([previous, "offline", "hint"], details);
  if (saved.state.sourceDigest === undefined) return permissionNoticeLines([previous, "noDigest"]);
  if (run.articles.length === 0) return permissionNoticeLines([previous, "unmatched"], details);
  return extractedLines(run, saved, formalization, previous, deps);
};

const linesFor = async (run: PermissionsRun, deps: PermissionsDeps): Promise<string[]> => {
  if (!run.finished) return permissionNoticeLines(["unfinished"]);
  const text = deps.savedText();
  const state = reloaded(text);
  const formalization = state?.formalization ?? null;
  if (text === null || state === null || formalization === null) return [];
  const found = foundIn(state, formalization);
  if (found.kind === "usable") return usableLines(formalization, found, run.analysis, true);
  return missingLines(run, { text, state }, formalization, found, deps);
};

// A warning only: whatever happens here is printed, never thrown, so the ordinary result, its
// save and its exit value stay as they were.
export const permissionsStep = async (
  run: PermissionsRun,
  deps: PermissionsDeps,
): Promise<void> => {
  const lines = await (async (): Promise<string[]> => {
    try {
      return await linesFor(run, deps);
    } catch (error) {
      const reason = visibleText(error instanceof Error ? error.message : String(error));
      return permissionNoticeLines(["failed"], [reason]);
    }
  })();
  lines.forEach((line) => deps.io.print(line));
};
