import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles, type Article } from "../src/core/articles.js";
import { carryOver, type CarryOver, type SavedWork } from "../src/core/carryOver.js";
import { lineMarks } from "../src/core/lineMarks.js";
import type { Rule } from "../src/core/schema.js";
import type { Answer } from "../src/core/state.js";
import { createRandom, lit, seedFromEnv } from "./helpers.js";

const RUNS = 1500;
const LONG_DRAFT_LINES = 40;
const SHORT_DRAFT_LINES = 15;

type Random = () => number;
const below = (random: Random, count: number): number => Math.floor(random() * count);
const chance = (random: Random, odds: number): boolean => below(random, odds) === 0;
const pick = <T>(random: Random, items: readonly T[], fallback: T): T =>
  items[below(random, items.length)] ?? fallback;

const PLAIN = [
  "精算する",
  "部長が承認する",
  "申請する",
  "報告する",
  "届け出る",
  "社員は支給を受ける",
];
const LEANING = [
  "前条の場合は支給する",
  "次条による",
  "第1条の対象とする",
  "第2条に準ずる",
  "前各条による",
  "前項の規定にかかわらず報告する",
  "次項に従う",
  "第3条の2を適用する",
  "前条第2項の手続による",
  "2行目の場合を除く",
];

const body = (random: Random): string => {
  const words = chance(random, 8) ? pick(random, LEANING, "") : pick(random, PLAIN, "");
  return `${words}${below(random, 500)}${chance(random, 25) ? "、" : "。"}`;
};

// Articles with items, unnumbered lines, an occasional branch article and an occasional 附則.
const randomDraft = (random: Random): string[] => {
  const size = 3 + below(random, chance(random, 3) ? LONG_DRAFT_LINES : SHORT_DRAFT_LINES);
  const state = { article: 1, branch: false, supplement: false };
  return Array.from({ length: size }, (_, index) => {
    if (index === 0) return `第1条 ${body(random)}`;
    if (!state.supplement && index > 5 && chance(random, 30)) {
      state.supplement = true;
      state.article = 0;
      return "附則";
    }
    const roll = below(random, 20);
    if (roll < 8) {
      state.article += 1;
      state.branch = false;
      return `第${state.article}条 ${body(random)}`;
    }
    if (roll === 8 && !state.branch) {
      state.branch = true;
      return `第${state.article}条の2 ${body(random)}`;
    }
    return roll < 12 ? `${1 + below(random, 3)}. ${body(random)}` : body(random);
  });
};

const headed = (random: Random, number: number): string =>
  `${pick(random, [`第${number}条`, `${1 + below(random, 3)}.`, `第${number}条の2`], "")} ${body(random)}`;

const editOnce = (random: Random, lines: readonly string[]): string[] => {
  const plain = lines.flatMap((line, index) =>
    line.startsWith("第") || line === "附則" ? [] : [index],
  );
  const at =
    plain.length > 0 && !chance(random, 4) ? pick(random, plain, 0) : below(random, lines.length);
  const kind = below(random, 4);
  if (kind === 0 && lines.length > 1) return lines.filter((_, index) => index !== at);
  if (kind === 1) {
    const added = chance(random, 4) ? headed(random, at + 1) : body(random);
    return [...lines.slice(0, at), added, ...lines.slice(at)];
  }
  if (kind === 2)
    return lines.map((line, index) => (index === at ? line.replace(/[。、]$/, "変更。") : line));
  const head = lines[at]?.split(" ")[0] ?? "";
  const replaced = chance(random, 4) ? headed(random, at + 1) : `${head} ${body(random)}`;
  return lines.map((line, index) => (index === at ? replaced : line));
};

const randomEdit = (random: Random, lines: readonly string[]): string[] =>
  Array.from({ length: 1 + (chance(random, 3) ? below(random, 3) : 0) }).reduce<string[]>(
    (edited) => editOnce(random, edited),
    [...lines],
  );

const MENTIONS = [
  "第1条",
  "第2条",
  "第3条",
  "前条",
  "次条",
  "2行目",
  "3行目",
  "第1条第2項",
  "第９条",
];

