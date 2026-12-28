import { readFile, stat } from "node:fs/promises";
import { visibleText } from "../core/articleList.js";
import type { ExampleCache, Translated } from "../core/exampleCache.js";
import type { CheckedExample } from "../core/exampleEvidence.js";
import type { ExampleLeanSkip } from "../core/exampleLean.js";
import {
  checkExample,
  describeExampleResult,
  parseExamples,
  type ExampleSource,
} from "../core/examples.js";
import { comparisonsOf } from "../core/quantities.js";
import type { Formalization } from "../core/schema.js";
import { prepareExamples, type ExampleDeps } from "./exampleStep.js";

export type ExampleRequest = { sources: ExampleSource[]; deps: ExampleDeps };

export type CheckedLine = CheckedExample & { source: ExampleSource };

export type ExampleOutcome =
  { kind: "incomplete" } | { kind: "completed"; checked: CheckedLine[]; fresh: Translated[] };

export const MAX_EXAMPLE_FILE_BYTES = 1_000_000;

const readText = async (file: string): Promise<string> => {
  try {
    // Checked before reading, so a huge file or a pipe never gets buffered or waited on.
    const found = await stat(file);
    if (!found.isFile()) throw new Error("ふつうのファイルではありません");
    const tooBig = `例のファイルが大きすぎます（上限 ${MAX_EXAMPLE_FILE_BYTES} バイト）`;
    if (found.size > MAX_EXAMPLE_FILE_BYTES) throw new Error(tooBig);
    const bytes = await readFile(file);
    if (bytes.length > MAX_EXAMPLE_FILE_BYTES) throw new Error(tooBig);
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`例のファイル ${file} を読めません: ${reason}`, { cause: error });
  }
};

// Read before anything is sent or saved, so a mistake in the file stops the check at once.
export const readExampleFile = async (file: string): Promise<ExampleSource[]> => {
  const parsed = parseExamples(await readText(file));
  if (parsed.problems.length > 0)
    throw new Error(
      [
        `例のファイル ${file} に直すところがあります:`,
        ...parsed.problems.map((p) => `  ${p}`),
      ].join("\n"),
    );
  if (parsed.examples.length === 0)
    throw new Error(
      `例のファイル ${file} に例が一つもありません。「場面 → 結果」の形で一行に一つ書いてください`,
    );
  return parsed.examples;
};

export const runExamples = async (
  formalization: Formalization,
  cache: ExampleCache | undefined,
  request: ExampleRequest,
): Promise<ExampleOutcome> => {
  const prepared = await prepareExamples(formalization, request.sources, cache, request.deps);
  if (prepared.kind === "incomplete") return prepared;
  const checked = prepared.translated.map(({ source, formula }) => ({
    source,
    line: source.line,
    formula,
    result: checkExample(formalization.rules, formula, comparisonsOf(formalization)),
  }));
  return { kind: "completed", checked, fresh: prepared.fresh };
};

export const examplesFailed = (outcome: ExampleOutcome | undefined): boolean =>
  outcome?.kind === "completed" && outcome.checked.some((line) => line.result.kind !== "passed");

const summaryLine = (checked: CheckedLine[]): string => {
  const passed = checked.filter((line) => line.result.kind === "passed").length;
  const impossible = checked.filter((line) => line.result.kind === "impossible").length;
  const failed = checked.length - passed;
  const note = impossible > 0 ? `（うち、場面が今の規則では起こらない例 ${impossible} 件）` : "";
  return `利用者の例: ${checked.length} 件のうち、合格 ${passed} 件、不合格 ${failed} 件${note}`;
};

// What Lean confirmed for the examples; an example with any claim left out is not counted.
const leanLines = (checked: CheckedLine[], skipped: ExampleLeanSkip[] | null): string[] => {
  if (skipped === null) return [];
  const skippedLines = new Set(skipped.map((skip) => skip.line));
  const whole = checked.filter((line) => !skippedLines.has(line.line)).length;
  return [
    ...skipped.map((skip) => `Lean: ${skip.line}行目の例の確認を一つ省きました（${skip.reason}）`),
    `Lean で確認をすべて終えた例: ${whole} 件`,
  ];
};

export const exampleReport = (
  formalization: Formalization,
  outcome: ExampleOutcome,
  leanSkipped: ExampleLeanSkip[] | null,
): string[] => {
  if (outcome.kind === "incomplete")
    return ["", "利用者の例をすべて確かめることはできませんでした。"];
  const lines = [
    "",
    "利用者の例",
    ...outcome.checked.flatMap((line) =>
      describeExampleResult(formalization, line.source, line.result),
    ),
    "",
    summaryLine(outcome.checked),
    ...leanLines(outcome.checked, leanSkipped),
  ];
  return lines.map(visibleText);
};
