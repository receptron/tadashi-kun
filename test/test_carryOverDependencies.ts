import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles, type Article } from "../src/core/articles.js";
import { carryOver, type Carried, type SavedWork } from "../src/core/carryOver.js";
import { lineDependencies, lineReferences, type Span } from "../src/core/lineDependencies.js";
import { lineMarks } from "../src/core/lineMarks.js";
import type { Formalization, Rule } from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import type { Answer } from "../src/core/state.js";
import { createRandom, lit, seedFromEnv } from "./helpers.js";

const ruleOf = (article: Article, index: number): Rule => ({
  id: `rule${index + 1}`,
  article: article.label,
  source: article.text,
  when: [],
  then: { kind: "all", literals: [lit(`P${index + 1}`)] },
});

// One rule per line, read straight from the text, and one answer per line unless given.
const savedFor = (text: string, answers?: Answer[]): SavedWork => {
  const articles = splitArticles(text);
  const rules = articles.map(ruleOf);
  return {
    lines: lineMarks(articles),
    answers:
      answers ??
      articles.map((article, index) => ({
        questionId: `q${index + 1}`,
        articles: [article.label],
        question: "？",
        answer: "はい",
      })),
    formalization: {
      entity: "社員",
      predicates: rules.map((rule) => ({
        id: `P${rule.id.slice("rule".length)}`,
        label: rule.source,
      })),
      rules,
      assumptions: [],
      limitations: [],
    },
  };
};

const carriedOrFail = (work: SavedWork, text: string): Carried => {
  const result = carryOver(work, splitArticles(text));
  if (!result.ok) throw new Error(`差分にできませんでした: ${result.reason}`);
  return result.carried;
};

const reasonOf = (work: SavedWork, text: string): string => {
  const result = carryOver(work, splitArticles(text));
  if (result.ok) throw new Error("差分にできてしまいました");
  return result.reason;
};

const redoLabels = (carried: Carried): string[] => carried.redo.map((article) => article.label);

describe("carryOver: lines that lean on other lines", () => {
  it("reads 前条 again when the article it points at changed", () => {
    const before = "第1条 宿泊なら報告する。\n第2条 前条の対象には支給する。\n第3条 精算する。";
    const after = before.replace("宿泊なら", "日帰りなら");
    assert.deepEqual(redoLabels(carriedOrFail(savedFor(before), after)), ["第1条", "第2条"]);
  });

  it("reads the article 前条 points at again when the referring line changed", () => {
    const before = "第1条 宿泊なら報告する。\n第2条 前条の対象には支給する。\n第3条 精算する。";
    const after = before.replace("支給する", "支給しない");
    assert.deepEqual(redoLabels(carriedOrFail(savedFor(before), after)), ["第1条", "第2条"]);
  });

  it("reads a line naming 第N条 again when that article changed", () => {
    const before = "第1条 申請する。\n第2条 報告する。\n第3条 第1条の場合は精算しない。";
    const after = before.replace("申請する", "届け出る");
    assert.deepEqual(redoLabels(carriedOrFail(savedFor(before), after)), ["第1条", "第3条"]);
  });

  it("reads 前項 again when a line was put in before it, and the line it pointed at before", () => {
    const before = "第1条 申請する。\n前項の申請は書面で行う。\n第2条 精算する。";
    const after =
      "第1条 申請する。\n急ぐときは口頭でよい。\n前項の申請は書面で行う。\n第2条 精算する。";
    assert.deepEqual(redoLabels(carriedOrFail(savedFor(before), after)), [
      "第1条",
      "2行目",
      "3行目",
    ]);
  });

  it("reads a ただし line again, with the line before it, when the line it followed was removed", () => {
    const before = "第1条 申請する。\n国内は届け出る。\nただし近場を除く。\n第2条 精算する。";
    const after = "第1条 申請する。\nただし近場を除く。\n第2条 精算する。";
    assert.deepEqual(redoLabels(carriedOrFail(savedFor(before), after)), ["第1条", "2行目"]);
  });

  it("reads a line naming 第N条 again when a line at the end of that article was removed", () => {
    const before = "第1条 第2条の場合は除く。\n第2条 申請する。\n届け出る。\n第3条 精算する。";
    const after = "第1条 第2条の場合は除く。\n第2条 申請する。\n第3条 精算する。";
    assert.deepEqual(redoLabels(carriedOrFail(savedFor(before), after)), ["第1条", "第2条"]);
  });

  it("reads everything again when a new line takes a label already written", () => {
    const before = "第1条 申請する。\n第2条 精算する。\n第3条 報告する。\n附則\n第2条 保存する。";
    const after = before.replace("附則\n", "附則\n第1条 届け出る。\n");
    assert.equal(carryOver(savedFor(before), splitArticles(after)).ok, false);
  });

  it("reads everything again when a number goes back without 附則, as one may be a mention", () => {
    const before = "第1条 申請する。\n第2条 精算する。";
    const after = "第1条 申請する。\n第2条 精算する。\n第1条 届け出る。";
    assert.equal(carryOver(savedFor(before), splitArticles(after)).ok, false);
  });

  it("leaves lines that point nowhere near the change alone", () => {
    const before = "第1条 申請する。\n第2条 前条の申請は書面で行う。\n第3条 精算する。";
    const after = before.replace("精算する", "清算する");
    assert.deepEqual(redoLabels(carriedOrFail(savedFor(before), after)), ["第3条"]);
  });
});

