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
import { stateSchema, type State } from "../src/core/state.js";
import {
  expectationSchema,
  scorePermissions,
  scoreState,
  tally,
  tallyPermissions,
  type Expectation,
  type PermissionVerdict,
  type Verdict,
} from "./score.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CASES = path.join(HERE, "cases");
const CLI = path.join(HERE, "..", "src", "node", "cli.ts");
const CASE_TIMEOUT_MS = 30 * 60 * 1000;
const RESULT_EXIT_CODES = new Set([0, 1]);
const MAX_RUNS = 100;
const RUNS_PATTERN = /^[0-9]+$/;

export type Case = { name: string; document: string; expectation: Expectation };
export type PermissionOutcome = {
  verdict: PermissionVerdict | "失敗";
  found: string[][];
  setAside: string[];
  // check could not search every scene, so a clash may be missing: shown, but not counted.
  undecided: boolean;
  detail: string;
};
export type Outcome = {
  name: string;
  run: number;
  verdict: Verdict | "失敗";
  found: string[][];
  rules: number;
  detail: string;
  permissions?: PermissionOutcome;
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

// Permissions are read only where the case expects them, so the other cases run as before.
export const checkArgs = (
  item: Case,
  llm: string | undefined,
  model: string | undefined,
): string[] => [
  "--import",
  import.meta.resolve("tsx"),
  CLI,
  "check",
  path.basename(item.document),
  "--yes",
  "--no-lean",
  ...(item.expectation.permissions === undefined ? [] : ["--permissions"]),
  ...(llm === undefined ? [] : ["--llm", llm]),
  ...(model === undefined ? [] : ["--model", model]),
];

const failedPermissions = (item: Case, detail: string): Pick<Outcome, "permissions"> =>
  item.expectation.permissions === undefined
    ? {}
    : { permissions: { verdict: "失敗", found: [], setAside: [], undecided: false, detail } };

const failed = (item: Case, run: number, detail: string): Outcome => ({
  name: item.name,
  run,
  verdict: "失敗",
  found: [],
  rules: 0,
  detail,
  ...failedPermissions(item, detail),
});

const permissionsOf = (item: Case, state: State): Pick<Outcome, "permissions"> => {
  const expected = item.expectation.permissions;
  if (expected === undefined) return {};
  const scored = scorePermissions(expected, state);
  return "failure" in scored
    ? failedPermissions(item, scored.failure)
    : { permissions: { ...scored, detail: "" } };
};

// A spawn error (a timeout among them) comes first: the child may still have exited 0 or 1.
export const childFailure = (child: SpawnSyncReturns<string>): string | null => {
  if (child.error !== undefined) return child.error.message;
  if (child.status !== null && RESULT_EXIT_CODES.has(child.status)) return null;
  const said = (child.stderr || child.stdout).trim().split("\n").at(-1) ?? "";
  return [`終了値 ${String(child.status)}`, child.signal ?? "", said]
    .filter((part) => part !== "")
    .join("、");
};

export const scoreFolder = (item: Case, run: number, folder: string): Outcome => {
  const stateFile = path.join(folder, `${item.name}.tadashi.json`);
  const state = stateSchema.parse(JSON.parse(readFileSync(stateFile, "utf8")));
  const scored = scoreState(item.expectation, state);
  return scored === null
    ? failed(item, run, "論理式が保存されていません")
    : { name: item.name, run, ...scored, detail: "", ...permissionsOf(item, state) };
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
    const child = spawnSync(process.execPath, checkArgs(item, llm, model), {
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

const UNDECIDED_WARNING = "（注意: 調べきれなかった場面があります）";

const bracketed = (found: readonly string[][]): string =>
  found.map((lines) => `[${lines.join("・")}]`).join(" ");

const describePermissions = (permissions: PermissionOutcome): string => {
  const setAside =
    permissions.setAside.length === 0 ? "" : `表せなかった許可 ${permissions.setAside.join("・")}`;
  const parts = [
    `ぶつかり ${permissions.found.length} 件`,
    bracketed(permissions.found),
    setAside,
    permissions.undecided ? UNDECIDED_WARNING : "",
  ];
  const extra =
    permissions.detail === "" ? parts.filter((part) => part !== "").join(" ") : permissions.detail;
  return `  許可: ${permissions.verdict}: ${extra}`;
};

export const describeOutcome = (outcome: Outcome): string => {
  const extra =
    outcome.detail === "" ? `式 ${outcome.rules} 個 ${bracketed(outcome.found)}` : outcome.detail;
  const line = `${outcome.name}（${outcome.run} 回目）: ${outcome.verdict}: ${extra}`;
  return outcome.permissions === undefined
    ? line
    : `${line}\n${describePermissions(outcome.permissions)}`;
};

const totalLine = (label: string, counts: Record<string, number>, failures: number): string =>
  `${label}: ${[...Object.entries(counts).map(([verdict, count]) => `${verdict} ${count}`), `失敗 ${failures}`].join("、")}`;

const permissionsSummary = (outcomes: readonly Outcome[]): string[] => {
  const scored = outcomes.flatMap((outcome) =>
    outcome.permissions === undefined ? [] : [outcome.permissions.verdict],
  );
  if (scored.length === 0) return [];
  const verdicts = scored.flatMap((verdict) => (verdict === "失敗" ? [] : [verdict]));
  return [totalLine("許可の合計", tallyPermissions(verdicts), scored.length - verdicts.length)];
};

export const summaryOf = (outcomes: readonly Outcome[]): string => {
  const verdicts = outcomes.flatMap((outcome) =>
    outcome.verdict === "失敗" ? [] : [outcome.verdict],
  );
  const failures = outcomes.length - verdicts.length;
  return [totalLine("合計", tally(verdicts), failures), ...permissionsSummary(outcomes)].join("\n");
};

const main = (): void => {
  const { values, positionals } = parseArgs({ options, allowPositionals: true });
  const runs = parseRuns(values.runs);
  const outcomes = chosenCases(positionals).flatMap((item) =>
    Array.from({ length: runs }, (_, index) => {
      const outcome = runCase(item, index + 1, values.llm, values.model);
      console.log(describeOutcome(outcome));
      return outcome;
    }),
  );
  console.log(summaryOf(outcomes));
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
