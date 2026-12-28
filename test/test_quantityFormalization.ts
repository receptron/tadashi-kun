import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { carryOver } from "../src/core/carryOver.js";
import { describeAnalysis, describeRule } from "../src/core/explain.js";
import { lineMarks } from "../src/core/lineMarks.js";
import {
  mergeFormalizations,
  sectionProblems,
  withKnownNames,
} from "../src/core/mergeFormalization.js";
import { quantitiesFor } from "../src/core/quantities.js";
import type { QuantityComparison } from "../src/core/quantityIntervals.js";
import { permissionProblems } from "../src/core/savedPermissions.js";
import { formalizationSchema, type Formalization } from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import { validateFormalization } from "../src/core/validate.js";
import { formalizationOf, lit, loadExample, rule } from "./helpers.js";
import { compared, comparedFormalization, ORACLE_OPERATORS } from "./quantityHelpers.js";

const over5 = compared("Over5", ">", 5);
const atMost5 = compared("AtMost5", "<=", 5);

const fare = (formalization: Formalization): Formalization =>
  comparedFormalization(["Approved"], [over5, atMost5], formalization.rules, [[lit("Over5")]]);

describe("saved formalizations with quantities", () => {
  it("loads a formalization saved before quantities, unchanged when written again", () => {
    const saved = loadExample("出張規程.tadashi.json");
    const parsed = formalizationSchema.parse(JSON.parse(JSON.stringify(saved)));
    assert.equal(JSON.stringify(parsed), JSON.stringify(saved));
    assert.ok(!("quantities" in parsed));
    assert.ok(parsed.predicates.every((predicate) => !("comparison" in predicate)));
  });

  it("keeps quantities and comparisons through a save", () => {
    const formalization = fare(formalizationOf([], []));
    const parsed = formalizationSchema.parse(JSON.parse(JSON.stringify(formalization)));
    assert.deepEqual(parsed, formalization);
  });

  it("refuses a compared value that is not an exact integer", () => {
    const broken = (value: number) => ({
      ...fare(formalizationOf([], [])),
      predicates: [{ id: "P", label: "p", comparison: { quantity: "Fare", operator: ">", value } }],
    });
    assert.ok(!formalizationSchema.safeParse(broken(1.5)).success);
    assert.ok(!formalizationSchema.safeParse(broken(Number.MAX_SAFE_INTEGER)).success);
    assert.ok(formalizationSchema.safeParse(broken(Number.MAX_SAFE_INTEGER - 1)).success);
  });
});

describe("validating quantities", () => {
  it("accepts declared quantities with possible assumptions", () => {
    assert.deepEqual(validateFormalization(fare(formalizationOf([], []))), []);
  });

  it("refuses an assumption no value can meet, beside the plain contradiction", () => {
    const formalization = comparedFormalization(
      ["A"],
      [over5, atMost5],
      [],
      [
        [lit("Over5"), lit("AtMost5")],
        [lit("A"), lit("A", true), lit("Over5"), lit("AtMost5")],
        [lit("Over5"), lit("AtMost5", true)],
      ],
    );
    assert.deepEqual(validateFormalization(formalization), [
      "前提「assume2」が、同じ性質を満たすとも満たさないとも言っています",
      "前提「assume1」の量の比べ方を、同時に満たす値がありません",
    ]);
  });

  it("refuses an undeclared quantity, a reserved or repeated id, and one name and unit twice", () => {
    const base = fare(formalizationOf([], []));
    const undeclared = { ...base, quantities: [] };
    assert.deepEqual(validateFormalization(undeclared), ["量「Fare」が quantities にありません"]);
    const reserved = { ...base, quantities: [{ id: "Prop", label: "x", unit: "" }] };
    assert.ok(validateFormalization(reserved).includes("名前「Prop」は使えません"));
    const clashing = { ...base, quantities: [{ id: "Approved", label: "x", unit: "" }] };
    assert.ok(validateFormalization(clashing).includes("名前「Approved」が重複しています"));
    const twice = {
      ...base,
      quantities: [...(base.quantities ?? []), { id: "Cost", label: "交通費", unit: "円" }],
    };
    assert.equal(validateFormalization(twice).length, 1);
    assert.match(validateFormalization(twice)[0], /量「交通費」（単位「円」）が二つの名前/);
    const otherUnit = {
      ...base,
      quantities: [...(base.quantities ?? []), { id: "Cost", label: "交通費", unit: "万円" }],
    };
    assert.deepEqual(validateFormalization(otherUnit), []);
  });
});

describe("validating compared values handed over directly", () => {
  it("refuses a value that is not an exact integer even when no schema read it", () => {
    const base = fare(formalizationOf([], []));
    const half = { quantity: "Fare", operator: ">" as const, value: 0.5 };
    const inexact = {
      ...base,
      predicates: [...base.predicates, { id: "Half", label: "半分", comparison: half }],
    };
    assert.deepEqual(validateFormalization(inexact), [
      "述語「Half」の比べる値が、正確に扱える範囲の整数ではありません",
    ]);
  });
});

