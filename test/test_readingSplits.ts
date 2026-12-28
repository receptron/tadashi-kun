import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Article } from "../src/core/articles.js";
import { MAX_TABLE_VARIABLES, normalizedLabel, readingSplits } from "../src/core/readingSplits.js";
import type { Formalization, Literal, Rule } from "../src/core/schema.js";
import { createRandom, lit, randomFormalization, seedFromEnv } from "./helpers.js";

const ARTICLES: Article[] = [
  { label: "第1条", text: "出張する場合は、事前に申請する。" },
  { label: "第2条", text: "日帰りの出張は、申請を要しない。" },
];

type Labels = Record<string, string>;

const reading = (labels: Labels, rules: Rule[], assumptions: Literal[][] = []): Formalization => ({
  entity: "出張",
  predicates: Object.entries(labels).map(([id, label]) => ({ id, label })),
  rules,
  assumptions: assumptions.map((literals, index) => ({
    id: `assume${index + 1}`,
    description: "前提",
    literals,
  })),
  limitations: [],
});

const ruleOf = (
  id: string,
  article: string,
  when: Literal[],
  then: Literal[],
  kind: "all" | "any" = "all",
): Rule => ({ id, article, source: "s", when, then: { kind, literals: then } });

const LABELS: Labels = { Trip: "出張する", Apply: "事前に申請する", DayTrip: "日帰りである" };
const first = reading(LABELS, [
  ruleOf("rule1", "第1条", [lit("Trip")], [lit("Apply")]),
  ruleOf("rule2", "第2条", [lit("DayTrip")], [lit("Apply", true)]),
]);

const members = (formalizations: Formalization[]) =>
  readingSplits(formalizations, ARTICLES).map((split) => ({
    article: split.article,
    groups: split.groups.map((group) => group.members),
  }));

describe("readingSplits: nothing to compare", () => {
  it("finds no split without readings or with one reading", () => {
    assert.deepEqual(readingSplits([], ARTICLES), []);
    assert.deepEqual(readingSplits([first], ARTICLES), []);
  });

  it("finds no split when every reading is the same", () => {
    assert.deepEqual(members([first, first, first]), []);
  });
});

describe("readingSplits: the same meaning written another way", () => {
  it("matches predicates by their description, not their name", () => {
    const renamed = reading(
      { Go: "出張する。", Ask: "事前に 申請する", Short: "「日帰りである」" },
      [
        ruleOf("a", "第1条", [lit("Go")], [lit("Ask")]),
        ruleOf("b", "第2条", [lit("Short")], [lit("Ask", true)]),
      ],
    );
    assert.deepEqual(members([first, renamed]), []);
  });

  it("does not mind how the rules are split, ordered or named", () => {
    const joined = reading({ ...LABELS, Pay: "旅費を支給する" }, [
      ruleOf("x", "第1条", [lit("Trip")], [lit("Apply"), lit("Pay")]),
    ]);
    const split = reading({ ...LABELS, Pay: "旅費を支給する" }, [
      ruleOf("y2", "第1条", [lit("Trip")], [lit("Pay")]),
      ruleOf("y1", "第1条", [lit("Trip")], [lit("Apply")]),
    ]);
    assert.deepEqual(members([joined, split]), []);
  });

  it("ignores assumptions and predicates no rule uses", () => {
    const extra = reading({ ...LABELS, Spare: "使わない" }, first.rules, [[lit("DayTrip")]]);
    assert.deepEqual(members([first, extra]), []);
  });
});

describe("readingSplits: readings that differ", () => {
  it("reports a negation that differs, with the first reading first", () => {
    const flipped = reading(LABELS, [
      first.rules[0],
      ruleOf("rule2", "第2条", [lit("DayTrip")], [lit("Apply")]),
    ]);
    assert.deepEqual(members([first, flipped, first]), [
      { article: "第2条", groups: [[0, 2], [1]] },
    ]);
  });

  it("tells all from any", () => {
    const labels = { ...LABELS, Pay: "旅費を支給する" };
    const all = reading(labels, [ruleOf("r", "第1条", [lit("Trip")], [lit("Apply"), lit("Pay")])]);
    const any = reading(labels, [
      ruleOf("r", "第1条", [lit("Trip")], [lit("Apply"), lit("Pay")], "any"),
    ]);
    assert.deepEqual(members([all, any]), [{ article: "第1条", groups: [[0], [1]] }]);
  });

  it("reports an article one reading did not make a formula of", () => {
    const without = reading(LABELS, [first.rules[0]]);
    const splits = readingSplits([first, without], ARTICLES);
    assert.deepEqual(
      splits.map((split) => [split.article, split.groups.map((group) => group.rules.length)]),
      [["第2条", [1, 0]]],
    );
  });
});

