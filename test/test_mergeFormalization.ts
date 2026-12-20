import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mergeFormalizations, sectionProblems } from "../src/core/mergeFormalization.js";
import type { Formalization } from "../src/core/schema.js";
import { formalizationOf, lit, rule } from "./helpers.js";

const first = formalizationOf(
  ["P", "Q"],
  [rule("rule1", [lit("P")], "all", [lit("Q")])],
  [[lit("P")]],
);

const second = (overrides: Partial<Formalization> = {}): Formalization => ({
  ...formalizationOf(["R"], [rule("rule2", [lit("P")], "all", [lit("R", true)])]),
  ...overrides,
});

describe("mergeFormalizations", () => {
  it("keeps the first entity and adds the rest in order", () => {
    const merged = mergeFormalizations(first, second({ entity: "別のもの" }));
    assert.equal(merged.entity, "対象");
    assert.deepEqual(
      merged.predicates.map((predicate) => predicate.id),
      ["P", "Q", "R"],
    );
    assert.deepEqual(
      merged.rules.map((item) => item.id),
      ["rule1", "rule2"],
    );
    assert.equal(merged.assumptions.length, 1);
  });

  it("keeps a predicate repeated with the same meaning once", () => {
    const repeated = second({
      predicates: [
        { id: "P", label: "P" },
        { id: "R", label: "R" },
      ],
    });
    assert.deepEqual(
      mergeFormalizations(first, repeated).predicates.map((predicate) => predicate.id),
      ["P", "Q", "R"],
    );
  });

  it("keeps a predicate repeated with another meaning twice, so the name is reported", () => {
    const relabeled = second({ predicates: [{ id: "P", label: "別の意味" }] });
    assert.deepEqual(
      mergeFormalizations(first, relabeled).predicates.map((predicate) => predicate.id),
      ["P", "Q", "P"],
    );
  });

  it("joins limitations and assumptions without dropping any", () => {
    const merged = mergeFormalizations(
      { ...first, limitations: ["一つ目"] },
      second({
        limitations: ["二つ目"],
        assumptions: [{ id: "a2", description: "d", literals: [] }],
      }),
    );
    assert.deepEqual(merged.limitations, ["一つ目", "二つ目"]);
    assert.deepEqual(
      merged.assumptions.map((item) => item.id),
      ["assume1", "a2"],
    );
  });
});

describe("sectionProblems", () => {
  it("finds nothing in a section that uses earlier predicates and new names", () => {
    assert.deepEqual(sectionProblems(first, second()), []);
  });

  it("asks to reuse a known predicate instead of a second name with the same description", () => {
    const renamed = second({
      predicates: [
        { id: "Apply", label: "P" },
        { id: "R", label: "R" },
      ],
    });
    assert.match(
      sectionProblems(first, renamed).join("\n"),
      /述語「Apply」（P）は、先の区切りの「P」と同じ説明です/,
    );
    assert.deepEqual(sectionProblems(first, second()), []);
  });

  it("treats a description that differs only by surrounding spaces as the same", () => {
    const spaced = second({
      predicates: [
        { id: "Apply", label: " P " },
        { id: "R", label: "R" },
      ],
    });
    assert.match(
      sectionProblems(first, spaced).join("\n"),
      /述語「Apply」（ P ）は、先の区切りの「P」/,
    );
  });

  it("checks the first section on its own", () => {
    assert.deepEqual(sectionProblems(null, first), []);
    assert.match(sectionProblems(null, second()).join("\n"), /述語「P」が predicates にありません/);
  });

  it("asks for the same entity", () => {
    assert.match(
      sectionProblems(first, second({ entity: "旅行" })).join("\n"),
      /「対象」にしてください（「旅行」/,
    );
  });

  it("asks for one meaning per predicate name", () => {
    const problems = sectionProblems(
      first,
      second({
        predicates: [
          { id: "Q", label: "違う" },
          { id: "R", label: "R" },
        ],
      }),
    );
    assert.match(problems.join("\n"), /述語「Q」は先の区切りで「Q」としています/);
  });

  it("reports a rule or assumption name used in an earlier section", () => {
    const reused = second({ rules: [rule("rule1", [], "all", [lit("R")])] });
    assert.match(sectionProblems(first, reused).join("\n"), /名前「rule1」が重複しています/);
  });

  it("reports a predicate nobody defined", () => {
    const unknown = second({ rules: [rule("rule2", [], "all", [lit("S")])] });
    assert.match(sectionProblems(first, unknown).join("\n"), /述語「S」が predicates にありません/);
  });
});

describe("sectionProblems: descriptions", () => {
  it("asks again when the first section gives one description to two names", () => {
    const doubled = {
      ...first,
      predicates: [
        { id: "P", label: "支給する" },
        { id: "Q", label: "支給する" },
      ],
    };
    assert.match(
      sectionProblems(null, doubled).join("\n"),
      /述語の説明「支給する」が二つの名前に付いています/,
    );
  });

  it("asks again when one section gives one description to two new names", () => {
    const doubled = second({
      predicates: [
        { id: "R", label: "支給する" },
        { id: "Pay", label: "支給する " },
      ],
    });
    assert.match(
      sectionProblems(first, doubled).join("\n"),
      /述語の説明「支給する」が二つの名前に付いています/,
    );
  });
});