describe("permissions and comparisons", () => {
  it("refuses a comparison as the act a permission allows", () => {
    const formalization = fare(formalizationOf([], []));
    const permission = (permits: string) => ({
      id: "permission1",
      article: "第1条",
      source: "",
      when: [lit("Over5")],
      permits: lit(permits),
    });
    const saved = (permits: string) => ({
      version: 1 as const,
      basisDigest: "",
      predicates: [],
      permissions: [permission(permits)],
    });
    assert.deepEqual(permissionProblems(formalization, saved("Approved")), []);
    assert.deepEqual(permissionProblems(formalization, saved("AtMost5")), [
      "許可 permission1 の行いが量の比較になっています。してよい行いは比較にできません",
    ]);
  });
});

describe("merging sections with quantities", () => {
  const first = fare(formalizationOf([], []));
  const second = comparedFormalization([], [over5], [rule("r9", [lit("Over5")], "all", [])]);

  it("keeps a quantity both sections declare once, and absent stays absent", () => {
    const merged = mergeFormalizations(first, second);
    assert.deepEqual(merged.quantities, first.quantities);
    const plain = mergeFormalizations(formalizationOf(["A"], []), formalizationOf(["B"], []));
    assert.ok(!("quantities" in plain));
  });

  it("asks to rename a quantity or a comparison that changed meaning", () => {
    const relabeled = { ...second, quantities: [{ id: "Fare", label: "宿泊費", unit: "円" }] };
    assert.ok(
      sectionProblems(first, relabeled).some((line) => line.startsWith("量「Fare」は先の区切りで")),
    );
    const moved = comparedFormalization([], [compared("Over5", ">", 6)], []);
    const renamed = {
      ...moved,
      predicates: moved.predicates.map((predicate) => ({ ...predicate, label: "Fare > 5" })),
    };
    assert.ok(sectionProblems(first, renamed).some((line) => line.includes("比べ方が違います")));
    assert.deepEqual(sectionProblems(first, second), []);
  });

  it("shows a later section with the quantities and predicates declared before it", () => {
    const later = formalizationOf([], [rule("r9", [lit("Over5")], "all", [])]);
    const shown = withKnownNames(first, later);
    assert.deepEqual(shown.quantities, first.quantities);
    assert.deepEqual(shown.predicates, first.predicates);
    assert.deepEqual(shown.rules, later.rules);
    assert.deepEqual(shown.assumptions, later.assumptions);
    const plain = withKnownNames(formalizationOf(["A"], []), formalizationOf(["B"], []));
    assert.ok(!("quantities" in plain));
    assert.equal(withKnownNames(null, later), later);
  });

  it("carries over only the quantities a kept predicate compares", () => {
    const days = compared("Short", "<=", 7, "Days");
    const both = comparedFormalization([], [over5, days], []);
    assert.deepEqual(quantitiesFor(both, both.predicates.slice(0, 1)), {
      quantities: [{ id: "Fare", label: "交通費", unit: "円" }],
    });
    assert.deepEqual(quantitiesFor(formalizationOf(["A"], []), []), {});
  });
});

describe("explaining comparisons", () => {
  it("writes the comparison beside its words, and the chosen values in a model", () => {
    const formalization = comparedFormalization(
      ["Approved"],
      [over5],
      [rule("r1", [lit("Over5")], "all", [lit("Approved")])],
      [[lit("Over5")]],
    );
    assert.equal(
      describeRule(formalization, formalization.rules[0]),
      "対象について「Fare > 5」（交通費 > 5円）が成り立つならば、「Approved」が成り立つ。",
    );
    assert.deepEqual(describeAnalysis(formalization, analyze(formalization)).slice(1), [
      "  対象 1: 「Approved」が成り立つ、「Fare > 5」（交通費 > 5円）が成り立つ、交通費は 6円",
    ]);
  });
});

describe("carrying quantities over to an edited document", () => {
  const BEFORE = ["第1条 交通費が5円を超えるときは承認する。", "第2条 7日以内に届け出る。"].join(
    "\n",
  );
  const sourced = (id: string, article: string, predicate: string) => ({
    ...rule(id, [lit(predicate)], "all", [lit("Approved")]),
    article,
    source:
      BEFORE.split("\n")
        .find((line) => line.startsWith(article))
        ?.slice(article.length + 1) ?? "",
  });
  const formalization = comparedFormalization(
    ["Approved"],
    [over5, compared("Within7", "<=", 7, "Days")],
    [sourced("rule1", "第1条", "Over5"), sourced("rule2", "第2条", "Within7")],
  );
  const work = (saved: Formalization) => ({
    lines: lineMarks(splitArticles(BEFORE)),
    answers: [],
    formalization: saved,
  });
  const carried = (saved: Formalization) => {
    const result = carryOver(work(saved), splitArticles(BEFORE.replace("7日以内", "10日以内")));
    if (!result.ok) throw new Error(result.reason);
    return result.carried.formalization;
  };

  it("keeps the quantities the kept rules compare, and only those", () => {
    assert.deepEqual(carried(formalization).quantities, [
      { id: "Fare", label: "交通費", unit: "円" },
    ]);
  });

  it("adds no quantities to a formalization saved before them", () => {
    const plain = formalizationOf(["Approved", "Over5", "Within7"], formalization.rules);
    assert.ok(!("quantities" in carried(plain)));
  });
});

