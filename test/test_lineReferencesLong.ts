import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { PAIRED_CLOSERS, PAIRED_OPENERS, withoutBrackets } from "../src/core/brackets.js";
import {
  CONNECTOR,
  REFERENCE,
  hasRangeBetweenReferences,
  lineDependencies,
  lineReferences,
} from "../src/core/lineDependencies.js";
import { withoutArticleMentions } from "../src/core/lineMentions.js";
import { createRandom, seedFromEnv } from "./helpers.js";

const SEED = seedFromEnv();
const RUNS = 3000;
const MOST_WORDS = 14;
const MOST_DEPTH = 5;
const MOST_LINES = 8;

const pick = <T>(random: () => number, items: readonly T[]): T | undefined =>
  items[Math.floor(random() * items.length)];
const repeat = (random: () => number, most: number, word: () => string): string =>
  Array.from({ length: Math.floor(random() * (most + 1)) }, word).join("");

// A small alphabet, so references, brackets, sentence ends and connectors meet often.
const WORDS = [
  "前条",
  "第2条",
  "本条",
  "次項",
  "同条",
  "前各条",
  "前 条",
  "第\u3000２\u3000項",
  "から",
  "～",
  "ないし",
  "まで",
  "。",
  "甲",
  "の日",
  "起算して",
  "の規定",
  " ",
  "次 に掲げる",
  "ただ し",
  "か ら",
];
const BRACKETS = [...PAIRED_OPENERS, ...PAIRED_CLOSERS];

// Brackets nested to some depth, of mixed kinds, sometimes left open, holding words that may end a sentence.
const nested = (random: () => number): string => {
  const depth = 1 + Math.floor(random() * MOST_DEPTH);
  const openers = Array.from({ length: depth }, () => pick(random, [...PAIRED_OPENERS]) ?? "").join(
    "",
  );
  const closers = Array.from(
    { length: depth - (random() < 0.2 ? 1 : 0) },
    () => pick(random, [...PAIRED_CLOSERS]) ?? "",
  ).join("");
  return `${openers}${repeat(random, 3, () => pick(random, WORDS) ?? "")}${closers}`;
};

const wordOrBracket = (random: () => number): string => {
  const roll = random();
  if (roll < 0.1) return nested(random);
  if (roll < 0.25) return pick(random, BRACKETS) ?? "";
  return pick(random, WORDS) ?? "";
};

const randomText = (random: () => number): string => {
  const text = repeat(random, MOST_WORDS, () => wordOrBracket(random));
  return random() < 0.5 ? withoutArticleMentions(text) : text;
};

// Half the lines have no spaces, so they are read only once.
const unspacedOrNot = (random: () => number): string => {
  const text = randomText(random);
  return random() < 0.5 ? text.replace(/[\s\u3000]+/gu, "") : text;
};

const NAMES_A_PLACE =
  /前(?:各|[0-9０-９〇一二三四五六七八九十百千]+)?[条項号]|次[条項号]|次に掲げる/u;

// What withoutBrackets means: peel the innermost brackets, again and again, until none are left.
const inClass = (characters: string): string => characters.replace(/[\]\\^-]/gu, "\\$&");
const INNERMOST = new RegExp(
  `[${inClass(PAIRED_OPENERS)}][^${inClass(PAIRED_OPENERS + PAIRED_CLOSERS)}]*[${inClass(PAIRED_CLOSERS)}]`,
  "gu",
);
const peeledAgainAndAgain = (text: string): string => {
  const walk = { text, peeled: text.replace(INNERMOST, "") };
  while (walk.peeled !== walk.text) {
    walk.text = walk.peeled;
    walk.peeled = walk.text.replace(INNERMOST, "");
  }
  return walk.text;
};

// What hasRangeBetweenReferences means, read by a pattern that is slow on long sentences.
const BETWEEN_REFERENCES = new RegExp(`${REFERENCE}[^。]*?${CONNECTOR}[^。]*?${REFERENCE}`, "u");

