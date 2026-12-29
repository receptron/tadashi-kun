import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { checkArgs, describeOutcome, summaryOf, type Outcome } from "../eval/run.js";
import { tally, VERDICTS, type Verdict } from "../eval/score.js";
import { createRandom, seedFromEnv } from "./helpers.js";

// The runner's output and arguments before permissions were scored, kept to compare against: a
// case without the field must print and run exactly as it did.
const CLI = path.join(import.meta.dirname, "..", "src", "node", "cli.ts");
type Previous = Omit<Outcome, "permissions">;
const previousDescribe = (outcome: Previous): string => {
  const found = outcome.found.map((lines) => `[${lines.join("・")}]`).join(" ");
  const extra = outcome.detail === "" ? `式 ${outcome.rules} 個 ${found}` : outcome.detail;
  return `${outcome.name}（${outcome.run} 回目）: ${outcome.verdict}: ${extra}`;
};
const previousSummary = (outcomes: readonly Previous[]): string => {
  const verdicts = outcomes.flatMap((outcome) =>
    outcome.verdict === "失敗" ? [] : [outcome.verdict],
  );
  const failures = outcomes.length - verdicts.length;
  const parts = Object.entries(tally(verdicts)).map(([verdict, count]) => `${verdict} ${count}`);
  return `合計: ${[...parts, `失敗 ${failures}`].join("、")}`;
};
const previousCheckArgs = (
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

const GENERATED = 500;
const MAX_OUTCOMES = 6;
const ARTICLES = ["第1条", "第2条", "第3条", "第10条"];
const OUTCOME_VERDICTS: (Verdict | "失敗")[] = [...VERDICTS, "失敗"];

const pick = <T>(random: () => number, items: readonly T[]): T =>
  items[Math.floor(random() * items.length)] ?? items[0];
const some = <T>(random: () => number, items: readonly T[]): T[] =>
  items.filter(() => random() < 0.5);

const outcomeOf = (random: () => number): Previous => ({
  name: pick(random, ["出張旅費", "例外-明記", "許可-比較", "a"]),
  run: 1 + Math.floor(random() * 3),
  verdict: pick(random, OUTCOME_VERDICTS),
  found: Array.from({ length: Math.floor(random() * 3) }, () => some(random, ARTICLES)),
  rules: Math.floor(random() * 5),
  detail: random() < 0.7 ? "" : pick(random, ["終了値 2", "論理式が保存されていません"]),
});

describe("a case without permissions, against the runner before them", () => {
  it("prints each outcome, the total and the arguments exactly as before", () => {
    const seed = seedFromEnv();
    console.log(`TADASHI_TEST_SEED=${seed}`);
    const random = createRandom(seed);
    Array.from({ length: GENERATED }).forEach(() => {
      const outcomes = Array.from({ length: Math.floor(random() * MAX_OUTCOMES) }, () =>
        outcomeOf(random),
      );
      const where = `seed ${seed}: ${JSON.stringify(outcomes)}`;
      outcomes.forEach((outcome) =>
        assert.equal(describeOutcome(outcome), previousDescribe(outcome), where),
      );
      assert.equal(summaryOf(outcomes), previousSummary(outcomes), where);
      const llm = pick(random, [undefined, "claude", "openai"]);
      const model = pick(random, [undefined, "m"]);
      const document = path.join("eval", "cases", `${pick(random, ["a", "出張旅費"])}.txt`);
      const expectation = { conflict: false, lines: [] };
      assert.deepEqual(
        checkArgs({ name: "a", document, expectation }, llm, model),
        previousCheckArgs(document, llm, model),
        where,
      );
    });
  });
});
