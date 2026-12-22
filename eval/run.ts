import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { stateSchema } from "../src/core/state.js";
import { expectationSchema, scoreState, tally, type Expectation, type Verdict } from "./score.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CASES = path.join(HERE, "cases");
const CLI = path.join(HERE, "..", "src", "node", "cli.ts");
const CASE_TIMEOUT_MS = 30 * 60 * 1000;
const RESULT_EXIT_CODES = new Set([0, 1]);
const MAX_RUNS = 100;
const RUNS_PATTERN = /^[0-9]+$/;

type Case = { name: string; document: string; expectation: Expectation };
type Outcome = {
  name: string;
  run: number;
  verdict: Verdict | "失敗";
  found: string[][];
  rules: number;
  detail: string;
};

const options = {
  llm: { type: "string" },
  model: { type: "string" },
  runs: { type: "string", default: "1" },
  out: { type: "string" },
} as const;

export const caseNames = (): string[] =>
  readdirSync(CASES)
    .filter((file) => file.endsWith(".txt"))
    .map((file) => file.slice(0, -".txt".length))
    .sort();

const loadCase = (name: string): Case => {
  const file = path.join(CASES, `${name}.expect.json`);
  try {
    const expectation = expectationSchema.parse(JSON.parse(readFileSync(file, "utf8")));
    return { name, document: path.join(CASES, `${name}.txt`), expectation };
  } catch (error) {
    throw new Error(`${file} を読めません: ${String(error)}`, { cause: error });
  }
};

// Only names found in eval/cases, so a path cannot point the run at a file outside it.
const chosenCases = (positionals: readonly string[]): Case[] => {
  const known = caseNames();
  const unknown = positionals.filter((name) => !known.includes(name));
  if (unknown.length > 0) throw new Error(`eval/cases にない例です: ${unknown.join("、")}`);
  return (positionals.length > 0 ? positionals : known).map(loadCase);
};

export const parseRuns = (text: string): number => {
  const runs = RUNS_PATTERN.test(text) ? Number(text) : Number.NaN;
  if (!(runs >= 1 && runs <= MAX_RUNS))
    throw new Error(`--runs には 1 から ${MAX_RUNS} までの整数を書きます`);
  return runs;
};

const checkArgs = (
  document: string,
  llm: string | undefined,
  model: string | undefined,
): string[] => [
  "--import",
  import.meta.resolve("tsx"),
  CLI,
  "check",
  path.basename(document),
  "--yes",
  "--no-lean",
  ...(llm === undefined ? [] : ["--llm", llm]),
  ...(model === undefined ? [] : ["--model", model]),
];

const failed = (item: Case, run: number, detail: string): Outcome => ({
  name: item.name,
  run,
  verdict: "失敗",
  found: [],
  rules: 0,
  detail,
});

// A spawn error (a timeout among them) comes first: the child may still have exited 0 or 1.
export const childFailure = (child: SpawnSyncReturns<string>): string | null => {
  if (child.error !== undefined) return child.error.message;
  if (child.status !== null && RESULT_EXIT_CODES.has(child.status)) return null;
  const said = (child.stderr || child.stdout).trim().split("\n").at(-1) ?? "";
  return [`終了値 ${String(child.status)}`, child.signal ?? "", said]
    .filter((part) => part !== "")
    .join("、");
};

const scoreFolder = (item: Case, run: number, folder: string): Outcome => {
  const stateFile = path.join(folder, `${item.name}.tadashi.json`);
  const state = stateSchema.parse(JSON.parse(readFileSync(stateFile, "utf8")));
  const scored = scoreState(item.expectation, state);
  return scored === null
    ? failed(item, run, "論理式が保存されていません")
    : { name: item.name, run, ...scored, detail: "" };
};

const checkInFolder = (
  item: Case,
  run: number,
  llm: string | undefined,
  model: string | undefined,
): Outcome => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "tadashi-eval-"));
  try {
    copyFileSync(item.document, path.join(folder, path.basename(item.document)));
    const child = spawnSync(process.execPath, checkArgs(item.document, llm, model), {
      cwd: folder,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: CASE_TIMEOUT_MS,
    });
    const failure = childFailure(child);
    return failure === null ? scoreFolder(item, run, folder) : failed(item, run, failure);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
};

// One run that cannot be read is a failure of that run; the rest still run and are counted.
const runCase = (
  item: Case,
  run: number,
  llm: string | undefined,
  model: string | undefined,
): Outcome => {
  try {
    return checkInFolder(item, run, llm, model);
  } catch (error) {
    return failed(item, run, String(error));
  }
};

const describe = (outcome: Outcome): string => {
  const found = outcome.found.map((lines) => `[${lines.join("・")}]`).join(" ");
  const extra = outcome.detail === "" ? `式 ${outcome.rules} 個 ${found}` : outcome.detail;
  return `${outcome.name}（${outcome.run} 回目）: ${outcome.verdict}: ${extra}`;
};

const summary = (outcomes: readonly Outcome[]): string => {
  const verdicts = outcomes.flatMap((outcome) =>
    outcome.verdict === "失敗" ? [] : [outcome.verdict],
  );
  const failures = outcomes.length - verdicts.length;
  const parts = Object.entries(tally(verdicts)).map(([verdict, count]) => `${verdict} ${count}`);
  return `合計: ${[...parts, `失敗 ${failures}`].join("、")}`;
};

const main = (): void => {
  const { values, positionals } = parseArgs({ options, allowPositionals: true });
  const runs = parseRuns(values.runs);
  const outcomes = chosenCases(positionals).flatMap((item) =>
    Array.from({ length: runs }, (_, index) => {
      const outcome = runCase(item, index + 1, values.llm, values.model);
      console.log(describe(outcome));
      return outcome;
    }),
  );
  console.log(summary(outcomes));
  if (values.out === undefined) return;
  const report = {
    date: new Date().toISOString(),
    llm: values.llm ?? "auto",
    model: values.model ?? null,
    outcomes,
  };
  writeFileSync(values.out, `${JSON.stringify(report, null, 2)}\n`);
};

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