describe("carryOver: rules and answers spanning lines", () => {
  it("drops a rule whose second source line was removed", () => {
    const before = "第1条 申請する。\n国内を除く。\n第2条 精算する。";
    const work = savedFor(before, []);
    const formalization: Formalization = {
      ...(work.formalization ?? assert.fail()),
      rules: [
        { ...ruleOf({ label: "第1条", text: "申請する。\n国内を除く。" }, 0) },
        ruleOf({ label: "第2条", text: "精算する。" }, 1),
      ],
    };
    const carried = carriedOrFail({ ...work, formalization }, "第1条 申請する。\n第2条 精算する。");
    assert.deepEqual(
      carried.formalization.rules.map((rule) => rule.id),
      ["rule2"],
    );
    assert.deepEqual(redoLabels(carried), ["第1条"]);
  });
});

describe("carryOver: rules whose source is unclear", () => {
  it("drops a rule when part of its source cannot be found among the lines", () => {
    const before = "第1条 申請する。\n第2条 精算する。\n第3条 届け出る。";
    const work = savedFor(before, []);
    const formalization: Formalization = {
      ...(work.formalization ?? assert.fail()),
      rules: [
        ruleOf({ label: "第1条", text: "申請する。\n国内は除く。" }, 0),
        ruleOf({ label: "第2条", text: "精算する。" }, 1),
        ruleOf({ label: "第3条", text: "届け出る。" }, 2),
      ],
    };
    const result = carryOver(
      { ...work, formalization },
      splitArticles(before.replace("精算", "清算")),
    );
    assert.deepEqual(result, {
      ok: false,
      reason: "規則 rule1 の原文が、どの行から来たか分からないため",
    });
  });

  it("reads everything again when a one-line source is not among the lines, wherever the edit is", () => {
    const before = "第1条 甲。\n第2条 乙。\n第3条 丙。";
    const work = savedFor(before, []);
    const formalization: Formalization = {
      ...(work.formalization ?? assert.fail()),
      rules: [
        ruleOf({ label: "第1条", text: "甲。 乙。" }, 0),
        ruleOf({ label: "第3条", text: "丙。" }, 2),
      ],
    };
    ["乙", "甲"].forEach((edited) => {
      const result = carryOver(
        { ...work, formalization },
        splitArticles(before.replace(edited, "丁")),
      );
      assert.equal(result.ok, false);
    });
    const blank = {
      ...formalization,
      rules: formalization.rules.map((rule) => ({ ...rule, source: "" })),
    };
    assert.equal(
      carryOver({ ...work, formalization: blank }, splitArticles(before.replace("乙", "丁"))).ok,
      false,
    );
  });
});