describe("merging sections, one field at a time", () => {
  const first = fare(formalizationOf([], []));
  const changedComparison = (field: Partial<QuantityComparison>) => {
    const moved = comparedFormalization([], [{ ...over5, ...field }], []);
    return {
      ...moved,
      quantities: [...(first.quantities ?? []), ...(moved.quantities ?? [])],
      predicates: moved.predicates.map((predicate) => ({ ...predicate, label: "Fare > 5" })),
    };
  };

  it("asks to rename a comparison whose operator alone changed", () => {
    const problems = sectionProblems(first, changedComparison({ operator: ">=" }));
    assert.ok(problems.some((line) => line.includes("比べ方が違います")));
  });

  it("asks to rename a comparison whose quantity alone changed", () => {
    const problems = sectionProblems(first, changedComparison({ quantity: "Days" }));
    assert.ok(problems.some((line) => line.includes("比べ方が違います")));
  });

  it("asks to rename a quantity whose unit alone changed", () => {
    const later = { ...first, quantities: [{ id: "Fare", label: "交通費", unit: "万円" }] };
    assert.ok(
      sectionProblems(first, later).some((line) => line.startsWith("量「Fare」は先の区切りで")),
    );
  });

  it("keeps a quantity a later section introduces first", () => {
    const plain = formalizationOf(["Approved"], []);
    const merged = mergeFormalizations(plain, first);
    assert.deepEqual(merged.quantities, first.quantities);
    assert.deepEqual(withKnownNames(plain, first).quantities, first.quantities);
    assert.deepEqual(sectionProblems(plain, first), []);
  });
});

describe("a later section repeating a quantity", () => {
  const first = fare(formalizationOf([], []));
  const redeclaring = (copies: number) => ({
    ...formalizationOf([], []),
    quantities: Array.from({ length: copies }, () => ({ id: "Fare", label: "交通費", unit: "円" })),
  });

  it("may declare an inherited quantity again once, but not twice", () => {
    assert.deepEqual(sectionProblems(first, redeclaring(1)), []);
    assert.deepEqual(sectionProblems(first, redeclaring(2)), [
      "量「Fare」がこの区切りの中で二つあります。一つにしてください",
    ]);
  });
});

describe("quantities told apart by name and unit", () => {
  const declared = (quantities: { id: string; label: string; unit: string }[]) => ({
    ...fare(formalizationOf([], [])),
    quantities,
  });

  it("ignores spaces around the name or the unit when looking for one quantity twice", () => {
    const paddedLabel = declared([
      { id: "Fare", label: "交通費", unit: "円" },
      { id: "Cost", label: " 交通費 ", unit: "円" },
    ]);
    const paddedUnit = declared([
      { id: "Fare", label: "交通費", unit: "円" },
      { id: "Cost", label: "交通費", unit: " 円" },
    ]);
    [paddedLabel, paddedUnit].forEach((formalization) =>
      assert.match(validateFormalization(formalization).join("\n"), /二つの名前に付いています/),
    );
  });

  it("keeps both declarations of one id with different units, so the merge is refused", () => {
    const first = fare(formalizationOf([], []));
    const later = { ...first, quantities: [{ id: "Fare", label: "交通費", unit: "万円" }] };
    const merged = mergeFormalizations(first, later);
    assert.equal(merged.quantities?.length, 2);
    assert.ok(validateFormalization(merged).includes("名前「Fare」が重複しています"));
  });
});

describe("how each comparison is shown", () => {
  it("writes the six operators as mathematical signs", () => {
    const shown = ORACLE_OPERATORS.map((operator) => {
      const formalization = comparedFormalization(
        [],
        [compared("Q", operator, 5)],
        [rule("r1", [lit("Q")], "all", [])],
      );
      return describeRule(formalization, formalization.rules[0]);
    });
    assert.deepEqual(
      shown.map((line) => /（交通費 (\S+) 5円）/.exec(line)?.[1]),
      ["<", "≤", ">", "≥", "=", "≠"],
    );
  });
});

describe("merging a predicate whose comparison moved", () => {
  const fareOver = (value: number): Formalization => {
    const moved = comparedFormalization([], [compared("Over5", ">", value)], []);
    return {
      ...moved,
      predicates: moved.predicates.map((predicate) => ({ ...predicate, label: "交通費が多い" })),
    };
  };

  it("keeps both declarations when only the threshold differs, so validation reports the name", () => {
    const merged = mergeFormalizations(fareOver(5), fareOver(6));
    assert.deepEqual(
      merged.predicates.map((predicate) => predicate.comparison?.value),
      [5, 6],
    );
    assert.ok(validateFormalization(merged).includes("名前「Over5」が重複しています"));
  });

  it("keeps an identical declaration once", () => {
    const merged = mergeFormalizations(fareOver(5), fareOver(5));
    assert.equal(merged.predicates.length, 1);
    assert.ok(!validateFormalization(merged).some((line) => line.includes("重複")));
  });
});
