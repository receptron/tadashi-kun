import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  cachedFormula,
  exampleTextDigest,
  rememberTranslations,
  vocabularyDigest,
  type ExampleCache,
} from "../src/core/exampleCache.js";
import {
  checkExample,
  parseExamples,
  type ExampleFormula,
  type ExampleSource,
} from "../src/core/examples.js";
import type { Formalization } from "../src/core/schema.js";
import { stateSchema } from "../src/core/state.js";
import {
  createRandom,
  formalizationOf,
  lit,
  randomFormalization,
  rule,
  seedFromEnv,
} from "./helpers.js";

const TRAVEL = formalizationOf(["DayTrip", "Applied", "Paid"], []);
const [SOURCE, OTHER] = parseExamples(
  "日帰りで、申請していない → 旅費は出ない\n申請済み → 旅費が出る",
).examples;
const FORMULA: ExampleFormula = {
  premise: [lit("DayTrip"), lit("Applied", true)],
  expected: [lit("Paid", true)],
};

const remembered = (formalization: Formalization = TRAVEL): ExampleCache => {
  assert.ok(SOURCE !== undefined);
  return rememberTranslations(undefined, formalization, [{ source: SOURCE, formula: FORMULA }]);
};

const twoResults = (): ExampleSource => {
  assert.ok(SOURCE !== undefined);
  return { ...SOURCE, expected: ["旅費は出ない", "旅費は出る"] };
};

const lookUp = (cache: ExampleCache | undefined, formalization: Formalization, source = SOURCE) => {
  assert.ok(source !== undefined);
  return cachedFormula(cache, formalization, source);
};

describe("cachedFormula", () => {
  it("gives back what was remembered for the same text and vocabulary", () => {
    assert.deepEqual(lookUp(remembered(), TRAVEL), FORMULA);
  });

  it("still finds it when the example moved to another line", () => {
    assert.ok(SOURCE !== undefined);
    const moved: ExampleSource = { ...SOURCE, line: 40 };
    assert.deepEqual(lookUp(remembered(), TRAVEL, moved), FORMULA);
    assert.equal(exampleTextDigest(moved), exampleTextDigest(SOURCE));
  });

  it("finds nothing for another text or with no cache", () => {
    assert.equal(lookUp(remembered(), TRAVEL, OTHER), null);
    assert.equal(lookUp(undefined, TRAVEL), null);
    assert.ok(SOURCE !== undefined);
    assert.equal(lookUp(remembered(), TRAVEL, { ...SOURCE, expected: ["旅費は出る"] }), null);
  });

  it("drops everything when the entity or any predicate changes", () => {
    const changed: Formalization[] = [
      { ...TRAVEL, entity: "出張以外" },
      formalizationOf(["DayTrip", "Applied", "Paid", "Abroad"], []),
      formalizationOf(["DayTrip", "Applied"], []),
      { ...TRAVEL, predicates: TRAVEL.predicates.map((p) => ({ ...p, label: `${p.label}。` })) },
      formalizationOf(["DayTrip", "Applied", "Paid2"], []),
      {
        ...TRAVEL,
        predicates: [...TRAVEL.predicates, { id: "Abroad", label: "海外である" }],
      },
    ];
    const withAbroad = changed[changed.length - 1];
    const renamed: Formalization = {
      ...withAbroad,
      predicates: withAbroad.predicates.map((p) =>
        p.id === "Abroad" ? { ...p, id: "Abroad2" } : p,
      ),
    };
    assert.notEqual(vocabularyDigest(renamed), vocabularyDigest(withAbroad));
    assert.equal(
      lookUp(
        rememberTranslations(undefined, withAbroad, [
          { source: SOURCE ?? twoResults(), formula: FORMULA },
        ]),
        renamed,
      ),
      null,
    );
    changed.forEach((formalization) => {
      assert.notEqual(vocabularyDigest(formalization), vocabularyDigest(TRAVEL));
      assert.equal(lookUp(remembered(), formalization), null);
    });
  });
});