describe("carryOver: rules over lines read again", () => {
  it("never keeps a rule for a line that is read again", () => {
    const before = "第1条 申請する。\n第2条 国内 申請する。\n第3条 精算する。";
    const carried = carriedOrFail(savedFor(before), "第1条 申請する。\n第3条 精算する。");
    const redo = new Set(redoLabels(carried));
    carried.formalization.rules.forEach((rule) => assert.equal(redo.has(rule.article), false));
  });

  it("puts a relabeled rule on the line it came from, not on a line that took its old number", () => {
    const before = "前文。\n社員は申請する。";
    const work = savedFor(before);
    const formalization: Formalization = {
      ...(work.formalization ?? assert.fail()),
      rules: [{ ...ruleOf({ label: "9行目", text: "社員は申請する。" }, 0) }],
    };
    const carried = carriedOrFail(
      { ...work, formalization, answers: [] },
      "前文。\n追記。\n社員は申請する。",
    );
    assert.equal(carried.formalization.rules[0]?.article, "3行目");
  });

  it("refuses when an answer names a line that was never there", () => {
    const before = "第1条 申請する。\n第2条 精算する。";
    const work = savedFor(before, [
      { questionId: "q1", articles: ["第9条"], question: "？", answer: "はい" },
    ]);
    assert.match(reasonOf(work, before.replace("精算", "清算")), /答え q1/);
  });

  it("keeps an answer that names no line, since it speaks for the whole text", () => {
    const before = "第1条 申請する。\n第2条 精算する。";
    const work = savedFor(before, [
      { questionId: "q1", articles: [], question: "？", answer: "はい" },
    ]);
    const carried = carriedOrFail(work, before.replace("精算", "清算"));
    assert.deepEqual(
      carried.answers.map((answer) => answer.questionId),
      ["q1"],
    );
  });
});

describe("carryOver: when nothing can be placed", () => {
  it("reads everything again when no line is unchanged", () => {
    const before = "第1条 申請する。\n第2条 精算する。";
    assert.match(reasonOf(savedFor(before), "第1条 届け出る。"), /変わっていない行が一つもない/);
    assert.match(reasonOf(savedFor(before), ""), /変わっていない行が一つもない/);
  });

  it("reads everything again when unchanged lines swapped places", () => {
    const before = "前文。\n申請する。\n精算する。\n報告する。";
    const after = "前文。\n精算する。\n申請する。\n届け出る。";
    assert.match(reasonOf(savedFor(before), after), /並び順/);
  });

  it("reads everything again when only equal lines changed places", () => {
    const before = "確認\n許可\n確認\n禁止";
    assert.match(reasonOf(savedFor(before), before), /並び方だけ/);
  });
});

describe("carryOver: limitations and example situations", () => {
  it("drops a limitation about a removed line even without a colon, and keeps a whole-text one", () => {
    const before = "第1条 申請する。\n第2条 精算する。";
    const work = savedFor(before);
    const formalization: Formalization = {
      ...(work.formalization ?? assert.fail()),
      limitations: ["第2条 金額は式にしない", "全体: 期限は式にしない", "第9条 存在しない"],
    };
    const carried = carriedOrFail({ ...work, formalization }, "第1条 申請する。");
    assert.deepEqual(carried.formalization.limitations, ["全体: 期限は式にしない"]);
  });

  it("still finds a contradiction after an unrelated rule was removed", () => {
    const before = "第1条 Aなら許す。\n第2条 Aなら禁じる。\n第3条 Bなら届け出る。";
    const work = savedFor(before, []);
    const formalization: Formalization = {
      entity: "社員",
      predicates: [
        { id: "A", label: "A" },
        { id: "B", label: "B" },
        { id: "P", label: "許す" },
        { id: "Q", label: "届け出る" },
      ],
      rules: [
        {
          ...ruleOf({ label: "第1条", text: "Aなら許す。" }, 0),
          when: [lit("A")],
          then: { kind: "all", literals: [lit("P")] },
        },
        {
          ...ruleOf({ label: "第2条", text: "Aなら禁じる。" }, 1),
          when: [lit("A")],
          then: { kind: "all", literals: [lit("P", true)] },
        },
        {
          ...ruleOf({ label: "第3条", text: "Bなら届け出る。" }, 2),
          when: [lit("B")],
          then: { kind: "all", literals: [lit("Q")] },
        },
      ],
      assumptions: [{ id: "asm1", description: "AかつB", literals: [lit("A"), lit("B")] }],
      limitations: [],
    };
    const carried = carriedOrFail(
      { ...work, formalization },
      "第1条 Aなら許す。\n第2条 Aなら禁じる。",
    );
    assert.equal(analyze(carried.formalization).conflicts.length, 1);
  });
});