describe("readingSplits: groups of readings", () => {
  it("puts every reading in its own group when all differ", () => {
    const labels = { ...LABELS, Pay: "旅費を支給する" };
    const a = reading(labels, [ruleOf("r", "第1条", [lit("Trip")], [lit("Apply")])]);
    const b = reading(labels, [ruleOf("r", "第1条", [lit("Trip")], [lit("Pay")])]);
    const c = reading(labels, [ruleOf("r", "第1条", [], [lit("Apply")])]);
    assert.deepEqual(members([a, b, c]), [{ article: "第1条", groups: [[0], [1], [2]] }]);
  });

  it("keeps a reworded property apart rather than guessing it is the same", () => {
    const reworded = reading({ ...LABELS, Apply2: "あらかじめ申請する" }, [
      ruleOf("rule1", "第1条", [lit("Trip")], [lit("Apply2")]),
      first.rules[1],
    ]);
    assert.deepEqual(members([first, reworded]), [{ article: "第1条", groups: [[0], [1]] }]);
  });

  it("groups two later readings that add the same new property", () => {
    const later = (id: string) =>
      reading({ ...LABELS, [id]: "承認を受ける" }, [
        ruleOf("rule1", "第1条", [lit("Trip")], [lit(id)]),
        first.rules[1],
      ]);
    assert.deepEqual(members([first, later("Approve"), later("Approved")]), [
      { article: "第1条", groups: [[0], [1, 2]] },
    ]);
  });

  it("compares readings with different numbers of predicates", () => {
    const more = reading({ ...LABELS, Pay: "旅費を支給する" }, [
      ruleOf("rule1", "第1条", [lit("Trip")], [lit("Apply"), lit("Pay")]),
      first.rules[1],
    ]);
    assert.deepEqual(members([first, more]), [{ article: "第1条", groups: [[0], [1]] }]);
  });

  it("lists an article no line of the section has", () => {
    const outside = reading(LABELS, [...first.rules, ruleOf("r9", "第9条", [], [lit("Trip")])]);
    assert.deepEqual(members([first, outside]), [{ article: "第9条", groups: [[0], [1]] }]);
  });
});

describe("readingSplits: many properties in one article", () => {
  const many = Array.from({ length: MAX_TABLE_VARIABLES }, (__unused, index) => `P${index}`);
  const labels = Object.fromEntries([...many, "Q"].map((id) => [id, `性質${id}`]));
  const joined = reading(labels, [
    ruleOf(
      "r",
      "第1条",
      many.map((id) => lit(id)),
      [lit("Q")],
    ),
  ]);

  it("still finds two identical readings the same", () => {
    assert.deepEqual(members([joined, joined]), []);
  });

  it("finds a rule repeated with a literal written twice the same", () => {
    const doubled = reading(labels, [
      ...joined.rules,
      ruleOf(
        "r2",
        "第1条",
        many.map((id) => lit(id)),
        [lit("Q"), lit("Q")],
      ),
    ]);
    assert.deepEqual(members([joined, doubled]), []);
  });

  it("reports rules written differently, even ones that mean the same, as split", () => {
    const anyOfOne = reading(labels, [
      ruleOf(
        "r",
        "第1条",
        many.map((id) => lit(id)),
        [lit("Q")],
        "any",
      ),
    ]);
    assert.deepEqual(members([joined, anyOfOne]), [{ article: "第1条", groups: [[0], [1]] }]);
  });
});

