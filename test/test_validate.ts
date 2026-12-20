import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formalizationSchema } from "../src/core/schema.js";
import { sameDescriptions, validateFormalization } from "../src/core/validate.js";
import { formalizationOf, lit, loadExample, rule } from "./helpers.js";

describe("validateFormalization", () => {
  it("rejects an assumption that says a property both holds and does not", () => {
    const broken = formalizationOf(["A", "B"], [], [[lit("A"), lit("B"), lit("A", true)]]);
    assert.deepEqual(validateFormalization(broken), [
      "前提「assume1」が、同じ性質を満たすとも満たさないとも言っています",
    ]);
    assert.deepEqual(validateFormalization(formalizationOf(["A"], [], [[lit("A"), lit("A")]])), []);
    const twoNames = formalizationOf(["A", "B"], [], [[lit("A"), lit("B", true)]]);
    assert.deepEqual(validateFormalization(twoNames), []);
  });

  it("accepts the examples", () => {
    assert.deepEqual(validateFormalization(loadExample("出張規程.tadashi.json")), []);
  });

  it("reports duplicates, reserved names and unknown predicates", () => {
    const broken = formalizationOf(["A", "witness"], [rule("A", [lit("Z")], "all", [])]);
    assert.deepEqual(validateFormalization(broken), [
      "名前「A」が重複しています",
      "名前「witness」は使えません",
      "述語「Z」が predicates にありません",
    ]);
  });

  it("names each repeated name once, in the order it first repeats, not the order it last appears", () => {
    const rules = ["B", "A", "B", "A"].map((id) => rule(id, [], "all", []));
    assert.deepEqual(validateFormalization(formalizationOf(["A", "C", "C"], rules)), [
      "名前「C」が重複しています",
      "名前「A」が重複しています",
      "名前「B」が重複しています",
    ]);
  });

  it("rejects identifiers Lean cannot use, through the schema", () => {
    const sample = formalizationOf(["A"], []);
    assert.equal(
      formalizationSchema.safeParse({ ...sample, predicates: [{ id: "日帰り", label: "x" }] })
        .success,
      false,
    );
    assert.equal(
      formalizationSchema.safeParse({ ...sample, predicates: [{ id: "1A", label: "x" }] }).success,
      false,
    );
    assert.equal(
      formalizationSchema.safeParse({ ...sample, limitations: undefined }).success,
      false,
    );
  });
});

describe("sameDescriptions", () => {
  it("reports one description given to two names, ignoring surrounding spaces", () => {
    const twice = formalizationOf(["P", "Pay"], []);
    const labelled = {
      ...twice,
      predicates: [
        { id: "P", label: "支給する" },
        { id: "Pay", label: " 支給する" },
      ],
    };
    assert.match(
      sameDescriptions(labelled).join("\n"),
      /述語の説明「支給する」が二つの名前に付いています/,
    );
  });

  it("finds nothing when every description differs", () => {
    assert.deepEqual(sameDescriptions(formalizationOf(["P", "Q"], [])), []);
  });
});
