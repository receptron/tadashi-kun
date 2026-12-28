import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Article } from "../src/core/articles.js";
import { buildFormalizePrompt } from "../src/core/prompts.js";
import type { SectionPosition } from "../src/core/prompts.js";
import { mergeFormalizations } from "../src/core/mergeFormalization.js";
import type { Formalization } from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import { sectionAttempt } from "../src/node/formalizeRound.js";
import { createRandom, lit, randomFormalization, rule, seedFromEnv } from "./helpers.js";
import { fakeIo } from "./pipelineFakes.js";
import { compared, comparedFormalization } from "./quantityHelpers.js";

const GENERATED = 200;
const HEADING = /比較を条件に持つ決まり/;

const LATER: Article[] = [{ label: "第2条", text: "交通費が3万円以下の出張は、申請しない。" }];

// Two earlier sections with the same names that differ only in the sign of Day.
const earlier = (dayNegated: boolean): Formalization =>
  comparedFormalization(
    ["Apply", "Day"],
    [compared("AtLeast", ">=", 30000)],
    [
      {
        ...rule("rule1", [lit("AtLeast"), lit("Day", dayNegated)], "all", [lit("Apply")]),
        article: "第1条",
      },
    ],
  );

const LATER_RULE = {
  ...rule("rule2", [lit("AtMost")], "all", [lit("Apply", true)]),
  article: "第2条",
};

const userFor = (known: Formalization, position: SectionPosition): string =>
  sectionAttempt(
    { articles: LATER, candidates: [], kind: "regulation", position },
    [],
    known,
    fakeIo(),
  ).request([]).user;

const LATER_SECTION: SectionPosition = { index: 1, total: 2 };
const CHANGED_ONLY: SectionPosition = { index: 0, total: 1, changedOnly: true };

describe("a later section sees the whole condition of an earlier compared rule", () => {
  [LATER_SECTION, CHANGED_ONLY].forEach((position) => {
    it(`tells the two signs of a plain condition apart (${JSON.stringify(position)})`, () => {
      const withDay = userFor(earlier(false), position);
      const withoutDay = userFor(earlier(true), position);
      assert.notEqual(withDay, withoutDay);
      assert.match(withDay, /^- rule1（第1条）: 条件 AtLeast、Day → 結論（全部）Apply$/m);
      assert.match(withoutDay, /^- rule1（第1条）: 条件 AtLeast、Day でない → 結論（全部）Apply$/m);
    });
  });

  it("asks for the earlier conditions when building the joint assumption", () => {
    const { system } = buildFormalizePrompt(LATER, []);
    assert.match(
      system,
      /先の区切りの決まりと重なるときも同じで、「先の区切りで決めたこと」にあるその決まりの条件を全部使います。/,
    );
  });

  it("hands over no rule lines when no earlier rule has a comparison in its condition", () => {
    const seed = seedFromEnv();
    console.log(`TADASHI_TEST_SEED=${seed}`);
    const random = createRandom(seed);
    Array.from({ length: GENERATED }, () => randomFormalization(random)).forEach((known, index) =>
      assert.doesNotMatch(userFor(known, LATER_SECTION), HEADING, `seed ${seed}, case ${index}`),
    );
  });
});

// A compared condition in second place, an `any` of negated literals, and a plain rule to leave out.
const MIXED_EARLIER = comparedFormalization(
  ["Apply", "Day", "Abroad", "Receipt"],
  [compared("AtLeast", ">=", 30000)],
  [
    {
      ...rule("rule1", [lit("Day", true), lit("AtLeast")], "any", [
        lit("Apply", true),
        lit("Receipt", true),
      ]),
      article: "第1条",
    },
    { ...rule("rule2", [lit("Abroad")], "all", [lit("Receipt")]), article: "第2条" },
  ],
);

describe("the handover of a mixed earlier section", () => {
  const user = userFor(MIXED_EARLIER, LATER_SECTION);

  it("lists a rule whose comparison is not its first condition, with its any conclusion", () => {
    assert.match(
      user,
      /^- rule1（第1条）: 条件 Day でない、AtLeast → 結論（一つ以上）Apply でない、Receipt でない$/m,
    );
  });

  it("leaves out a rule without a comparison in its condition", () => {
    assert.doesNotMatch(user, /^- rule2（/m);
  });
});

// Why the whole condition matters: the joint assumption that finds the clash differs by sign.
describe("the joint assumption depends on the earlier plain condition", () => {
  const merged = (dayNegated: boolean, jointDayNegated: boolean): Formalization => {
    const later = comparedFormalization(
      ["Apply"],
      [compared("AtMost", "<=", 30000)],
      [LATER_RULE],
      [[lit("AtLeast"), lit("AtMost"), lit("Day", jointDayNegated)]],
    );
    return mergeFormalizations(earlier(dayNegated), later);
  };

  it("finds the clash only with the earlier rule's own sign of Day", () => {
    assert.equal(analyze(merged(false, false)).conflicts.length, 1);
    assert.equal(analyze(merged(false, true)).conflicts.length, 0);
    assert.equal(analyze(merged(true, true)).conflicts.length, 1);
    assert.equal(analyze(merged(true, false)).conflicts.length, 0);
  });
});