const SENTENCES = [
  "申請する。",
  "届け出る。",
  "前項の申請は書面で行う。",
  "ただし国内を除く。",
  "前条の対象には支給する。",
  "第1条の場合は精算しない。",
  "報告する。",
  "精算する。",
  "次項の場合を除く。",
  "日当を支払う。",
  "前条の規定にかかわらず、第1条の対象には支給しない。",
  "前条の場合は支給せず、次条の場合は支給する。",
];

type Draft = string[];

const randomDraft = (random: () => number): Draft => {
  const lines = Array.from({ length: 3 + Math.floor(random() * 5) }, () => {
    const sentence = SENTENCES[Math.floor(random() * SENTENCES.length)] ?? "申請する。";
    return `${sentence.replace("。", "")}${Math.floor(random() * 1000)}。`;
  });
  return lines.map((line, index) =>
    index === 0 || random() < 0.5 ? `第${index + 1}条 ${line}` : line,
  );
};

const HEADING = /^第\d+条 /;

// Adding, taking away or renumbering a heading moves what 前条 points at without changing the line
// that says it.
const withHeadingEdited = (line: string, number: number): string => {
  if (!HEADING.test(line)) return `第${number}条 ${line}`;
  return number % 2 === 0 ? line.replace(HEADING, "") : line.replace(HEADING, `第${number}条 `);
};

const edited = (random: () => number, draft: Draft): Draft => {
  const at = Math.floor(random() * draft.length);
  const kind = random();
  if (kind < 0.25) return draft.filter((_, index) => index !== at);
  if (kind < 0.5)
    return [...draft.slice(0, at), `追加の文${Math.floor(random() * 1000)}。`, ...draft.slice(at)];
  if (kind < 0.75) return draft.map((line, index) => (index === at ? `${line}変更` : line));
  const number = 1 + Math.floor(random() * draft.length);
  return draft.map((line, index) => (index === at ? withHeadingEdited(line, number) : line));
};

const RUNS = 400;

// A line that is gone or read again: every line it pointed at before, if still there unchanged, is read again.
const assertOldTargetsRedone = (
  beforeText: string,
  current: readonly Article[],
  redoIndexes: ReadonlySet<number>,
  message: string,
): void => {
  const old = splitArticles(beforeText);
  const unchanged = (text: string): number[] =>
    current.flatMap((article, index) => (article.text === text ? [index] : []));
  lineDependencies(old).forEach((spans, index) => {
    const [kept] = unchanged(old[index]?.text ?? "");
    if (kept !== undefined && !redoIndexes.has(kept)) return;
    spans.forEach((span) =>
      Array.from({ length: span.to - span.from + 1 }, (_, offset) => span.from + offset).forEach(
        (line) => {
          const found = unchanged(old[line]?.text ?? "");
          if (found.length === 1) assert.ok(redoIndexes.has(found[0] ?? -1), message);
        },
      ),
    );
  });
};

const spanLines = (span: Span): number[] =>
  Array.from({ length: span.to - span.from + 1 }, (_, offset) => span.from + offset);

