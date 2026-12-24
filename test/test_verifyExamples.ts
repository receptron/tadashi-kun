import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { rememberTranslations } from "../src/core/exampleCache.js";
import { generateExampleLean } from "../src/core/exampleLean.js";
import {
  checkExample,
  parseExamples,
  type ExampleFormula,
  type ExampleSource,
} from "../src/core/examples.js";
import { judgeLeanRun, type LeanRun } from "../src/core/leanOutput.js";
import type { Formalization } from "../src/core/schema.js";
import { DEFAULT_ASSUMPTION } from "../src/core/solve.js";
import { emptyState, type State } from "../src/core/state.js";
import type { ExampleRequest } from "../src/node/exampleCheck.js";
import { findLean, runLean } from "../src/node/lean.js";
import { exitCodeFor, verifyStep, type VerifyResult } from "../src/node/pipeline.js";
import { formalizationOf, lit, rule } from "./helpers.js";
import { deps, fakeIo } from "./pipelineFakes.js";

// 日帰りで申請していなければ支給しない。申請していれば支給する。
const TRAVEL = formalizationOf(
  ["DayTrip", "Applied", "Paid"],
  [
    rule("r1", [lit("DayTrip"), lit("Applied", true)], "all", [lit("Paid", true)]),
    rule("r2", [lit("Applied")], "all", [lit("Paid")]),
  ],
);
const PASSES: ExampleFormula = { premise: [lit("Applied")], expected: [lit("Paid")] };
const FAILS: ExampleFormula = { premise: [lit("DayTrip")], expected: [lit("Paid", true)] };

const sourcesOf = (lines: string[]): ExampleSource[] => parseExamples(lines.join("\n")).examples;

const stateWith = (
  formalization: Formalization,
  sources: ExampleSource[],
  formulas: ExampleFormula[],
): State => ({
  ...emptyState("規程.txt"),
  formalization,
  exampleCache: rememberTranslations(
    undefined,
    formalization,
    sources.map((source, index) => ({ source, formula: formulas[index] ?? PASSES })),
  ),
});

const offlineRequest = (sources: ExampleSource[], io = fakeIo()): ExampleRequest => ({
  sources,
  deps: {
    io,
    offline: true,
    getGenerator: () => {
      throw new Error("言語モデルは呼ばない");
    },
    confirmSend: async () => false,
    fileLabel: "規程.例.txt",
  },
});

