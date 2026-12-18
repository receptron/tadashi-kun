import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, it } from "node:test";
import { MAX_CLAUSE_LITERALS, toClauses } from "../src/core/clauses.js";
import type { Assumption, Formalization, Literal, Rule } from "../src/core/schema.js";
import {
  analyze,
  findWitness,
  literalHolds,
  MAX_SEARCH_STEPS,
  minimizeConflict,
  stepLimit,
  findWitnessWithin,
  ruleHolds,
} from "../src/core/solve.js";
import type { Assignment } from "../src/index.browser.js";
import {
  createRandom,
  formalizationOf,
  lit,
  loadExample,
  randomFormalization,
  rule,
  seedFromEnv,
} from "./helpers.js";

const RANDOM_CASES = 400;
const WIDE_PREDICATES = 1000;
const ENUMERABLE = 20;
// Large enough that multiplying out the repeats on either side alone would exceed the size limit.
const REPEATS = 1_000_001;
// Clause-form size the solver accepts, and a square just past it.
const SQUARE_SIDE = 1000;
const NONE: Assumption = { id: "a", description: "", literals: [] };
// Past plain enumeration, so a size miscount cannot be rescued by the enumeration fallback.
const pastEnumeration = rule(
  "free",
  [],
  "any",
  Array.from({ length: ENUMERABLE + 1 }, (__, index) => lit(`F${String(index).padStart(2, "0")}`)),
);
// Enough to look at the four sign combinations of two predicates a few times over.
const TAUTOLOGY_STEPS = 100;
// Literal looks per predicate for inputs that should need no real search.
const STEPS_PER_PREDICATE = 40;
const FAMILY_SIZE = 600;
// Distinct wide clauses the search revisits; counted per clause they would fit the limit below.
const WIDE_CLAUSES = 50;
// Pigeons into one fewer holes: unsatisfiable, and hard for this kind of search at this size.
const HOLES = 9;
// A predicate name long enough that copying it once per clause would be slow.
const LONG_NAME = 100_000;
// A stack well below Node's default, in KiB.
const SMALL_STACK = 256;
const at = (pigeon: number, hole: number) => `p${pigeon}h${hole}`;
const pigeonholes = (): Rule[] => {
  const pigeons = Array.from({ length: HOLES + 1 }, (__, pigeon) => pigeon);
  const holes = Array.from({ length: HOLES }, (__, hole) => hole);
  const placed = pigeons.map((pigeon) =>
    rule(
      `in${pigeon}`,
      [],
      "any",
      holes.map((hole) => lit(at(pigeon, hole))),
    ),
  );
  const alone = pigeons.flatMap((pigeon) =>
    holes.map((hole) =>
      rule(
        `only${pigeon}_${hole}`,
        [lit(at(pigeon, hole))],
        "all",
        pigeons.filter((other) => other > pigeon).map((other) => lit(at(other, hole), true)),
      ),
    ),
  );
  return [...placed, ...alone];
};
const negate = (literal: Literal): Literal => ({ ...literal, negated: !literal.negated });
const padded = (count: number) =>
  Array.from({ length: count }, (__, index) => lit(`Q${String(index).padStart(4, "0")}`));

const everyAssignment = (predicateIds: string[]): Assignment[] =>
  Array.from({ length: 2 ** predicateIds.length }, (__, mask) =>
    Object.fromEntries(predicateIds.map((id, bit) => [id, (mask & (1 << bit)) !== 0])),
  );

const satisfiableByEnumeration = (
  formalization: Formalization,
  rules: Rule[],
  assumption: Assumption,
): boolean =>
  everyAssignment(formalization.predicates.map((predicate) => predicate.id)).some(
    (assignment) =>
      assumption.literals.every((literal) => literalHolds(literal, assignment)) &&
      rules.every((candidate) => ruleHolds(candidate, assignment)),
  );