describe("readingSplits: two lines with one number", () => {
  const lines: Article[] = [
    { label: "第1条", text: "出張する場合は、事前に申請する。" },
    { label: "第1条", text: "日帰りの出張は、申請を要しない。" },
  ];
  const copying = (source: string, when: Literal[], then: Literal[]): Rule => ({
    ...ruleOf("r", "第1条", when, then),
    source,
  });
  const base = reading(LABELS, [
    copying(lines[0].text, [lit("Trip")], [lit("Apply")]),
    copying(lines[1].text, [lit("DayTrip")], [lit("Apply", true)]),
  ]);

  it("tells the lines apart by the text each rule copied", () => {
    const changed = reading(LABELS, [
      base.rules[0],
      copying(lines[1].text, [lit("DayTrip")], [lit("Apply")]),
    ]);
    const splits = readingSplits([base, changed], lines);
    assert.deepEqual(
      splits.map((split) => [split.article, split.place]),
      [["第1条", { kind: "line", index: 1 }]],
    );
  });

  it("puts rules whose line cannot be told in one group, apart from the lines", () => {
    const unknown = (when: Literal[], then: Literal[]) => copying("?", when, then);
    const left = reading(LABELS, [unknown([lit("Trip")], [lit("Apply")])]);
    const right = reading(LABELS, [unknown([lit("Trip")], [lit("Apply", true)])]);
    assert.deepEqual(
      readingSplits([left, right], lines).map((split) => split.place),
      [{ kind: "grouped" }],
    );
  });

  it("compares a number as one group in every reading when any reading leaves its line open", () => {
    const sure = reading(LABELS, [copying(lines[0].text, [lit("Trip")], [lit("Apply")])]);
    const unsure = reading(LABELS, [copying("?", [lit("Trip")], [lit("Apply")])]);
    assert.deepEqual(readingSplits([sure, unsure], lines), []);
    const other = reading(LABELS, [copying("?", [lit("Trip")], [lit("Apply", true)])]);
    assert.deepEqual(
      readingSplits([sure, other], lines).map((split) => [split.place, split.groups.length]),
      [[{ kind: "grouped" }, 2]],
    );
  });

  it("marks a number the section does not have as outside", () => {
    const left = reading(LABELS, [ruleOf("r", "第9条", [], [lit("Trip")])]);
    const right = reading(LABELS, [ruleOf("r", "第9条", [], [lit("Trip", true)])]);
    assert.deepEqual(
      readingSplits([left, right], lines).map((split) => split.place),
      [{ kind: "outside" }],
    );
  });
});

describe("readingSplits: the subject", () => {
  it("splits when the same rule is about someone else", () => {
    const rule = ruleOf("r", "第1条", [], [lit("Apply")]);
    const employee = { ...reading(LABELS, [rule]), entity: "従業員" };
    const employer = { ...reading(LABELS, [rule]), entity: "雇用主" };
    assert.deepEqual(members([employee, employer]), [{ article: "第1条", groups: [[0], [1]] }]);
    assert.deepEqual(members([employee, { ...employee, entity: "従業員。" }]), []);
  });

  it("splits on the subject also when the rules are compared as written", () => {
    const many = Array.from({ length: MAX_TABLE_VARIABLES + 1 }, (__unused, index) => `P${index}`);
    const labels = Object.fromEntries(many.map((id) => [id, `性質${id}`]));
    const big = reading(labels, [
      ruleOf(
        "r",
        "第1条",
        many.map((id) => lit(id)),
        [],
      ),
    ]);
    assert.deepEqual(members([big, { ...big, entity: "雇用主" }]), [
      { article: "第1条", groups: [[0], [1]] },
    ]);
  });

  it("does not compare the subject of a reading with no rule for the article", () => {
    const none = { ...reading(LABELS, []), entity: "雇用主" };
    const tautology = reading(LABELS, [ruleOf("r", "第1条", [lit("Trip")], [lit("Trip")])]);
    assert.deepEqual(members([tautology, none]), []);
  });
});

describe("readingSplits: at the size where the table is still built", () => {
  it("finds no split for the same meaning written another way", () => {
    const many = Array.from({ length: MAX_TABLE_VARIABLES - 1 }, (__unused, index) => `P${index}`);
    const labels = { ...Object.fromEntries(many.map((id) => [id, `性質${id}`])), Trip: "出張する" };
    const joined = reading(labels, [
      ruleOf(
        "r",
        "第1条",
        [lit("Trip")],
        many.map((id) => lit(id)),
      ),
    ]);
    const apart = reading(
      labels,
      many.map((id) => ruleOf(id, "第1条", [lit("Trip")], [lit(id)])),
    );
    assert.deepEqual(members([joined, apart]), []);
  });
});