const passingLean =
  (sources: string[]) =>
  async (source: string): Promise<LeanRun> => {
    sources.push(source);
    const names = [...source.matchAll(/^#print axioms (\S+)$/gmu)].map((match) => match[1]);
    const stdout = names.map((name) => `'${name}' depends on axioms: [propext]`).join("\n");
    return { exitCode: 0, stdout, stderr: "", timedOut: false };
  };

const verify = async (
  state: State,
  sources: ExampleSource[],
  runLean: ((source: string) => Promise<LeanRun>) | null,
) => {
  const io = fakeIo();
  const result = await verifyStep(
    state,
    deps({ io, runLean, examples: offlineRequest(sources, io) }),
  );
  return { result, lines: io.lines };
};

describe("verifyStep with examples", () => {
  it("sends the document and the examples to Lean in one file", async () => {
    const sources = sourcesOf(["申請済み → 旅費が出る", "日帰り → 旅費は出ない"]);
    const leanSources: string[] = [];
    const { result, lines } = await verify(
      stateWith(TRAVEL, sources, [PASSES, FAILS]),
      sources,
      passingLean(leanSources),
    );
    assert.equal(leanSources.length, 1);
    assert.match(leanSources[0] ?? "", /theorem consistent/u);
    assert.match(leanSources[0] ?? "", /namespace example_line1_/u);
    assert.match(leanSources[0] ?? "", /namespace example_line2_/u);
    assert.equal(exitCodeFor(result), 3);
    assert.ok(lines.includes("利用者の例: 2 件のうち、合格 1 件、不合格 1 件"), lines.join("\n"));
    assert.ok(lines.includes("Lean で確認をすべて終えた例: 2 件"), lines.join("\n"));
  });

  it("runs no Lean and ends with 2 when a reading is missing offline", async () => {
    const sources = sourcesOf(["申請済み → 旅費が出る", "日帰り → 旅費は出ない"]);
    const saved = stateWith(TRAVEL, sources.slice(0, 1), [PASSES]);
    const leanSources: string[] = [];
    const { result, lines } = await verify(saved, sources, passingLean(leanSources));
    assert.deepEqual(leanSources, []);
    assert.equal(exitCodeFor(result), 2);
    assert.ok(
      lines.some((line) => line.includes("規程.例.txt 2行目")),
      lines.join("\n"),
    );
    assert.ok(lines.includes("利用者の例をすべて確かめることはできませんでした。"));
  });

  it("counts no example as checked by Lean when Lean fails", async () => {
    const sources = sourcesOf(["申請済み → 旅費が出る"]);
    const failing = async (): Promise<LeanRun> => ({
      exitCode: 1,
      stdout: "",
      stderr: "error",
      timedOut: false,
    });
    const { result, lines } = await verify(stateWith(TRAVEL, sources, [PASSES]), sources, failing);
    assert.equal(exitCodeFor(result), 2);
    assert.ok(
      !lines.some((line) => line.startsWith("Lean で確認をすべて終えた例")),
      lines.join("\n"),
    );
  });

  it("says nothing about Lean for the examples when Lean is not used", async () => {
    const sources = sourcesOf(["申請済み → 旅費が出る"]);
    const { result, lines } = await verify(stateWith(TRAVEL, sources, [PASSES]), sources, null);
    assert.equal(exitCodeFor(result), 0);
    assert.ok(!lines.some((line) => line.includes("Lean で確認")), lines.join("\n"));
  });
});

const CHAIN_LENGTH = 13;
const chainIds = Array.from({ length: CHAIN_LENGTH }, (_, index) => `P${index}`);
const CHAIN = formalizationOf(
  chainIds,
  chainIds.slice(1).map((id, index) => rule(`r${index}`, [lit(`P${index}`)], "all", [lit(id)])),
);
const CHAIN_END: ExampleFormula = {
  premise: [lit("P0")],
  expected: [lit(`P${CHAIN_LENGTH - 1}`)],
};

describe("verifyStep with examples when a step falls short", () => {
  it("refuses a Lean run that answers only for the document's theorems", async () => {
    const sources = sourcesOf(["申請済み → 旅費が出る"]);
    const documentOnly = async (source: string): Promise<LeanRun> => {
      const names = [...source.matchAll(/^#print axioms (\S+)$/gmu)]
        .map((match) => match[1] ?? "")
        .filter((name) => !name.startsWith("example_"));
      const stdout = names.map((name) => `'${name}' depends on axioms: [propext]`).join("\n");
      return { exitCode: 0, stdout, stderr: "", timedOut: false };
    };
    const { result, lines } = await verify(
      stateWith(TRAVEL, sources, [PASSES]),
      sources,
      documentOnly,
    );
    assert.equal(exitCodeFor(result), 2);
    assert.ok(
      !lines.some((line) => line.startsWith("Lean で確認をすべて終えた例")),
      lines.join("\n"),
    );
  });

  it("shows the document's findings before a stop while reading the examples", async () => {
    const sources = sourcesOf(["申請済み → 旅費が出る"]);
    const io = fakeIo();
    const stopping: ExampleRequest = {
      sources,
      deps: {
        ...offlineRequest(sources, io).deps,
        offline: false,
        confirmSend: async () => {
          throw new Error("送る前に止めました");
        },
      },
    };
    await assert.rejects(
      verifyStep(stateWith(TRAVEL, [], []), deps({ io, runLean: null, examples: stopping })),
      /送る前に止めました/u,
    );
    assert.ok(
      io.lines.includes("結果: 式にした範囲では、矛盾は見つかりませんでした。"),
      io.lines.join("\n"),
    );
  });
});

const HOLES = 9;
const at = (pigeon: number, hole: number) => `p${pigeon}h${hole}`;
// Ten pigeons in nine holes once Gate holds, and a first rule that forbids Gate: the document has
// no conflict, but showing why "Gate" cannot happen runs into the search limit.
const gatedPigeonholes = (): Formalization => {
  const pigeons = Array.from({ length: HOLES + 1 }, (__, pigeon) => pigeon);
  const holes = Array.from({ length: HOLES }, (__, hole) => hole);
  const placed = pigeons.map((pigeon) =>
    rule(
      `in${pigeon}`,
      [lit("Gate")],
      "any",
      holes.map((hole) => lit(at(pigeon, hole))),
    ),
  );
  const alone = pigeons.slice(0, -1).flatMap((pigeon) =>
    holes.map((hole) =>
      rule(
        `only${pigeon}_${hole}`,
        [lit(at(pigeon, hole)), lit("Gate")],
        "all",
        pigeons.filter((other) => other > pigeon).map((other) => lit(at(other, hole), true)),
      ),
    ),
  );
  const names = ["Gate", ...pigeons.flatMap((pigeon) => holes.map((hole) => at(pigeon, hole)))];
  return formalizationOf(names, [
    rule("noGate", [], "all", [lit("Gate", true)]),
    ...placed,
    ...alone,
  ]);
};

describe("verifyStep when making the Lean evidence stops", () => {
  it("shows the document's findings before the stop", async () => {
    const sources = sourcesOf(["門がある → 門がある"]);
    const gate: ExampleFormula = { premise: [lit("Gate")], expected: [lit("Gate")] };
    const formalization = gatedPigeonholes();
    const io = fakeIo();
    const neverRun = async (): Promise<LeanRun> => {
      throw new Error("Lean は走らせない");
    };
    await assert.rejects(
      verifyStep(
        stateWith(formalization, sources, [gate]),
        deps({ io, runLean: neverRun, examples: offlineRequest(sources, io) }),
      ),
      (error: unknown) => error instanceof Error && !error.message.includes("Lean は走らせない"),
    );
    assert.ok(
      io.lines.includes("結果: 式にした範囲では、矛盾は見つかりませんでした。"),
      io.lines.join("\n"),
    );
  });
});

describe("verifyStep with an example too wide for Lean", () => {
  it("names the skipped line and does not count it as checked", async () => {
    const sources = sourcesOf(["", "最初 → 最後"]);
    const leanSources: string[] = [];
    const { result, lines } = await verify(
      stateWith(CHAIN, sources, [CHAIN_END]),
      sources,
      passingLean(leanSources),
    );
    assert.equal(exitCodeFor(result), 0);
    assert.ok(lines.some((line) => line.startsWith("Lean: 2行目の例の確認を一つ省きました")));
    assert.ok(lines.includes("Lean で確認をすべて終えた例: 0 件"), lines.join("\n"));
  });
});

const verdict = (overrides: Partial<VerifyResult>): VerifyResult => ({
  analysis: { assumptions: [], conflicts: [], model: null },
  lean: null,
  ...overrides,
});

const conflict = { assumption: DEFAULT_ASSUMPTION, ruleIds: ["r1"] };
const okLean = { ok: true, theorems: [], problems: [] };
const badLean = { ok: false, theorems: [], problems: [] };
const failedExamples = {
  kind: "completed" as const,
  fresh: [],
  checked: [
    {
      source: { line: 1, premise: "日帰り", expected: ["旅費は出ない"] },
      line: 1,
      formula: FAILS,
      result: { kind: "impossible" as const },
    },
  ],
};

describe("exitCodeFor with examples", () => {
  const cases: { name: string; result: VerifyResult; code: number }[] = [
    { name: "nothing wrong", result: verdict({ lean: okLean }), code: 0 },
    { name: "an example fails", result: verdict({ examples: failedExamples }), code: 3 },
    {
      name: "a conflict outranks a failed example",
      result: verdict({
        analysis: { assumptions: [], conflicts: [conflict], model: null },
        examples: failedExamples,
      }),
      code: 1,
    },
    {
      name: "Lean failing outranks everything",
      result: verdict({
        lean: badLean,
        analysis: { assumptions: [], conflicts: [conflict], model: null },
        examples: failedExamples,
      }),
      code: 2,
    },
    {
      name: "examples that could not all be read outrank a conflict",
      result: verdict({
        analysis: { assumptions: [], conflicts: [conflict], model: null },
        examples: { kind: "incomplete" },
      }),
      code: 2,
    },
  ];
  cases.forEach(({ name, result, code }) => {
    it(name, () => assert.equal(exitCodeFor(result), code));
  });
});

const leanPath = findLean(undefined, process.env);
const skipWithoutLean = leanPath === null ? "lean が見つからない" : false;
const realLean = (source: string): Promise<LeanRun> =>
  runLean(leanPath ?? "lean", source, undefined);

describe("verifyStep with examples checked by Lean", { skip: skipWithoutLean }, () => {
  it("passes Lean for the document and its examples together", async () => {
    const sources = sourcesOf(["申請済み → 旅費が出る", "日帰り → 旅費は出ない"]);
    const { result, lines } = await verify(
      stateWith(TRAVEL, sources, [PASSES, FAILS]),
      sources,
      realLean,
    );
    assert.equal(result.lean?.ok, true, lines.join("\n"));
    assert.equal(exitCodeFor(result), 3);
  });

  it("refuses a passed example whose witness breaks only the second rule", async () => {
    const [judged] = sourcesOf(["申請済み → 旅費が出る"]).map((source) => ({
      line: source.line,
      formula: PASSES,
      result: checkExample(TRAVEL.rules, PASSES),
    }));
    assert.ok(judged !== undefined && judged.result.kind === "passed");
    const breaksR2 = { DayTrip: false, Applied: true, Paid: false };
    const forged = { ...judged, result: { kind: "passed" as const, witness: breaksR2 } };
    const lean = async (example: typeof judged) => {
      const document = generateExampleLean(TRAVEL, [example]);
      return judgeLeanRun(await realLean(document.source), document.theorems).ok;
    };
    assert.equal(await lean(judged), true);
    assert.equal(await lean(forged), false);
  });
});