// The order findWitness promises: used predicates sorted by name, each tried false before true.
const firstByEnumeration = (rules: Rule[], assumption: Assumption): Assignment | null => {
  const literals = [
    ...rules.flatMap((r) => [...r.when, ...r.then.literals]),
    ...assumption.literals,
  ];
  const ids = [...new Set(literals.map((literal) => literal.predicate))].sort();
  const ordered = Array.from({ length: 2 ** ids.length }, (__, rank) =>
    Object.fromEntries(
      ids.map((id, position) => [id, ((rank >> (ids.length - 1 - position)) & 1) === 1]),
    ),
  );
  return (
    ordered.find(
      (assignment) =>
        assumption.literals.every((literal) => literalHolds(literal, assignment)) &&
        rules.every((candidate) => ruleHolds(candidate, assignment)),
    ) ?? null
  );
};

describe("analyze on the examples", () => {
  it("finds the conflict among articles 2, 3, 4 and 5 and leaves article 1 out", () => {
    const analysis = analyze(loadExample("出張規程.tadashi.json"));
    assert.equal(analysis.conflicts.length, 1);
    assert.equal(analysis.conflicts[0].assumption.id, "someDayTrip");
    assert.deepEqual(analysis.conflicts[0].ruleIds, ["rule2", "rule3", "rule4", "rule5"]);
    assert.equal(analysis.model, null);
  });

  it("finds a model for the fixed rules, with one entity per assumption", () => {
    const formalization = loadExample("出張規程-修正版.tadashi.json");
    const analysis = analyze(formalization);
    assert.deepEqual(analysis.conflicts, []);
    assert.equal(analysis.model?.length, 2);
    analysis.model?.forEach((assignment, index) => {
      assert.ok(formalization.rules.every((candidate) => ruleHolds(candidate, assignment)));
      assert.ok(
        formalization.assumptions[index].literals.every((literal) =>
          literalHolds(literal, assignment),
        ),
      );
    });
  });
});

describe("rule semantics", () => {
  it("treats an empty `when` as always applying and an empty `any` as forbidding", () => {
    assert.equal(ruleHolds(rule("r", [], "any", []), {}), false);
    assert.equal(ruleHolds(rule("r", [], "all", []), {}), true);
    assert.equal(ruleHolds(rule("r", [lit("A")], "any", []), { A: false }), true);
  });

  it("reads `any` as a disjunction and `all` as a conjunction", () => {
    const either = rule("r", [], "any", [lit("A"), lit("B")]);
    const both = rule("r", [], "all", [lit("A"), lit("B")]);
    assert.equal(ruleHolds(either, { A: false, B: true }), true);
    assert.equal(ruleHolds(both, { A: false, B: true }), false);
  });
});