describe(`brackets and ranges on generated words (seed ${SEED})`, () => {
  it("takes out the same brackets as peeling the innermost ones again and again", () => {
    const random = createRandom(SEED);
    Array.from({ length: RUNS }).forEach(() => {
      const text = randomText(random);
      assert.equal(withoutBrackets(text), peeledAgainAndAgain(text), `seed ${SEED}: ${text}`);
    });
  });

  it("finds a reference, a connector and a reference in one sentence as the pattern does", () => {
    const random = createRandom(SEED);
    Array.from({ length: RUNS }).forEach(() => {
      const text = randomText(random);
      [text, withoutBrackets(text)].forEach((each) =>
        assert.equal(
          hasRangeBetweenReferences(each),
          BETWEEN_REFERENCES.test(each),
          `seed ${SEED}: ${each}`,
        ),
      );
    });
  });

  // Whether the text's structure is certain or not (a number written twice, a line not ending a
  // sentence), a line using such words names something.
  it("gives a line holding 前条, 次項 or 次に掲げる a slot, however certain the structure is", () => {
    const random = createRandom(SEED);
    Array.from({ length: RUNS }).forEach(() => {
      const lines = Array.from({ length: 1 + Math.floor(random() * MOST_LINES) }, (_, index) =>
        pick(random, [`第${index + 1}条 `, "第1条 ", "２ ", ""])?.concat(unspacedOrNot(random)),
      );
      const articles = splitArticles(lines.join("\n"));
      lineReferences(articles).forEach((slots, line) => {
        const words = (articles[line]?.text ?? "").replace(/[\s\u3000]+/gu, "");
        if (NAMES_A_PLACE.test(words))
          assert.ok(slots.length > 0, `seed ${SEED}, line ${line}:\n${lines.join("\n")}`);
      });
    });
  });
});

describe("lineReferences where a number is written twice", () => {
  it("names every line from a line that refers, read with or without its spaces, and none from one that does not", () => {
    const text =
      "第1条 甲。\n２ 次 に掲げる者とする。\n３ 前条の例による。\n４ 乙。\n第2条 丙。\n第2条 丁。";
    const everything = [{ from: 0, to: 5 }];
    assert.deepEqual(lineReferences(splitArticles(text)).slice(0, 4), [
      [],
      [everything],
      [everything],
      [],
    ]);
  });
});

describe("lineDependencies on long texts", () => {
  // Far above a near-linear run, far below the minute or more that reading the text again per
  // repeated head, per reference in a sentence, or per level of brackets takes.
  const BUDGET_MS = 15_000;
  const REPEATED_HEADS = 20_000;
  const REFERENCES_IN_ONE_SENTENCE = 40_000;
  const BRACKET_DEPTH = 20_000;

  const timed = <T>(work: () => T): { result: T; elapsed_ms: number } => {
    const started_ms = performance.now();
    const result = work();
    return { result, elapsed_ms: performance.now() - started_ms };
  };

  it("reads many heads of one number, each naming that number, in time", () => {
    const text = Array.from({ length: REPEATED_HEADS }, () => "第1条 第1条による。").join("\n");
    const { result, elapsed_ms } = timed(() => lineDependencies(splitArticles(text)));
    assert.ok(elapsed_ms < BUDGET_MS, `${elapsed_ms} ms`);
    assert.deepEqual(result[0], [{ from: 0, to: REPEATED_HEADS - 1 }]);
  });

  it("reads one sentence holding a great many references and no range in time", () => {
    const text = `第1条 甲。\n第2条 ${"前条の例、".repeat(REFERENCES_IN_ONE_SENTENCE)}とする。`;
    const { result, elapsed_ms } = timed(() => lineDependencies(splitArticles(text)));
    assert.ok(elapsed_ms < BUDGET_MS, `${elapsed_ms} ms`);
    assert.deepEqual(result[1], [{ from: 0, to: 0 }]);
  });

  it("reads brackets nested very deep without running out of stack", () => {
    const text = `第1条 ${"（".repeat(BRACKET_DEPTH)}甲${"）".repeat(BRACKET_DEPTH)}による。`;
    const { result, elapsed_ms } = timed(() => lineDependencies(splitArticles(text)));
    assert.ok(elapsed_ms < BUDGET_MS, `${elapsed_ms} ms`);
    assert.equal(result.length, 1);
  });
});