// A line kept as it was still points at the same lines, reference by reference, as before.
const assertKeptPointsSame = (
  beforeText: string,
  current: readonly Article[],
  redoIndexes: ReadonlySet<number>,
  message: string,
): void => {
  const old = splitArticles(beforeText);
  const now = lineReferences(current);
  const onlyMatch = (text: string): number => {
    const found = current.flatMap((article, index) => (article.text === text ? [index] : []));
    return found.length === 1 ? (found[0] ?? -1) : -1;
  };
  const linesOf = (places: readonly Span[]): number[][] => places.map(spanLines);
  lineReferences(old).forEach((references, index) => {
    const kept = onlyMatch(old[index]?.text ?? "");
    if (kept === -1 || redoIndexes.has(kept)) return;
    const before = references.map((places) =>
      linesOf(places).map((lines) => lines.map((line) => onlyMatch(old[line]?.text ?? ""))),
    );
    if (before.flat(2).includes(-1)) return;
    assert.deepEqual(before, (now[kept] ?? []).map(linesOf), message);
  });
};

describe("carryOver over generated edits", () => {
  const seed = seedFromEnv();
  it(`never keeps work for a line that changed or leans on one that changed (seed ${seed})`, () => {
    const random = createRandom(seed);
    Array.from({ length: RUNS }).forEach(() => {
      const before = randomDraft(random);
      const after = edited(random, before);
      const current = splitArticles(after.join("\n"));
      const result = carryOver(savedFor(before.join("\n")), current);
      if (!result.ok) return;
      const redo = new Set(redoLabels(result.carried));
      const oldTexts = new Set(splitArticles(before.join("\n")).map((article) => article.text));
      const message = `seed ${seed}\n${before.join("\n")}\n---\n${after.join("\n")}`;
      current.forEach((article) => {
        if (!oldTexts.has(article.text)) assert.ok(redo.has(article.label), message);
      });
      result.carried.formalization.rules.forEach((rule) => {
        const from = current.filter((article) => article.label === rule.article);
        assert.ok(
          from.some((article) => article.text === rule.source),
          message,
        );
        assert.equal(redo.has(rule.article), false, message);
      });
      const redoIndexes = new Set(result.carried.redo.map((article) => current.indexOf(article)));
      assert.equal(redoIndexes.has(-1), false, message);
      lineDependencies(current).forEach((spans, index) => {
        if (redoIndexes.has(index)) return;
        spans.forEach((span) =>
          Array.from(
            { length: span.to - span.from + 1 },
            (_, offset) => span.from + offset,
          ).forEach((line) => assert.equal(redoIndexes.has(line), false, message)),
        );
      });
      result.carried.answers.forEach((answer) =>
        answer.articles.forEach((label) => assert.equal(redo.has(label), false, message)),
      );
      assertOldTargetsRedone(before.join("\n"), current, redoIndexes, message);
      assertKeptPointsSame(before.join("\n"), current, redoIndexes, message);
    });
  });
});

describe("carryOver: when nothing worth keeping is left", () => {
  it("reads everything again when every line would be read again", () => {
    const before = "第1条 申請する。\n第2条 前条に従う。";
    const result = carryOver(savedFor(before), splitArticles(before.replace("申請", "報告")));
    assert.deepEqual(result, { ok: false, reason: "確かめ直す行が全部の行になったため" });
  });

  it("reads everything again when no answer and no rule is left", () => {
    const before = "第1条 目的を定める。\n第2条 申請する。\n第3条 精算する。";
    const work = savedFor(before);
    const formalization: Formalization = {
      ...(work.formalization ?? assert.fail()),
      rules: (work.formalization?.rules ?? []).filter((rule) => rule.article !== "第1条"),
    };
    const answers = work.answers.filter((answer) => !answer.articles.includes("第1条"));
    const after = "第1条 目的を定める。\n第2条 報告する。\n第3条 清算する。";
    const result = carryOver({ ...work, formalization, answers }, splitArticles(after));
    assert.deepEqual(result, { ok: false, reason: "使い回せる答えも規則も残らないため" });
  });

  it("names the lines that are gone, so a lost clause can be noticed", () => {
    const before = "第1条 申請する。\n第2条 精算する。\n第3条 届け出る。";
    const carried = carriedOrFail(savedFor(before), "第1条 申請する。\n第3条 届け出る。");
    assert.deepEqual(carried.removed, ["第2条"]);
  });
});

