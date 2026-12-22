import { spawnSync } from "node:child_process";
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
import { analyze } from "../src/core/solve.js";
import {
  conflictLines,
  expectationSchema,
  tally,
  verdictFor,
  type Expectation,
  type Verdict,
} from "./score.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CASES = path.join(HERE, "cases");
const CLI = path.join(HERE, "..", "src", "node", "cli.ts");
const CASE_TIMEOUT_MS = 30 * 60 * 1000;
const RESULT_EXIT_CODES = new Set([0, 1]);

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

const loadCase = (name: string): Case => {
  const file = path.join(CASES, `${name}.expect.json`);
  try {
    const expectation = expectationSchema.parse(JSON.parse(readFileSync(file, "utf8")));
    return { name, document: path.join(CASES, `${name}.txt`), expectation };
  } catch (error) {
    throw new Error(`${file} を読めません: ${String(error)}`, { cause: error });
  }
};

export const caseNames = (): string[] =>
  readdirSync(CASES)
    .filter((file) => file.endsWith(".txt"))
    .map((file) => file.slice(0, -".txt".length))
    .sort();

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

const failed = (name: string, run: number, detail: string): Outcome => ({
  name,
  run,
  verdict: "失敗",
  found: [],
  rules: 0,
  detail,
});

const scoreState = (item: Case, run: number, stateFile: string): Outcome => {
  const state = stateSchema.parse(JSON.parse(readFileSync(stateFile, "utf8")));
  if (state.formalization === null) return failed(item.name, run, "論理式が保存されていません");
  const found = conflictLines(state.formalization, analyze(state.formalization));
  const asked = state.answers.map((answer) => answer.articles);
  const verdict = verdictFor(item.expectation, found, asked);
  return {
    name: item.name,
    run,
    verdict,
    found,
    rules: state.formalization.rules.length,
    detail: "",
  };
};

const runCase = (
  item: Case,
  run: number,
  llm: string | undefined,
  model: string | undefined,
): Outcome => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "tadashi-eval-"));
  try {
    const document = path.join(folder, path.basename(item.document));
    copyFileSync(item.document, document);
    const child = spawnSync(process.execPath, checkArgs(document, llm, model), {
      cwd: folder,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: CASE_TIMEOUT_MS,
    });
    if (child.status === null || !RESULT_EXIT_CODES.has(child.status)) {
      return failed(item.name, run, (child.stderr || child.stdout || String(child.error)).trim());
    }
    return scoreState(item, run, path.join(folder, `${item.name}.tadashi.json`));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
};

const describe = (outcome: Outcome): string => {
  const found = outcome.found.map((lines) => `[${lines.join("・")}]`).join(" ");
  const extra =
    outcome.detail === "" ? `式 ${outcome.rules} 個 ${found}` : outcome.detail.split("\n").at(-1);
  return `${outcome.name}（${outcome.run} 回目）: ${outcome.verdict}: ${extra ?? ""}`;
};

const summary = (outcomes: readonly Outcome[]): string => {
  const counts = tally(
    outcomes.flatMap((outcome) => (outcome.verdict === "失敗" ? [] : [outcome.verdict])),
  );
  const failures = outcomes.filter((outcome) => outcome.verdict === "失敗").length;
  const parts = Object.entries(counts).map(([verdict, count]) => `${verdict} ${count}`);
  return `合計: ${[...parts, `失敗 ${failures}`].join("、")}`;
};

const main = (): void => {
  const { values, positionals } = parseArgs({ options, allowPositionals: true });
  const runs = Number.parseInt(values.runs, 10);
  if (!Number.isInteger(runs) || runs < 1) throw new Error("--runs には 1 以上の整数を書きます");
  const names = positionals.length > 0 ? positionals : caseNames();
  const cases = names.map(loadCase);
  const outcomes = cases.flatMap((item) =>
    Array.from({ length: runs }, (_, index) => {
      const outcome = runCase(item, index + 1, values.llm, values.model);
      console.log(describe(outcome));
      return outcome;
    }),
  );
  console.log(summary(outcomes));
  if (values.out !== undefined) {
    const report = {
      date: new Date().toISOString(),
      llm: values.llm ?? "auto",
      model: values.model ?? null,
      outcomes,
    };
    writeFileSync(values.out, `${JSON.stringify(report, null, 2)}\n`);
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
