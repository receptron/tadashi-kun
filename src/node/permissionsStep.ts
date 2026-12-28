import { visibleText } from "../core/articleList.js";
import type { Article } from "../core/articles.js";
import { permissionClashes } from "../core/permissionClashes.js";
import {
  noReplyProblems,
  permissionsToSave,
  type PermissionBlock,
} from "../core/permissionExtraction.js";
import {
  describePermissionClashes,
  extractedCountLine,
  PERMISSION_NOTICES,
  PERMISSIONS_HEADING,
  permissionNoticeLines,
  unrepresentedLines,
  type PermissionNotice,
} from "../core/permissionReport.js";
import { savedPermissions, type PermissionsFound } from "../core/savedPermissions.js";
import { quietAssumptions } from "../core/scenes.js";
import type { Formalization } from "../core/schema.js";
import type { Analysis } from "../core/solve.js";
import { isRecognizedDigest } from "../core/sourceChange.js";
import { stateSchema, type State } from "../core/state.js";
import type { Io } from "./pipeline.js";
import type { PermissionsSaved } from "./permissionsSave.js";
import { extractPermissions, type PermissionsLlm } from "./permissionsExtract.js";
import { parseSavedJson } from "../core/savedJson.js";

export type PermissionsCommand = "check" | "formalize" | "verify";