describe("edge cases", () => {
  it("uses the default assumption when none is given", () => {
    const analysis = analyze(
      formalizationOf(
        ["A"],
        [rule("r1", [], "all", [lit("A")]), rule("r2", [], "all", [lit("A", true)])],
      ),
    );
    assert.equal(analysis.assumptions[0].id, "someEntity");
    assert.deepEqual(analysis.conflicts[0].ruleIds, ["r1", "r2"]);
  });

  it("reports a model when there are no rules at all", () => {
    const analysis = analyze(formalizationOf(["A"], []));
    assert.deepEqual(analysis.conflicts, []);
    assert.deepEqual(analysis.model, [{ A: false }]);
  });

  it("handles far more predicates than plain enumeration could", () => {
    const ids = Array.from(
      { length: WIDE_PREDICATES },
      (__, index) => `P${String(index).padStart(4, "0")}`,
    );
    const chain = ids
      .slice(1)
      .map((id, index) => rule(`r${index}`, [lit(ids[index])], "all", [lit(id)]));
    const start = { id: "a", description: "", literals: [lit(ids[0])] };
    const witness = findWitness(chain, start);
    assert.ok(witness !== null);
    assert.ok(ids.every((id) => witness[id]));
    const closing = rule("close", [lit(ids[ids.length - 1])], "all", [lit(ids[0], true)]);
    assert.equal(findWitness([...chain, closing], start), null);
  });

  it("answers inputs plain enumeration answered, even ones the search finds hard", () => {
    const free = Array.from({ length: ENUMERABLE - 2 }, (__, index) => lit(`A${index + 10}`));
    const freeRule = rule("free", free, "all", []);
    const none = { id: "a", description: "", literals: [] };
    const repeated = [
      rule("x", [], "any", [lit("A00"), lit("Z"), lit("Z")]),
      rule("y", [], "any", [lit("A00"), lit("Z", true), lit("Z", true)]),
    ];
    const witness = findWitness([freeRule, ...repeated], none);
    assert.ok(witness !== null);
    assert.deepEqual(
      Object.keys(witness).filter((id) => witness[id]),
      ["A00"],
    );
    const signs = [false, true].flatMap((y) => [false, true].map((z) => [y, z]));
    const allSigns = signs.map(([y, z], index) =>
      rule(`c${index}`, [], "any", [lit("Y", y), lit("Z", z)]),
    );
    assert.equal(findWitness([freeRule, ...allSigns], none), null);
  });

  it("collapses repeated literals instead of multiplying them out", () => {
    const wide = rule("r", Array(REPEATS).fill(lit("A")), "all", Array(REPEATS).fill(lit("B")));
    const witness = findWitness([wide, pastEnumeration], NONE);
    assert.deepEqual([witness?.A, witness?.B, witness?.F20], [false, false, true]);
    const repeated = { ...NONE, literals: Array(REPEATS).fill(lit("A")) };
    assert.equal(findWitness([pastEnumeration], repeated)?.A, true);
  });

  it("measures the clause form exactly, conclusions already among the conditions included", () => {
    const fits = rule("r", padded(SQUARE_SIDE), "all", padded(SQUARE_SIDE).map(negate));
    assert.equal(Object.keys(findWitness([fits], NONE) ?? {}).length, SQUARE_SIDE);
    const oneMore = rule("x", [], "all", [lit("Q0000")]);
    assert.throws(
      () => findWitness([fits, oneMore], NONE),
      /検査できる大きさを超えています。条文を減らした文章か、いくつかに分けた文章を、それぞれ別の名前（.txt などの前の部分を変えた名前）のファイルに保存して、check で調べてください（分けて調べると、分けた部分どうしにまたがる矛盾は見つけられません）$/,
    );
    const neverApplies = [lit("Q0000", true), ...padded(SQUARE_SIDE - 1)];
    const idle = rule("r", neverApplies, "all", padded(SQUARE_SIDE - 1).map(negate));
    assert.ok(findWitness([idle, idle], NONE) !== null);
  });

  it("answers by plain enumeration what is too large to write out but small enough to enumerate", () => {
    const half = ENUMERABLE / 2;
    const xs = Array.from({ length: ENUMERABLE }, (__, index) => lit(`P${index}`));
    const [when, then] = [xs.slice(0, half), xs.slice(half)];
    const copies = Math.ceil(MAX_CLAUSE_LITERALS / (half * (half + 1))) + 1;
    const rules = Array.from({ length: copies }, (__, index) =>
      rule(`r${index}`, when, "all", then),
    );
    const witness = findWitness(rules, NONE);
    assert.ok(witness !== null);
    assert.ok(Object.values(witness).every((value) => value === false));
  });

  it("reads a literal by its predicate and sign alone", () => {
    class Getter {
      constructor(private readonly id: string) {}
      get predicate(): string {
        return this.id;
      }
      get negated(): boolean {
        return false;
      }
    }
    const implies = rule("r", [new Getter("A")], "all", [new Getter("B")]);
    const assumeA = { ...NONE, literals: [lit("A")] };
    assert.deepEqual(findWitness([implies], assumeA), { A: true, B: true });
    const serialisesAlike = ["A", "B"].map((id) => ({ ...lit(id), toJSON: () => true }));
    assert.deepEqual(findWitness([rule("r", [], "all", serialisesAlike)], NONE), {
      A: true,
      B: true,
    });
  });

  it("ignores conditions that can never fail instead of searching through them", () => {
    const always = Array.from({ length: ENUMERABLE - 1 }, (__, index) =>
      rule(`t${index}`, [], "any", [lit(`P${index}`), lit(`P${index}`, true)]),
    );
    const signs = [false, true].flatMap((y) => [false, true].map((z) => [y, z]));
    const allSigns = signs.map(([y, z], index) =>
      rule(`c${index}`, [], "any", [lit("Y", y), lit("Z", z)]),
    );
    const fewSteps = () => TAUTOLOGY_STEPS;
    assert.equal(findWitnessWithin([...always, ...allSigns], NONE, fewSteps), null);
    assert.equal(findWitnessWithin([...allSigns, ...always], NONE, fewSteps), null);
  });

  it("does not search again for values the solution already found leaves false", () => {
    const ids = Array.from(
      { length: FAMILY_SIZE },
      (__, index) => `P${String(index).padStart(4, "0")}`,
    );
    const eitherOff = ids.map((id, index) =>
      rule(`r${index}`, [], "any", [lit(id, true), lit("Z")]),
    );
    const limit = () => FAMILY_SIZE * STEPS_PER_PREDICATE;
    const witness = findWitnessWithin(eitherOff, NONE, limit);
    assert.ok(witness !== null);
    assert.ok(Object.values(witness).every((value) => value === false));
  });

  it("solves rule groups that share no predicate apart from each other", () => {
    const pairs = Array.from({ length: ENUMERABLE - 1 }, (__, index) =>
      rule(`p${index}`, [], "any", [lit(`A${index}`), lit(`B${index}`)]),
    );
    const signs = [false, true].flatMap((y) => [false, true].map((z) => [y, z]));
    const allSigns = signs.map(([y, z], index) =>
      rule(`c${index}`, [], "any", [lit("Y", y), lit("Z", z)]),
    );
    const limit = () => pairs.length * STEPS_PER_PREDICATE;
    assert.equal(findWitnessWithin([...pairs, ...allSigns], NONE, limit), null);
    assert.equal(findWitnessWithin([...allSigns, ...pairs], NONE, limit), null);
  });

  it("builds no clause for a rule that can only produce always-true ones", () => {
    const same = padded(SQUARE_SIDE);
    assert.deepEqual(toClauses([rule("r", same, "all", same)], NONE), []);
    const contradictory = [lit("A"), lit("A", true), ...same];
    assert.deepEqual(toClauses([rule("r", contradictory, "all", same.map(negate))], NONE), []);
  });

  it("splits groups after the conditions every solution shares are set", () => {
    const eligible = [lit("Eligible")];
    const pairs = Array.from({ length: ENUMERABLE }, (__, index) =>
      rule(`p${index}`, eligible, "any", [lit(`A${index}`), lit(`B${index}`)]),
    );
    const trapped = [
      rule("one", eligible, "any", [lit("Y"), lit("Z")]),
      rule("y", [lit("Y")], "all", [lit("W")]),
      rule("z", [lit("Z")], "all", [lit("W")]),
      rule("ban", [lit("W")], "all", [lit("Y", true), lit("Z", true)]),
    ];
    const limit = () => pairs.length * STEPS_PER_PREDICATE;
    const assumed = { ...NONE, literals: eligible };
    assert.equal(findWitnessWithin([...pairs, ...trapped], assumed, limit), null);
    assert.equal(findWitnessWithin([...trapped, ...pairs], assumed, limit), null);
    const byRule = [rule("e", [], "all", eligible), ...pairs, ...trapped];
    assert.equal(findWitnessWithin(byRule, NONE, limit), null);
  });

  it("stops a hard input at the default step limit with a plain message", () => {
    assert.throws(
      () => findWitness(pigeonholes(), NONE),
      new RegExp(`上限 ${MAX_SEARCH_STEPS} 手`),
    );
  });

  it("finds a contradiction in a small group before a hard group uses up the limit", () => {
    const trapped = [0, 1, 2, 3].map((signs) =>
      rule(`t${signs}`, [], "any", [lit("X", (signs & 1) === 1), lit("Y", (signs & 2) === 2)]),
    );
    assert.equal(findWitness([...trapped, ...pigeonholes()], NONE), null);
    assert.equal(findWitness([...pigeonholes(), ...trapped], NONE), null);
  });

  it("counts every literal it looks at, however wide the clause", () => {
    const ids = padded(SQUARE_SIDE);
    const wideRules = Array.from({ length: WIDE_CLAUSES }, (__, flipped) =>
      rule(
        `w${flipped}`,
        [],
        "any",
        ids.map((id, index) => (index === flipped ? negate(id) : id)),
      ),
    );
    const literals = WIDE_CLAUSES * SQUARE_SIDE;
    assert.throws(
      () => findWitnessWithin(wideRules, NONE, () => literals * STEPS_PER_PREDICATE),
      /上限/,
    );
    const wide = rule("wide", [], "any", ids);
    assert.ok(findWitness([wide], NONE));
  });

  it("handles a long shared condition with many different conclusions", () => {
    const condition = lit("A".repeat(LONG_NAME));
    const conclusions = padded(SQUARE_SIDE - 1);
    const witness = findWitness([rule("long", [condition], "all", conclusions)], NONE);
    assert.equal(witness?.[condition.predicate], false);
  });

  it("looks at a repeated clause only once", () => {
    const ids = padded(SQUARE_SIDE);
    const selfFilling = rule("fill", ids.map(negate), "all", ids);
    assert.equal(toClauses([selfFilling], NONE).length, 1);
    const reordered = [
      rule("ab", [], "any", [lit("A"), lit("B")]),
      rule("ba", [], "any", [lit("B"), lit("A")]),
    ];
    assert.equal(toClauses(reordered, NONE).length, 1);
    const witness = findWitness([selfFilling], NONE);
    assert.equal(witness?.[ids[SQUARE_SIDE - 1].predicate], true);
  });

  it("stops with a plain message when the stack runs out", () => {
    const solve = new URL("../src/core/solve.ts", import.meta.url).href;
    const helpers = new URL("./helpers.ts", import.meta.url).href;
    const script = [
      `import { findWitness } from ${JSON.stringify(solve)};`,
      `import { lit, rule } from ${JSON.stringify(helpers)};`,
      `const rules = Array.from({ length: ${SQUARE_SIDE - 1} }, (_, i) => rule("r" + i, [], "any", [lit("P" + i, true), lit("Z")]));`,
      "try { findWitness(rules, { id: 'a', description: '', literals: [] }); console.log('answered'); }",
      "catch (error) { console.log(error.message); }",
    ].join("\n");
    const run = spawnSync(
      process.execPath,
      [`--stack-size=${SMALL_STACK}`, "--import", "tsx", "--input-type=module", "-e", script],
      { encoding: "utf8" },
    );
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /^(answered|検査を終えられませんでした)/);
  });

  it("passes the step limit for the predicate count through to the search", () => {
    const signs = [false, true].flatMap((y) => [false, true].map((z) => [y, z]));
    const allSigns = signs.map(([y, z], index) =>
      rule(`c${index}`, [], "any", [lit("Y", y), lit("Z", z)]),
    );
    const seen: string[][] = [];
    const oneStep = (ids: string[]) => {
      seen.push(ids);
      return 1;
    };
    assert.throws(() => findWitnessWithin(allSigns, NONE, oneStep), /上限 1 手/);
    assert.deepEqual(seen, [["Y", "Z"]]);
  });

  it("reads only predicates a rule set names, never inherited object properties", () => {
    const opposite = [rule("r", [], "all", [lit("constructor")])];
    const denied = { id: "a", description: "", literals: [lit("constructor", true)] };
    assert.equal(findWitness(opposite, denied), null);
    const model = analyze(formalizationOf(["constructor", "toString"], [], [])).model;
    assert.deepEqual(model, [{ constructor: false, toString: false }]);
    const inherited: Assignment = Object.create({ X: true, Y: false });
    assert.equal(literalHolds(lit("X"), inherited), false);
    assert.equal(literalHolds(lit("Y", true), inherited), false);
  });

  it("never limits the steps for as many predicates as plain enumeration handled", () => {
    const ids = (count: number) => Array.from({ length: count }, (__, index) => `P${index}`);
    assert.equal(stepLimit(ids(ENUMERABLE)), Infinity);
    assert.equal(stepLimit(ids(ENUMERABLE + 1)), MAX_SEARCH_STEPS);
  });

  it("stops with a plain message past the predicates it can search", () => {
    const ids = Array.from({ length: WIDE_PREDICATES + 1 }, (__, index) => lit(`P${index}`));
    assert.throws(
      () => findWitness([rule("r", ids, "all", [])], { id: "a", description: "", literals: [] }),
      /扱える上限 \d+ 個を超えています。条文を減らした文章か、いくつかに分けた文章を、それぞれ別の名前（.txt などの前の部分を変えた名前）のファイルに保存して、check で調べてください（分けて調べると、分けた部分どうしにまたがる矛盾は見つけられません）$/,
    );
  });
});

