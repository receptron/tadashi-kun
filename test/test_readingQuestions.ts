import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  chosenReading,
  choseFirst,
  readingsConsentLines,
  splitAnswer,
  splitQuestion,
  splitWarningLines,
  SPLITS_WARNING_HEADING,
  NO_RULE_READING,
  withoutReplaced,
} from "../src/core/readingQuestions.js";
import type { ArticleSplit } from "../src/core/readingSplits.js";
import type { Formalization } from "../src/core/schema.js";
import { readingsCount, readingsOptionProblem } from "../src/node/readingsWiring.js";
import { lit } from "./helpers.js";

const reading: Formalization = {
  entity: "出張",
  predicates: [
    { id: "DayTrip", label: "日帰りである" },
    { id: "Apply", label: "申請する" },
  ],
  rules: [],
  assumptions: [],
  limitations: [],
};

const split: ArticleSplit = {
  article: "第3条",
  place: { kind: "line", index: 0 },
  groups: [
    {
      members: [0, 2],
      rules: [
        {
          id: "r",
          article: "第3条",
          source: "s",
          when: [lit("DayTrip")],
          then: { kind: "all", literals: [lit("Apply", true)] },
        },
      ],
    },
    { members: [1], rules: [] },
  ],
};

const where = { note: "", quoted: "日帰りの出張は、申請を要しない。", grouped: false };
const question = splitQuestion(split, [reading, reading, reading], where);

describe("splitQuestion", () => {
  it("offers the first reading first, each with how often it was read", () => {
    assert.deepEqual(question.options, [
      "出張について「日帰りである」が成り立つならば、「申請する」が成り立たない。（3 回のうち 2 回）",
      `${NO_RULE_READING}（3 回のうち 1 回）`,
    ]);
    assert.equal(question.quoted, "日帰りの出張は、申請を要しない。");
    assert.match(question.question, /^第3条は、/);
  });

  it("saves the reading without the count, or what the reader wrote", () => {
    const [firstOption = "", secondOption = ""] = question.options;
    assert.equal(chosenReading(question, secondOption), NO_RULE_READING);
    assert.equal(chosenReading(question, "  自分の読み "), "自分の読み");
    assert.equal(choseFirst(question, firstOption), true);
    assert.equal(choseFirst(question, secondOption), false);
    assert.equal(choseFirst(question, "自分の読み"), false);
  });
});

describe("splitQuestion: options that read alike", () => {
  it("keeps two groups that read the same apart, and the second is not the first", () => {
    const anyRule = split.groups[0]?.rules[0];
    assert.ok(anyRule !== undefined);
    const alike: ArticleSplit = {
      ...split,
      groups: [
        { members: [0], rules: [anyRule] },
        { members: [1], rules: [anyRule] },
      ],
    };
    const asked = splitQuestion(alike, [reading, reading], where);
    const [first = "", second = ""] = asked.options;
    assert.notEqual(first, second);
    assert.equal(choseFirst(asked, second), false);
    assert.equal(chosenReading(asked, second), asked.readings[1]);
    assert.doesNotMatch(chosenReading(asked, second), /つ目の読み方/);
  });
});

describe("splitQuestion: where the split is", () => {
  it("names one of several same-numbered lines and quotes it", () => {
    const asked = splitQuestion(split, [reading, reading, reading], {
      note: "（2つ目の第3条）",
      quoted: "乙",
      grouped: false,
    });
    assert.equal(asked.named, "第3条（2つ目の第3条）");
    assert.match(asked.question, /^第3条（2つ目の第3条）は、式に直すたびに/);
  });

  it("names grouped lines together and quotes none", () => {
    const asked = splitQuestion(split, [reading, reading, reading], {
      note: "（1つ目の第3条）（2つ目の第3条）",
      quoted: null,
      grouped: true,
    });
    assert.equal(asked.quoted, null);
    assert.match(asked.question, /どの行の式か決められないので、まとめて比べました/);
    const lines = splitWarningLines([asked]);
    assert.equal(lines[2], "  第3条（1つ目の第3条）（2つ目の第3条）（まとめて）");
  });
});

describe("withoutReplaced", () => {
  it("drops only an earlier answer to the same question about the same article", () => {
    const fresh = { ...splitAnswer(question, "新しい読み"), questionId: "q9" };
    const earlier = { ...splitAnswer(question, "古い読み"), questionId: "q2" };
    const other = { questionId: "q1", articles: ["第3条"], question: "ほかの問い", answer: "a" };
    const elsewhere = { ...earlier, articles: ["第4条"] };
    assert.deepEqual(withoutReplaced([other, earlier, elsewhere], [fresh]), [other, elsewhere]);
    assert.deepEqual(withoutReplaced([], [fresh]), []);
  });
});

describe("splitWarningLines", () => {
  it("says nothing without splits, and names the used and other readings", () => {
    assert.deepEqual(splitWarningLines([]), []);
    const lines = splitWarningLines([question]);
    assert.deepEqual(lines.slice(0, 3), [
      "",
      SPLITS_WARNING_HEADING,
      "  第3条 日帰りの出張は、申請を要しない。",
    ]);
    assert.match(lines[3] ?? "", /^ {4}使った読み: 出張について/);
    assert.match(lines[4] ?? "", /^ {4}ほかの読み: この条文に対応する規則の式はありません/);
  });
});

describe("readingsConsentLines", () => {
  it("counts the extra requests and characters for every remaining section", () => {
    const lines = readingsConsentLines({ count: 3, sections: 2, chars: 100, yes: false }).join(
      "\n",
    );
    assert.match(lines, /あと 2 回/);
    assert.match(lines, /増える問い合わせは 4 回の予定/);
    assert.match(lines, /合計約 200 文字/);
    assert.match(lines, /読み方が分かれた条文は質問にします/);
  });

  it("says a split becomes a warning, not a question, under --yes", () => {
    const lines = readingsConsentLines({ count: 2, sections: 1, chars: 10, yes: true }).join("\n");
    assert.doesNotMatch(lines, /質問にします/);
    assert.match(lines, /警告として出します/);
  });
});

describe("--readings value", () => {
  it("takes a whole number in range", () => {
    assert.equal(readingsCount("3"), 3);
    assert.equal(readingsCount(" 2 "), 2);
    ["1", "5", "0", "-3", "3.5", "abc", "", "１"].forEach((value) =>
      assert.equal(readingsCount(value), null, value),
    );
  });

  it("is refused outside check and formalize, and for a bad count", () => {
    assert.equal(readingsOptionProblem("check", undefined), null);
    assert.equal(readingsOptionProblem("formalize", "4"), null);
    assert.match(readingsOptionProblem("ask", "3") ?? "", /check と formalize でだけ/);
    assert.match(readingsOptionProblem("verify", "3") ?? "", /check と formalize でだけ/);
    assert.match(readingsOptionProblem(undefined, "3") ?? "", /check と formalize でだけ/);
    assert.match(readingsOptionProblem("check", "9") ?? "", /回数を 2 から 4 まで/);
  });
});