describe("carryOver: definitions written over lines or mid-sentence", () => {
  it("reads everything again when a definition ending in 以下同じ changes", () => {
    const before = "第1条 対象者は社員をいう。以下同じ。\n第2条 対象者に支給する。";
    const result = carryOver(savedFor(before), splitArticles(before.replace("社員", "会員")));
    assert.equal(result.ok, false);
  });

  it("reads everything again when a line naming a term with 以下「…」 changes", () => {
    const before =
      "第1条 会員制の仕組み（以下「本サービス」）を提供する。\n第2条 本サービスは無料とする。";
    const result = carryOver(savedFor(before), splitArticles(before.replace("会員制", "有料")));
    assert.equal(result.ok, false);
  });
});

describe("carryOver: a sentence is read whole", () => {
  it("reads a whole sentence again when a line is added inside it", () => {
    const before = "第1条 宿泊者\nに支給する。\n第2条 日帰りの者に支給しない。";
    const work = savedFor(before);
    const formalization: Formalization = {
      ...(work.formalization ?? assert.fail()),
      rules: [ruleOf({ label: "第1条", text: "宿泊者\nに支給する。" }, 0)],
    };
    const after = "第1条 宿泊者\n又は日帰りの者\nに支給する。\n第2条 日帰りの者に支給しない。";
    const carried = carriedOrFail({ ...work, formalization }, after);
    assert.deepEqual(redoLabels(carried), ["第1条", "2行目", "3行目"]);
    assert.deepEqual(carried.formalization.rules, []);
  });

  it("reads the rest of a sentence again when an edit ends it early", () => {
    const before = "第1条 宿泊者\nに支給する。\n第2条 届け出る。";
    const after = "第1条 宿泊者に限る。\nに支給する。\n第2条 届け出る。";
    const carried = carriedOrFail(savedFor(before), after);
    assert.deepEqual(redoLabels(carried), ["第1条", "2行目"]);
  });

  it("drops a rule when a sentence is added between the lines it came from", () => {
    const before = "第1条 甲に支給する。\n乙に支給する。\n第2条 届け出る。";
    const work = savedFor(before);
    const formalization: Formalization = {
      ...(work.formalization ?? assert.fail()),
      rules: [
        ruleOf({ label: "第1条", text: "甲に支給する。\n乙に支給する。" }, 0),
        ruleOf({ label: "第2条", text: "届け出る。" }, 1),
      ],
    };
    const after = "第1条 甲に支給する。\n丙に支給しない。\n乙に支給する。\n第2条 届け出る。";
    const carried = carriedOrFail({ ...work, formalization, answers: [] }, after);
    assert.deepEqual(
      carried.formalization.rules.map((rule) => rule.id),
      ["rule2"],
    );
    assert.deepEqual(redoLabels(carried), ["第1条", "2行目", "3行目"]);
  });
});

describe("carryOver: definitions spread over a sentence", () => {
  // Deliberately broad: a changed sentence holding any defining word is never checked alone.
  it("reads everything again when the defining word comes after the changed line", () => {
    const before = "第1条 正社員（\n以下「対象者」という。）は申請する。\n第2条 対象者に支給する。";
    const result = carryOver(savedFor(before), splitArticles(before.replace("正社員", "契約社員")));
    assert.equal(result.ok, false);
  });

  it("reads everything again when a term is defined in brackets with をいう", () => {
    const before = "第1条 対象者（社員をいう）に支給する。\n第2条 対象者は申請する。";
    const result = carryOver(savedFor(before), splitArticles(before.replace("社員", "会員")));
    assert.equal(result.ok, false);
  });

  it("reads everything again when the second line of an open definition changes", () => {
    const before = "第1条 「対象者」とは、\n社員とする。\n第2条 対象者に支給する。";
    const result = carryOver(savedFor(before), splitArticles(before.replace("社員", "会員")));
    assert.equal(result.ok, false);
  });
});