describe("cachedFormula keeps or misses", () => {
  it("keeps it when only the order of predicates changes", () => {
    const reordered = formalizationOf(["Paid", "DayTrip", "Applied"], []);
    assert.deepEqual(lookUp(remembered(), reordered), FORMULA);
  });

  it("keeps it when the rules change, and the check then gives the new verdict", () => {
    const ruled = formalizationOf(
      TRAVEL.predicates.map((p) => p.id),
      [rule("r1", [lit("DayTrip"), lit("Applied", true)], "all", [lit("Paid", true)])],
    );
    const formula = lookUp(remembered(), ruled);
    assert.deepEqual(formula, FORMULA);
    assert.ok(formula !== null);
    assert.equal(checkExample(TRAVEL.rules, formula).kind, "failed");
    assert.equal(checkExample(ruled.rules, formula).kind, "passed");
  });

  it("misses when only the order of the written results changes", () => {
    const source = twoResults();
    const cache = rememberTranslations(undefined, TRAVEL, [
      {
        source,
        formula: { premise: FORMULA.premise, expected: [lit("Paid", true), lit("Paid", true)] },
      },
    ]);
    assert.notEqual(lookUp(cache, TRAVEL, source), null);
    assert.equal(
      lookUp(cache, TRAVEL, { ...source, expected: [...source.expected].reverse() }),
      null,
    );
  });

  it("misses when only the situation of the text changes", () => {
    assert.ok(SOURCE !== undefined);
    assert.equal(lookUp(remembered(), TRAVEL, { ...SOURCE, premise: "日帰りで" }), null);
  });
});

describe("cachedFormula refuses a saved formula", () => {
  it("refuses a saved formula whose result count or predicates no longer fit", () => {
    const cache = remembered();
    const [saved] = cache.entries;
    assert.ok(saved !== undefined);
    const broken = (patch: Partial<typeof saved>): ExampleCache => ({
      ...cache,
      entries: [{ ...saved, ...patch }],
    });
    assert.equal(lookUp(broken({ expected: [] }), TRAVEL), null);
    assert.equal(lookUp(broken({ expected: [lit("Paid"), lit("DayTrip")] }), TRAVEL), null);
    assert.equal(lookUp(broken({ premise: [] }), TRAVEL), null);
    assert.equal(lookUp(broken({ premise: [lit("Approved")] }), TRAVEL), null);
    assert.equal(lookUp(broken({ expected: [lit("Approved")] }), TRAVEL), null);
  });

  it("whose results contradict each other, though the same entry is used when they agree", () => {
    const source = twoResults();
    const saved = (expected: ReturnType<typeof lit>[]): ExampleCache =>
      rememberTranslations(undefined, TRAVEL, [
        { source, formula: { premise: FORMULA.premise, expected } },
      ]);
    const agreeing = [lit("Paid"), lit("DayTrip")];
    assert.deepEqual(lookUp(saved(agreeing), TRAVEL, source)?.expected, agreeing);
    const cache = saved(agreeing);
    const contradicting: ExampleCache = {
      ...cache,
      entries: cache.entries.map((entry) => ({
        ...entry,
        expected: [lit("Paid"), lit("Paid", true)],
      })),
    };
    assert.equal(lookUp(contradicting, TRAVEL, source), null);
  });

  it("misses when the same text was saved twice, in either order", () => {
    const cache = remembered();
    const [saved] = cache.entries;
    assert.ok(saved !== undefined);
    const other = { ...saved, expected: [lit("DayTrip")] };
    [
      [saved, other],
      [other, saved],
    ].forEach((entries) => assert.equal(lookUp({ ...cache, entries }, TRAVEL), null));
  });
});

describe("cachedFormula through a save file", () => {
  it("survives a save file", () => {
    const state = stateSchema.parse(
      JSON.parse(
        JSON.stringify({
          version: 1,
          sourceFile: "規程.txt",
          answers: [],
          formalization: TRAVEL,
          exampleCache: remembered(),
        }),
      ),
    );
    assert.deepEqual(lookUp(state.exampleCache, TRAVEL), FORMULA);
  });
});