describe("readingSplits: descriptions that read alike in one reading", () => {
  const labels = { A: "申請する", B: "申請する。", C: "出張する" };
  const needing = (id: string) => reading(labels, [ruleOf("r", "第1条", [lit("C")], [lit(id)])]);

  it("finds a reading the same as itself", () => {
    const same = needing("A");
    assert.deepEqual(members([same, same]), []);
    assert.deepEqual(members([same, needing("B")]), [{ article: "第1条", groups: [[0], [1]] }]);
  });

  it("matches by the exact description when it is the only one written that way", () => {
    const alone = reading({ X: "申請する", C: "出張する" }, [
      ruleOf("r", "第1条", [lit("C")], [lit("X")]),
    ]);
    assert.deepEqual(members([alone, needing("A")]), []);
    assert.deepEqual(members([needing("A"), alone]), []);
    assert.deepEqual(members([alone, needing("B")]), [{ article: "第1条", groups: [[0], [1]] }]);
  });

  it("keeps apart two properties written exactly alike", () => {
    const twins = { A: "申請する", B: "申請する", C: "出張する" };
    const one = reading(twins, [ruleOf("r", "第1条", [lit("C")], [lit("A")])]);
    assert.deepEqual(members([one, one]), [{ article: "第1条", groups: [[0], [1]] }]);
  });
});

describe("readingSplits: descriptions that only look alike", () => {
  it("keeps a point between digits, so 1.5 days is not 15 days", () => {
    const left = reading({ Long: "1.5日以上である", Pay: "支給する" }, [
      ruleOf("r", "第1条", [lit("Long")], [lit("Pay")]),
    ]);
    const right = reading({ Long: "15日以上である", Pay: "支給する" }, [
      ruleOf("r", "第1条", [lit("Long")], [lit("Pay")]),
    ]);
    assert.deepEqual(members([left, right]), [{ article: "第1条", groups: [[0], [1]] }]);
  });

  it("keeps two names in one reading apart when their descriptions read alike", () => {
    const labels = { A: "申請する", B: "申請する。", C: "出張する" };
    const left = reading(labels, [ruleOf("r", "第1条", [lit("A")], [lit("C")])]);
    const right = reading(labels, [ruleOf("r", "第1条", [lit("A")], [lit("B")])]);
    assert.deepEqual(members([left, right]), [{ article: "第1条", groups: [[0], [1]] }]);
  });

  it("does not let a description written like the key join two separate rules", () => {
    const many = Array.from({ length: MAX_TABLE_VARIABLES + 1 }, (__unused, index) => `P${index}`);
    const base = Object.fromEntries(many.map((id) => [id, `性質${id}`]));
    const big = reading(base, [
      ruleOf(
        "r",
        "第1条",
        many.map((id) => lit(id)),
        [],
      ),
    ]);
    const tricky = reading({ ...base, Odd: "x);=>all(?y" }, [
      ...big.rules,
      ruleOf("s", "第1条", [], [lit("Odd")]),
    ]);
    const plain = reading({ ...base, X: "x", Y: "y" }, [
      ...big.rules,
      ruleOf("s", "第1条", [], [lit("X")]),
      ruleOf("t", "第1条", [], [lit("Y")]),
    ]);
    assert.deepEqual(members([big, tricky, plain]), [
      { article: "第1条", groups: [[0], [1], [2]] },
    ]);
  });
});

describe("normalizedLabel", () => {
  // Only width, spaces, one sentence end and one wrapping 「」 are ignored; anything else, even
  // a difference that means nothing, counts as another property, which over-reports on purpose.
  it("drops width, spaces, a sentence end and wrapping brackets but keeps negation", () => {
    assert.equal(normalizedLabel("\u3000「申請 する」。 "), normalizedLabel("申請する"));
    assert.equal(normalizedLabel("申請する."), normalizedLabel("申請する"));
    assert.equal(normalizedLabel("容量が1　1/2 L以上"), normalizedLabel("容量が1 1/2 L以上"));
    assert.equal(normalizedLabel("ＡＢ"), "AB");
    assert.equal(normalizedLabel("申請する．"), normalizedLabel("申請する"));
    assert.notEqual(normalizedLabel("1.5日"), normalizedLabel("15日"));
    assert.notEqual(normalizedLabel("1,000円"), normalizedLabel("1000円"));
    assert.notEqual(normalizedLabel("申請しない"), normalizedLabel("申請する"));
  });

  it("keeps everything else, so these stay different", () => {
    [
      ["第1、2条に該当する", "第12条に該当する"],
      [".5日以上", "5日以上"],
      ["10²円", "102円"],
      ["1.5日以上", "15日以上"],
      ["「日帰り」である", "日帰りである"],
      ["申請する。。", "申請する"],
      ["容量が1 1/2 L以上", "容量が11/2 L以上"],
      ["入力値が「Ａ」である", "入力値が「A」である"],
      ["登録番号が「AB 12」である", "登録番号が「AB12」である"],
      ["登録番号がAB 12である", "登録番号がAB12である"],
      ["ファイル名がreport.", "ファイル名がreport"],
      ["「申請者」又は「代理人」", "申請者」又は「代理人"],
    ].forEach(([left = "", right = ""]) =>
      assert.notEqual(normalizedLabel(left), normalizedLabel(right), `${left} / ${right}`),
    );
  });

  it("splits readings that differ only in such a description", () => {
    [
      ["第1、2条に該当する", "第12条に該当する"],
      [".5日以上", "5日以上"],
      ["10²円", "102円"],
      ["1.5日以上", "15日以上"],
    ].forEach(([left = "", right = ""]) => {
      const one = (label: string) =>
        reading({ P: label, Pay: "支給する" }, [ruleOf("r", "第1条", [lit("P")], [lit("Pay")])]);
      assert.deepEqual(members([one(left), one(right)]), [
        { article: "第1条", groups: [[0], [1]] },
      ]);
    });
  });
});