describe("carryOver: notes about lines", () => {
  const before = "第1条 申請する。\n1. 書面で出す。\n第2条 精算する。\n第3条 届け出る。";

  const limitationsAfter = (after: string, limitations: string[]): string[] => {
    const work = savedFor(before);
    const formalization = { ...(work.formalization ?? assert.fail()), limitations };
    return carriedOrFail({ ...work, formalization }, after).formalization.limitations;
  };

  it("drops a note with a colon about a line that never existed or is gone", () => {
    const after = "第1条 申請する。\n第2条 精算する。\n第3条 届け出る。";
    const notes = ["第9条: 未処理", "1.（2行目）: 未処理", "全体: 金額は扱わない"];
    assert.deepEqual(limitationsAfter(after, notes), ["全体: 金額は扱わない"]);
  });
});

describe("carryOver on long chains", () => {
  const CHAIN_LINES = 1500;
  // Far above a near-linear run, far below the minutes a pass per link with full rescans takes.
  const CHAIN_BUDGET_MS = 30_000;

  const timed = <T>(work: () => T): { result: T; elapsed_ms: number } => {
    const started_ms = performance.now();
    const result = work();
    return { result, elapsed_ms: performance.now() - started_ms };
  };

  it("finishes a chain of joint answers in time, letting one answer fall per pass", () => {
    const lines = Array.from(
      { length: CHAIN_LINES },
      (_, index) => `第${index + 1}条 規定${index}。`,
    );
    const before = ["前文 目的を書く。", ...lines].join("\n");
    const articles = splitArticles(before);
    const answers = articles.slice(2).map((article, index) => ({
      questionId: `q${index + 1}`,
      articles: [articles[index + 1]?.label ?? "", article.label],
      question: "？",
      answer: "はい",
    }));
    const after = before.replace(`規定${CHAIN_LINES - 1}。`, "終わり。");
    const { result, elapsed_ms } = timed(() =>
      carryOver({ ...savedFor(before), answers }, splitArticles(after)),
    );
    assert.ok(elapsed_ms < CHAIN_BUDGET_MS, `${elapsed_ms} ms`);
    assert.equal(result.ok ? result.carried.redo.length : -1, CHAIN_LINES);
  });

  it("finishes when many answers name one long article in their words", () => {
    const lines = Array.from({ length: CHAIN_LINES }, (_, index) => `規定${index}。`);
    const before = ["第1条 目的を書く。", ...lines, "第2条 別に定める。", "第3条 最後。"].join(
      "\n",
    );
    const answers = lines.map((_, index) => ({
      questionId: `q${index + 1}`,
      articles: ["第2条"],
      question: "第1条の場合は？",
      answer: "第1条のとおり",
    }));
    const after = before.replace("最後。", "終わり。");
    const { result, elapsed_ms } = timed(() =>
      carryOver({ ...savedFor(before), answers }, splitArticles(after)),
    );
    assert.ok(elapsed_ms < CHAIN_BUDGET_MS, `${elapsed_ms} ms`);
    assert.equal(result.ok ? result.carried.answers.length : -1, CHAIN_LINES);
  });

  it("finishes, reading the whole chain again behind the changed end", () => {
    const lines = Array.from({ length: CHAIN_LINES }, (_, index) => `次項に従う${index}。`);
    const before = ["第1条 目的を書く。", ...lines].join("\n");
    const after = before.replace(`次項に従う${CHAIN_LINES - 1}。`, "終わり。");
    const { result, elapsed_ms } = timed(() => carryOver(savedFor(before), splitArticles(after)));
    assert.ok(elapsed_ms < CHAIN_BUDGET_MS, `${elapsed_ms} ms`);
    assert.equal(result.ok ? result.carried.redo.length : -1, CHAIN_LINES);
  });
});