// What the run ended with: the articles it matched, the analysis when it verified (formalize does
// not) and the exit value it will return.
export type PermissionsRun = {
  articles: readonly Article[];
  analysis: Analysis | null;
  exitCode: number;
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

// exitCodeFor's value when Lean did not pass or the examples could not all be checked.
const UNFINISHED_EXIT_CODE = 2;

const NO_MODEL = "許可を読み取るには言語モデルが要ります";

type Usable = Extract<PermissionsFound, { kind: "usable" }>;

type CountKind = "reused" | "saved" | "read";

const clashLines = (
  formalization: Formalization,
  found: Usable,
  analysis: Analysis | null,
  count: CountKind,
): string[] => {
  if (analysis === null)
    return [
      "",
      PERMISSIONS_HEADING,
      extractedCountLine(found.permissions.length, count, found.unrepresented.length > 0),
    ];
  if (found.permissions.length === 0)
    return found.unrepresented.length === 0
      ? permissionNoticeLines(["empty"])
      : ["", PERMISSIONS_HEADING];
  if (analysis.assumptions.length > 0 && quietAssumptions(analysis).length === 0)
    return permissionNoticeLines(["allConflicting"]);
  // Comparisons the reading declared are searched with the formulas' own, on the same quantities.
  const vocabulary = {
    ...formalization,
    predicates: found.predicates,
    ...(found.quantities.length > 0 ? { quantities: found.quantities } : {}),
  };
  return describePermissionClashes(
    vocabulary,
    permissionClashes(vocabulary, analysis, found.permissions),
  );
};

const reportLines = (...args: Parameters<typeof clashLines>): string[] => [
  ...clashLines(...args),
  ...unrepresentedLines(args[1].unrepresented),
];

// The model wrote the sources and the labels, so a line break in them is shown as a code rather
// than starting what would look like another line of the report.
const usableLines = (...args: Parameters<typeof reportLines>): string[] =>
  reportLines(...args).map(visibleText);

const foundIn = (state: State, formalization: Formalization): PermissionsFound =>
  savedPermissions(state.permissions, {
    sourceDigest: state.sourceDigest,
    answers: state.answers,
    formalization,
  });

const notUsable = (found: Exclude<PermissionsFound, Usable>): PermissionNotice => found.kind;

const detailsOf = (found: PermissionsFound): string[] =>
  found.kind === "invalid" ? found.problems.map(visibleText) : [];

const errorText = (error: unknown): string =>
  visibleText(error instanceof Error ? error.message : String(error));

const parsedJson = (text: string): unknown => {
  try {
    return parseSavedJson(text);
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

type Saved = { text: string; state: State };

type SaveResult = { outcome: PermissionsSaved } | { outcome: "thrown"; reason: string };

// A failed write must not take the permissions just read with it: they are still reported.
const saveCaught = async (
  deps: PermissionsDeps,
  saved: Saved,
  block: PermissionBlock,
): Promise<SaveResult> => {
  try {
    return { outcome: await deps.save(saved.text, block) };
  } catch (error) {
    return { outcome: "thrown", reason: errorText(error) };
  }
};

const unsavedLines = (result: SaveResult): string[] => {
  if (result.outcome === "saved") return [];
  if (result.outcome === "thrown")
    return [`  ${PERMISSION_NOTICES.saveFailed}`, `    ${result.reason}`];
  return [`  ${PERMISSION_NOTICES[result.outcome]}`];
};

const savedReport = async (
  run: PermissionsRun,
  saved: Saved,
  formalization: Formalization,
  block: PermissionBlock,
  deps: PermissionsDeps,
): Promise<string[]> => {
  const stamped = permissionsToSave(saved.state, block);
  const found =
    stamped === null ? null : foundIn({ ...saved.state, permissions: stamped }, formalization);
  if (found?.kind !== "usable") return permissionNoticeLines(["failed"]);
  const result = await saveCaught(deps, saved, block);
  const count = result.outcome === "saved" ? "saved" : "read";
  return [...usableLines(formalization, found, run.analysis, count), ...unsavedLines(result)];
};

type Previous = { notice: PermissionNotice; details: string[] };

const extractedLines = async (
  run: PermissionsRun,
  saved: Saved,
  formalization: Formalization,
  previous: Previous,
  deps: PermissionsDeps,
): Promise<string[]> => {
  const llm = deps.chooseLlm();
  if (llm === null) throw new Error(NO_MODEL);
  const read = { articles: run.articles, answers: saved.state.answers };
  const extracted = await extractPermissions(formalization, read, llm, deps.io);
  if (extracted.kind === "declined")
    return permissionNoticeLines([previous.notice, "declined"], previous.details);
  if (extracted.kind === "refused")
    return permissionNoticeLines(
      [previous.notice],
      [...previous.details, visibleText(extracted.message)],
    );
  if (extracted.kind === "failed")
    return permissionNoticeLines(["failed"], extracted.problems.map(visibleText));
  return savedReport(run, saved, formalization, extracted.block, deps);
};

// When the reading needs the formulas or their save redone first, that is what is said instead of
// a retry that would stop at the same place, whatever else stops the reading this time.
const redoFirst = (
  previous: Previous,
  reason: PermissionNotice,
  deps: PermissionsDeps,
  details: string[] = [],
): string[] =>
  permissionNoticeLines(
    [
      previous.notice,
      ...(deps.offline && deps.command !== "verify" ? ["offline" as const] : []),
      reason,
    ],
    [...previous.details, ...details],
  );

const missingLines = async (
  run: PermissionsRun,
  saved: Saved,
  formalization: Formalization,
  found: Exclude<PermissionsFound, Usable>,
  deps: PermissionsDeps,
): Promise<string[]> => {
  const previous = { notice: notUsable(found), details: detailsOf(found) };
  const skipped = (notices: PermissionNotice[]): string[] =>
    permissionNoticeLines([previous.notice, ...notices], previous.details);
  if (!isRecognizedDigest(saved.state.sourceDigest)) return redoFirst(previous, "noDigest", deps);
  const blocked = noReplyProblems(formalization);
  if (blocked.length > 0)
    return redoFirst(previous, "unusableBasis", deps, blocked.map(visibleText));
  if (deps.command === "verify") return skipped(["hint"]);
  if (deps.offline) return skipped(["offline", "hint"]);
  if (run.articles.length === 0) return skipped(["unmatched"]);
  return extractedLines(run, saved, formalization, previous, deps);
};

const linesFor = async (run: PermissionsRun, deps: PermissionsDeps): Promise<string[]> => {
  if (run.exitCode === UNFINISHED_EXIT_CODE) return permissionNoticeLines(["unfinished"]);
  const text = deps.savedText();
  const state = reloaded(text);
  const formalization = state?.formalization ?? null;
  if (text === null || state === null || formalization === null) return [];
  const found = foundIn(state, formalization);
  if (found.kind === "usable") return usableLines(formalization, found, run.analysis, "reused");
  return missingLines(run, { text, state }, formalization, found, deps);
};

const linesCaught = async (run: PermissionsRun, deps: PermissionsDeps): Promise<string[]> => {
  try {
    return await linesFor(run, deps);
  } catch (error) {
    return permissionNoticeLines(["failed"], [errorText(error)]);
  }
};

// A printer that failed once is not called again, for the preview or for the report.
const onceFailedSilent = (io: Io): Io => {
  const output = { failed: false };
  const print = (line: string): void => {
    if (output.failed) return;
    try {
      io.print(line);
    } catch (error) {
      output.failed = true;
      throw error;
    }
  };
  return { ...io, print };
};

// A warning only: whatever happens here is never thrown, so the ordinary result, its save and its
// exit value stay as they were. For printing that covers a printer that throws when called; an
// output stream that fails later, outside the call, is the process's to handle as for any output.
export const permissionsStep = async (
  run: PermissionsRun,
  deps: PermissionsDeps,
): Promise<void> => {
  const io = onceFailedSilent(deps.io);
  const lines = await linesCaught(run, { ...deps, io });
  try {
    lines.forEach((line) => io.print(line));
  } catch {
    return;
  }
};
