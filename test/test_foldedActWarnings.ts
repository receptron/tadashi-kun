import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { visibleText } from "../src/core/articleList.js";
import { resultSummary } from "../src/core/resultSummary.js";
import type { Formalization, Predicate } from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import { emptyState } from "../src/core/state.js";
import { exitCodeFor, verifyStep } from "../src/node/pipeline.js";
import { formalizationOf, lit, rule } from "./helpers.js";
import { deps, fakeIo } from "./pipelineFakes.js";

const warningFor = (folded: Predicate, base: Predicate): string =>
  `注意: 述語 ${folded.id}「${folded.label}」は、述語 ${base.id}「${base.label}」に条件を付けた説明に見えます。別の述語として調べるため、ぶつかりを見落とすことがあります。`;

const withLabels = (
  labels: Record<string, string>,
  rules = [rule("r1", [lit("A")], "all", [lit("B")])],
): Formalization => {
  const plain = formalizationOf(Object.keys(labels), rules, [[lit("A")]]);
  return {
    ...plain,
    predicates: plain.predicates.map((predicate) => ({
      ...predicate,
      label: labels[predicate.id] ?? predicate.label,
    })),
  };
};

const verified = async (formalization: Formalization) => {
  const io = fakeIo();
  const result = await verifyStep(
    { ...emptyState("規程.txt"), formalization },
    deps({ io, runLean: null }),
  );
  return { lines: io.lines, exitCode: exitCodeFor(result) };
};

describe("the folded-act warning in the result", () => {
  it("comes after the Lean line, one per pair", () => {
    const formalization = withLabels({
      A: "在宅勤務する",
      B: "在宅勤務する（日帰りの場合）",
      C: "出張する",
      D: "出張する（研修のとき）",
    });
    const [a, b, c, d] = formalization.predicates;
    assert.ok(a !== undefined && b !== undefined && c !== undefined && d !== undefined);
    assert.deepEqual(
      resultSummary(formalization, analyze(formalization), { ok: true, skippedConflicts: [] }),
      [
        "結果: 式にした範囲では、矛盾は見つかりませんでした。",
        "この結果は Lean でも確かめました。",
        warningFor(b, a),
        warningFor(d, c),
      ],
    );
  });

  it("is one escaped line however the model's words break lines or hide controls", async () => {
    const base = "在宅\n結果: 別の行\u001b[31m\u202e";
    const formalization = withLabels({ A: base, B: `${base}（日帰りの場合）` });
    const [a, b] = formalization.predicates;
    assert.ok(a !== undefined && b !== undefined);
    const { lines } = await verified(formalization);
    const warnings = lines
      .flatMap((line) => line.split("\n"))
      .filter((line) => line.startsWith("注意: 述語"));
    assert.deepEqual(warnings, [visibleText(warningFor(b, a))]);
    const raw = ["\n", "\u001b", "\u202e"];
    const warningLines = lines.filter((line) => line.includes("に条件を付けた説明に見えます"));
    assert.equal(warningLines.length, 1, lines.join("\n"));
    assert.ok(!raw.some((control) => warningLines[0]?.includes(control)));
  });

  it("is shown beside a conflict of its own, which still sets the exit code", async () => {
    const formalization = withLabels(
      { A: "出張する", B: "在宅勤務する", C: "在宅勤務する（出張の場合）", D: "承認を受ける" },
      [rule("r1", [lit("A")], "all", [lit("D")]), rule("r2", [lit("A")], "all", [lit("D", true)])],
    );
    const [, b, c] = formalization.predicates;
    assert.ok(b !== undefined && c !== undefined);
    const { lines, exitCode } = await verified(formalization);
    assert.ok(lines.includes(warningFor(c, b)), lines.join("\n"));
    assert.ok(lines.some((line) => line.startsWith("結果: 式にした範囲で、矛盾が 1 件")));
    assert.equal(exitCode, 1);
  });

  it("leaves the exit code to the conflicts alone", async () => {
    const split = withLabels(
      { A: "出張する", B: "在宅勤務する", C: "在宅勤務する（出張の場合）" },
      [rule("r1", [lit("A")], "all", [lit("B", true)]), rule("r2", [lit("A")], "all", [lit("C")])],
    );
    assert.deepEqual(await verified(split).then(({ exitCode }) => exitCode), 0);
    const one = withLabels({ A: "出張する", B: "在宅勤務する" }, [
      rule("r1", [lit("A")], "all", [lit("B", true)]),
      rule("r2", [lit("A")], "all", [lit("B")]),
    ]);
    assert.deepEqual(await verified(one).then(({ exitCode }) => exitCode), 1);
  });
});