const inArticle = (formalization: Formalization): Formalization => ({
  ...formalization,
  rules: formalization.rules.map((rule) => ({ ...rule, article: "第1条" })),
});

const shuffled = <T>(items: readonly T[], random: () => number): T[] =>
  items
    .map((item) => ({ item, key: random() }))
    .sort((left, right) => left.key - right.key)
    .map(({ item }) => item);

// The same rules, renamed, reworded with noise and reordered.
const disguised = (formalization: Formalization, random: () => number): Formalization => {
  const renamed = (id: string) => `X${id}`;
  const renamedLiteral = (literal: Literal) => ({
    ...literal,
    predicate: renamed(literal.predicate),
  });
  return {
    ...formalization,
    predicates: formalization.predicates.map((predicate) => ({
      id: renamed(predicate.id),
      label: ` ${predicate.label}。`,
    })),
    rules: shuffled(formalization.rules, random).map((rule, index) => ({
      ...rule,
      id: `other${index}`,
      when: rule.when.map(renamedLiteral),
      then: { ...rule.then, literals: rule.then.literals.map(renamedLiteral) },
    })),
  };
};

const literalHolds = (row: ReadonlyMap<string, boolean>, literal: Literal): boolean =>
  (row.get(literal.predicate) ?? false) !== literal.negated;

// Written from the schema's meaning, apart from the code under test.
const truthOf = (formalization: Formalization, row: ReadonlyMap<string, boolean>): boolean =>
  formalization.rules.every(
    (rule) =>
      !rule.when.every((literal) => literalHolds(row, literal)) ||
      (rule.then.kind === "all"
        ? rule.then.literals.every((literal) => literalHolds(row, literal))
        : rule.then.literals.some((literal) => literalHolds(row, literal))),
  );

const rowsOf = (ids: readonly string[]): Map<string, boolean>[] =>
  ids.reduce<Map<string, boolean>[]>(
    (rows, id) =>
      rows.flatMap((row) => [new Map([...row, [id, false]]), new Map([...row, [id, true]])]),
    [new Map<string, boolean>()],
  );

describe("readingSplits on generated readings", () => {
  it("never splits a reading from itself renamed, reworded and reordered", () => {
    const seed = seedFromEnv();
    console.log(`TADASHI_TEST_SEED=${seed}`);
    const random = createRandom(seed);
    Array.from({ length: 200 }, () => {
      const formalization = inArticle(randomFormalization(random));
      assert.deepEqual(
        members([formalization, disguised(formalization, random)]),
        [],
        `seed ${seed}`,
      );
    });
  });

  it("splits two readings exactly when some situation tells them apart", () => {
    const seed = seedFromEnv();
    console.log(`TADASHI_TEST_SEED=${seed}`);
    const random = createRandom(seed);
    const outcomes = Array.from({ length: 300 }, () => {
      const left = inArticle(randomFormalization(random));
      const drawn = inArticle(randomFormalization(random));
      const predicates = [...left.predicates, ...drawn.predicates].filter(
        (predicate, index, all) => all.findIndex((other) => other.id === predicate.id) === index,
      );
      const right = { ...drawn, predicates };
      const ids = ["A", "B", "C", "D", "E"];
      const differ = rowsOf(ids).some((row) => truthOf(left, row) !== truthOf(right, row));
      assert.equal(members([left, right]).length === 1, differ, `seed ${seed}`);
      return differ;
    });
    assert.ok(outcomes.includes(true) && outcomes.includes(false), `seed ${seed}`);
  });
});
