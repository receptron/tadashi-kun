import { lstat, readFile, writeFile } from "node:fs/promises";
import { binaryKind } from "../core/binarySignature.js";
import { decodeText } from "../core/decodeText.js";
import { checkedFormalization } from "../core/rewritePlan.js";
import { checkCounts, type CheckCounts } from "../core/rewriteReport.js";
import { analyze } from "../core/solve.js";
import { compareSource } from "../core/sourceChange.js";
import { stateSchema, type State } from "../core/state.js";
import { MAX_DOCUMENT_BYTES } from "./readDocument.js";
import { parseSavedJson } from "../core/savedJson.js";

const codeOf = (error: unknown): unknown =>
  error instanceof Error && "code" in error ? error.code : undefined;

// Anything under an output name — a file, a link, a folder — counts, so nothing is ever replaced.
const isPresent = async (file: string): Promise<boolean> => {
  try {
    await lstat(file);
    return true;
  } catch (error) {
    if (codeOf(error) === "ENOENT") return false;
    throw error;
  }
};

export const existingOutputs = async (files: string[]): Promise<string[]> => {
  const present = await Promise.all(files.map(isPresent));
  return files.filter((_, index) => present[index]);
};

const OWNER_ONLY = 0o600;

// "wx" refuses a name that appeared after it was looked for; only the owner may read the copies,
// and the owner must be able to write the answers the check saves next.
export const writeNewFile = (file: string, text: string): Promise<void> =>
  writeFile(file, text, { flag: "wx", mode: OWNER_ONLY });

// The draft is read back by check at once, so it must pass the same reader first.
export const unreadableDraft = (text: string): string | null => {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > MAX_DOCUMENT_BYTES) return "書き直し案が大きすぎて、ただし君で読めません";
  if (binaryKind(bytes) !== null || decodeText(bytes) !== text)
    return "書き直し案が、ただし君でテキストとして読み直せない形になりました";
  return null;
};

const parsedState = (raw: string): State | null => {
  try {
    const parsed = stateSchema.safeParse(parseSavedJson(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

// Only a finished check of exactly this rewrite counts; anything else is reported as not compared.
export const countsAfter = async (stateFile: string, text: string): Promise<CheckCounts | null> => {
  const raw = await readFile(stateFile, "utf8").catch(() => null);
  const state = raw === null ? null : parsedState(raw);
  if (state === null || state.progress !== undefined || state.formalizing !== undefined)
    return null;
  if (compareSource(state.sourceDigest, text, null) !== "unchanged") return null;
  const formalization = checkedFormalization(state);
  if (formalization === null) return null;
  return checkCounts(state.answers, formalization, analyze(formalization));
};