// A person's words: no reference, a 第N条 or line number, or a quotation of part of a line.
const words = (random: Random, articles: readonly Article[], density: number): string => {
  const parts = Array.from({ length: random() < density ? 1 + below(random, 2) : 0 }, () => {
    const roll = below(random, 3);
    if (roll === 0) return `${pick(random, MENTIONS, "")}について`;
    const quoted = pick(random, articles, undefined)?.text.slice(0, 1 + below(random, 6));
    return roll === 1 && quoted !== undefined ? `「${quoted}」の場合` : "はい";
  });
  return parts.join("、") || "はい";
};

const randomRules = (random: Random, articles: readonly Article[], density: number): Rule[] =>
  Array.from({ length: below(random, articles.length + 2) }, (_, index) => {
    const from = below(random, articles.length);
    const chosen = articles.slice(from, from + 1 + (random() < density ? below(random, 3) : 0));
    const source = chosen
      .map((article) => (chance(random, 3) ? `${article.label} ${article.text}` : article.text))
      .join("\n");
    return {
      id: `rule${index}`,
      article: chosen[0]?.label ?? "第1条",
      source,
      when: [],
      then: { kind: "all", literals: [lit(`P${index}`)] },
    };
  });

// Answers naming one line or several neighbours, and sometimes a chain of joint answers.
const randomAnswers = (random: Random, articles: readonly Article[], density: number): Answer[] => {
  const labels = [...new Set(articles.map((article) => article.label))];
  const single = Array.from({ length: below(random, articles.length + 3) }, (_, index) => {
    const count = chance(random, 4) ? 0 : 1 + (random() < density ? below(random, 4) : 0);
    const start = below(random, labels.length);
    return {
      questionId: `q${index}`,
      articles: Array.from(
        { length: count },
        (_, offset) => labels[(start + offset) % labels.length] ?? "第1条",
      ),
      question: words(random, articles, density),
      answer: words(random, articles, density),
    };
  });
  const chain = chance(random, 4)
    ? labels.slice(1).map((label, index) => ({
        questionId: `chain${index}`,
        articles: [labels[index] ?? "第1条", label],
        question: words(random, articles, density),
        answer: "はい",
      }))
    : [];
  return [...single, ...chain];
};

const randomSaved = (random: Random, text: string): SavedWork => {
  const articles = splitArticles(text);
  const density = random() * random();
  const rules = randomRules(random, articles, density);
  return {
    lines: lineMarks(articles),
    answers: randomAnswers(random, articles, density),
    formalization: {
      entity: "社員",
      predicates: rules.map((_, index) => ({ id: `P${index}`, label: `述語${index}` })),
      rules,
      assumptions: [],
      limitations: [],
    },
  };
};

const reversed = (saved: SavedWork): SavedWork => ({
  ...saved,
  answers: [...saved.answers].reverse(),
  formalization:
    saved.formalization === null
      ? null
      : { ...saved.formalization, rules: [...saved.formalization.rules].reverse() },
});

// The first answer or rule that cannot be placed names itself in the reason, so the name is left out.
const comparable = (result: CarryOver): string => {
  if (!result.ok) return result.reason.replace(/(規則|答え) \S+ /, "$1 ");
  const carried = result.carried;
  return JSON.stringify({
    ...carried,
    answers: [...carried.answers].sort((a, b) => a.questionId.localeCompare(b.questionId)),
    formalization: {
      ...carried.formalization,
      rules: [...carried.formalization.rules].sort((a, b) => a.id.localeCompare(b.id)),
    },
  });
};

describe("carryOver over generated documents and saved work", () => {
  const seed = seedFromEnv();
  it(`keeps the same work whatever order answers and rules were saved in (seed ${seed})`, () => {
    const random = createRandom(seed);
    Array.from({ length: RUNS }).forEach((_, run) => {
      const before = randomDraft(random);
      const saved = randomSaved(random, before.join("\n"));
      const current = splitArticles(randomEdit(random, before).join("\n"));
      assert.equal(
        comparable(carryOver(reversed(saved), current)),
        comparable(carryOver(saved, current)),
        `seed ${seed} run ${run}\n${before.join("\n")}`,
      );
    });
  });
});