describe("generated rule sets", () => {
  const seed = seedFromEnv();
  it(`agree with plain enumeration and return minimal conflicts (seed ${seed})`, () => {
    const random = createRandom(seed);
    Array.from({ length: RANDOM_CASES }, () => randomFormalization(random)).forEach(
      (formalization, caseIndex) => {
        const analysis = analyze(formalization);
        const context = `seed ${seed}, case ${caseIndex}: ${JSON.stringify(formalization)}`;
        analysis.assumptions.forEach((assumption) => {
          const expected = satisfiableByEnumeration(formalization, formalization.rules, assumption);
          const conflict = analysis.conflicts.find(
            (candidate) => candidate.assumption.id === assumption.id,
          );
          assert.equal(conflict === undefined, expected, context);
          if (conflict === undefined) return;
          const core = formalization.rules.filter((candidate) =>
            conflict.ruleIds.includes(candidate.id),
          );
          assert.equal(satisfiableByEnumeration(formalization, core, assumption), false, context);
          core.forEach((dropped) => {
            const smaller = core.filter((candidate) => candidate !== dropped);
            assert.equal(
              satisfiableByEnumeration(formalization, smaller, assumption),
              true,
              `${context} (without ${dropped.id})`,
            );
          });
        });
      },
    );
  });

  it(`return the first satisfying assignment in enumeration order (seed ${seed})`, () => {
    const random = createRandom(seed);
    Array.from({ length: RANDOM_CASES }, () => randomFormalization(random)).forEach(
      (formalization, caseIndex) => {
        analyze(formalization).assumptions.forEach((assumption) => {
          const context = `seed ${seed}, case ${caseIndex}: ${JSON.stringify(formalization)}`;
          assert.deepEqual(
            findWitness(formalization.rules, assumption),
            firstByEnumeration(formalization.rules, assumption),
            context,
          );
        });
      },
    );
  });

  it("drops a rule the conflict does not need", () => {
    const rules = [
      rule("r0", [], "all", [lit("C")]),
      rule("r1", [], "all", [lit("A")]),
      rule("r2", [], "all", [lit("B")]),
      rule("r3", [lit("A")], "all", [lit("B", true)]),
    ];
    const kept = minimizeConflict(rules, { id: "a", description: "", literals: [] });
    assert.deepEqual(
      kept.map((candidate) => candidate.id),
      ["r1", "r2", "r3"],
    );
  });
});