describe("rememberTranslations", () => {
  it("keeps other examples while the vocabulary stays and replaces the same text", () => {
    assert.ok(OTHER !== undefined && SOURCE !== undefined);
    const other: ExampleFormula = { premise: [lit("Applied")], expected: [lit("Paid")] };
    const both = rememberTranslations(remembered(), TRAVEL, [{ source: OTHER, formula: other }]);
    assert.deepEqual(lookUp(both, TRAVEL), FORMULA);
    assert.deepEqual(lookUp(both, TRAVEL, OTHER), other);
    const changed: ExampleFormula = { ...FORMULA, premise: [lit("DayTrip")] };
    const again = rememberTranslations(both, TRAVEL, [{ source: SOURCE, formula: changed }]);
    assert.equal(again.entries.length, 2);
    assert.deepEqual(lookUp(again, TRAVEL), changed);
  });
});

describe("rememberTranslations with the same text twice", () => {
  it("treats a situation in another order as the same formula", () => {
    assert.ok(SOURCE !== undefined);
    const reordered: ExampleFormula = { ...FORMULA, premise: [...FORMULA.premise].reverse() };
    const both = rememberTranslations(undefined, TRAVEL, [
      { source: SOURCE, formula: FORMULA },
      { source: SOURCE, formula: reordered },
    ]);
    assert.deepEqual(lookUp(both, TRAVEL), reordered);
  });

  it("treats a repeated condition as the same formula, but not results in another order", () => {
    assert.ok(SOURCE !== undefined);
    const repeated: ExampleFormula = {
      ...FORMULA,
      premise: [...FORMULA.premise, FORMULA.premise[0]],
    };
    const agreeing = rememberTranslations(undefined, TRAVEL, [
      { source: SOURCE, formula: FORMULA },
      { source: SOURCE, formula: repeated },
    ]);
    assert.deepEqual(lookUp(agreeing, TRAVEL), repeated);
    const source = twoResults();
    const results: ExampleFormula = {
      premise: FORMULA.premise,
      expected: [lit("Paid"), lit("DayTrip")],
    };
    const swapped: ExampleFormula = { ...results, expected: [...results.expected].reverse() };
    const conflicting = rememberTranslations(undefined, TRAVEL, [
      { source, formula: results },
      { source, formula: swapped },
    ]);
    assert.equal(lookUp(conflicting, TRAVEL, source), null);
  });
});

describe("rememberTranslations with formulas that disagree", () => {
  it("saves nothing for a text given two different formulas at once", () => {
    assert.ok(SOURCE !== undefined);
    const changed: ExampleFormula = { ...FORMULA, premise: [lit("DayTrip")] };
    const twice = rememberTranslations(remembered(), TRAVEL, [
      { source: SOURCE, formula: changed },
      { source: SOURCE, formula: FORMULA },
      { source: SOURCE, formula: FORMULA },
    ]);
    assert.equal(lookUp(twice, TRAVEL), null);
    const agreeing = rememberTranslations(undefined, TRAVEL, [
      { source: SOURCE, formula: FORMULA },
      { source: SOURCE, formula: FORMULA },
    ]);
    assert.equal(agreeing.entries.length, 1);
  });

  it("starts over when the vocabulary changed", () => {
    assert.ok(OTHER !== undefined);
    const wider = formalizationOf(["DayTrip", "Applied", "Paid", "Abroad"], []);
    const other: ExampleFormula = { premise: [lit("Abroad")], expected: [lit("Paid")] };
    const next = rememberTranslations(remembered(), wider, [{ source: OTHER, formula: other }]);
    assert.equal(next.entries.length, 1);
    assert.equal(lookUp(next, wider), null);
  });

  it("gives back every formula it remembered, for generated vocabularies", () => {
    const seed = seedFromEnv();
    console.log(`TADASHI_TEST_SEED=${seed}`);
    const random = createRandom(seed);
    Array.from({ length: 200 }, () => {
      const formalization = randomFormalization(random);
      const ids = formalization.predicates.map((predicate) => predicate.id);
      const pick = () => lit(ids[Math.floor(random() * ids.length)] ?? "A", random() < 0.5);
      const translated = Array.from({ length: 1 + Math.floor(random() * 4) }, (__, index) => ({
        source: { line: index + 1, premise: `場面${index}`, expected: [`結果${index}`] },
        formula: { premise: [pick(), pick()], expected: [pick()] },
      }));
      const cache = rememberTranslations(undefined, formalization, translated);
      translated.forEach(({ source, formula }) =>
        assert.deepEqual(cachedFormula(cache, formalization, source), formula, `seed ${seed}`),
      );
    });
  });
});
