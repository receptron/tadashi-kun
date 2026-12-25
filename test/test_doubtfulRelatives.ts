import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { articleStructure } from "../src/core/articleHeads.js";
import { carryOver } from "../src/core/carryOver.js";
import { splitArticles } from "../src/core/articles.js";
import { lineDependencies, type Span } from "../src/core/lineDependencies.js";
import { besideByStartNumber, readingOf } from "../src/core/readingPlaces.js";
import { createRandom, seedFromEnv } from "./helpers.js";
import { savedFor } from "./savedWork.js";

const SEED = seedFromEnv();

// Lines are written with / between them, so each case reads as one line of text.
const linesOf = (text: string) => splitArticles(text.split("/").join("\n"));
const dependenciesOf = (text: string): Span[][] => lineDependencies(linesOf(text));
const reaches = (spans: Span[] | undefined, target: number): boolean =>
  (spans ?? []).some((span) => span.from <= target && target <= span.to);
const reachesEach = (spans: Span[] | undefined, targets: number[]): boolean =>
  targets.every((target) => reaches(spans, target));

describe("前条・次条 in a section holding a branch article", () => {
  it("reads 前条 as the articles the line's article may start after, not the whole document", () => {
    const dependencies = dependenciesOf(
      "第1条 甲。/第2条 乙。/第2条の2 丙。/第3条 前条による。/第4条 丁。",
    );
    assert.ok(reachesEach(dependencies[3], [1, 2]));
    assert.ok(!reaches(dependencies[3], 0) && !reaches(dependencies[3], 4));
  });

  it("reads 次条 as the articles the line's article may run into", () => {
    const dependencies = dependenciesOf("第1条 次条による。/第2条 乙。/第2条の2 丙。/第3条 丁。");
    assert.ok(reachesEach(dependencies[0], [1, 2]));
    assert.ok(!reaches(dependencies[0], 3));
  });

  it("reads 前条 on the branch line both as article 2-2's and as article 2's", () => {
    const dependencies = dependenciesOf("第1条 甲。/第2条 乙。/第2条の2 前条による。/第3条 丁。");
    assert.ok(reachesEach(dependencies[2], [0, 1]));
    assert.ok(!reaches(dependencies[2], 3));
  });

  it("reads 前各条 and 前二条 back from the plain head before the line", () => {
    const text = "第1条 甲。/第2条 乙。/第2条の2 丙。/第3条 戊。/第4条 前各条による。/第5条 己。";
    const all = dependenciesOf(text)[4];
    assert.ok(reachesEach(all, [0, 1, 2, 3]));
    assert.ok(!reaches(all, 4) && !reaches(all, 5));
    const two = dependenciesOf(text.replace("前各条", "前二条"))[4];
    assert.ok(reachesEach(two, [1, 2, 3]));
    assert.ok(!reaches(two, 0) && !reaches(two, 4));
  });

  it("does not read 前条 back past the start of the line's section", () => {
    const dependencies = dependenciesOf(
      "第1条 甲。/附則/第2条 前条による。/第2条の2 乙。/第3条 丙。",
    );
    assert.ok(!reaches(dependencies[2], 0));
  });

  it("still names every line when no plain head comes before the line in its section", () => {
    const dependencies = dependenciesOf("第1条の2 前条による。/第2条 乙。/第3条 丙。");
    assert.ok(reachesEach(dependencies[0], [0, 1, 2]));
  });
});

describe("前条・次条 by number in a section holding a doubtful head", () => {
  // 第2条の2 with no 第2条 before it: the line after may sit in article 1 or in article 2-2.
  it("reads 次条 as the article one number past any head the line's article may start at", () => {
    const dependencies = dependenciesOf(
      "第1条 甲。/第2条の2 乙。/２ 次条による。/第4条 丁。/第5条 戊。",
    );
    assert.ok(reachesEach(dependencies[2], [1, 2, 3]));
    assert.ok(!reaches(dependencies[2], 4));
  });

  it("reads 前条 as the article one number before any head the line's article may start at", () => {
    const dependencies = dependenciesOf(
      "第1条 甲。/第2条の2 乙。/２ 前条による。/第4条 丁。/第5条 戊。",
    );
    assert.ok(reachesEach(dependencies[2], [0, 1, 2]));
    assert.ok(!reaches(dependencies[2], 3) && !reaches(dependencies[2], 4));
  });

  it("names no article of the same number in another section", () => {
    const reading = readingOf(
      linesOf("第2条 甲。/附則/第1条 乙。/第1条の2 丙。/２ 次条による。/第3条 丁。"),
    );
    assert.ok(!reaches(besideByStartNumber(reading, 4, 1), 0));
  });

  it("names the article whose number is one more than any head the article may start at", () => {
    const reading = readingOf(
      linesOf("第2条 甲。/第1条 乙。/第1条の2 丙。/２ 次条による。/第3条 丁。"),
    );
    assert.ok(reaches(besideByStartNumber(reading, 3, 1), 0));
    assert.ok(!reaches(besideByStartNumber(reading, 3, 1), 4));
  });

  it("names the whole section past a few numbers", () => {
    const many = (count: number): string =>
      [
        "第1条 甲。",
        ...Array.from({ length: count }, (_, index) => `第${index + 1}条の2 乙。`),
        "２ 次条による。",
        "第50条 丁。",
      ].join("/");
    const few = 8;
    const fewReading = readingOf(linesOf(many(few)));
    assert.ok(!reaches(besideByStartNumber(fewReading, few + 1, 1), few + 2));
    const lots = 9;
    const lotsReading = readingOf(linesOf(many(lots)));
    assert.ok(reaches(besideByStartNumber(lotsReading, lots + 1, 1), lots + 2));
  });
});

// The true 前条・次条・前N条・前各条 of a line, once each doubtful head is decided to be an article or not.
type Head = { line: number; number: number; plain: boolean; section: number };
type Decided = { heads: Head[]; sectionOf: number[] };
const RELATIVE_WORDS = ["前条", "次条", "前二条", "前各条"] as const;
type RelativeWord = (typeof RELATIVE_WORDS)[number];

const lineRange = (from: number, to: number): number[] =>
  Array.from({ length: Math.max(0, to - from + 1) }, (_, offset) => from + offset);

const articleEnd = (decided: Decided, real: Head[], head: Head): number => {
  const next = real.find((other) => other.line > head.line);
  return next === undefined ? decided.sectionOf.lastIndexOf(head.section) : next.line - 1;
};

const previousTargets = (real: Head[], start: Head, word: RelativeWord): number[] => {
  const before = real.filter((head) => head.line < start.line);
  const wanted = { 前条: 1, 前二条: 2, 前各条: before.length, 次条: 0 }[word];
  const first = before.at(-Math.min(wanted, before.length));
  return first === undefined ? [] : lineRange(first.line, start.line - 1);
};

const trueTargets = (
  decided: Decided,
  real: Head[],
  line: number,
  word: RelativeWord,
): number[] => {
  const start = real.filter((head) => head.line <= line).at(-1);
  if (start === undefined) return lineRange(0, decided.sectionOf.length - 1);
  const offset = word === "次条" ? 1 : -1;
  const byNumber = real
    .filter((head) => head.number === start.number + offset)
    .flatMap((head) => lineRange(head.line, articleEnd(decided, real, head)));
  if (word !== "次条" && word !== "前条") return previousTargets(real, start, word);
  const next = real.find((head) => head.line > line);
  const written =
    word === "前条"
      ? previousTargets(real, start, word)
      : next === undefined
        ? []
        : lineRange(next.line, articleEnd(decided, real, next));
  return [...written, ...byNumber];
};

const BODIES = ["申請する。", "前条による。", "次条による。", "前二条による。", "前各条による。"];
const generatedDocument = (random: () => number): string[] => {
  const body = (): string => BODIES[Math.floor(random() * BODIES.length)] ?? "";
  const used = new Set<string>();
  return Array.from({ length: 3 + Math.floor(random() * 8) }).reduce<{
    lines: string[];
    next: number;
  }>(
    ({ lines, next }) => {
      const kind = random();
      const branch = `第${Math.max(1, next - 1)}条の${2 + Math.floor(random() * 3)}`;
      if (kind < 0.15 && lines.length > 0) return { lines: [...lines, `２ ${body()}`], next };
      if (kind < 0.35 && lines.length > 0 && !used.has(branch)) {
        used.add(branch);
        return { lines: [...lines, `${branch} ${body()}`], next };
      }
      if (kind < 0.4) return { lines: [...lines, "附則"], next };
      // A branch of a number not written yet (第2条の2 with no 第2条) starts its own number.
      if (kind < 0.5 && !used.has(`第${next}条の2`)) {
        used.add(`第${next}条の2`);
        return { lines: [...lines, `第${next}条の2 ${body()}`], next: next + 1 };
      }
      const number = random() < 0.2 ? next + 1 : next;
      used.add(`第${number}条`);
      return { lines: [...lines, `第${number}条 ${body()}`], next: number + 1 };
    },
    { lines: [], next: 1 },
  ).lines;
};

const MOST_DOUBTFUL = 8;
const DOCUMENTS = 300;

type Checked = { checked: number; missed: string[]; narrowed: number };

// Lines in a section with a doubtful head whose words name fewer lines than the whole document.
const narrowedLines = (
  articles: ReturnType<typeof splitArticles>,
  dependencies: Span[][],
): number => {
  const decided = articleStructure(articles);
  const doubtfulSections = new Set(
    decided.heads.flatMap((head) => (head.plain ? [] : [head.section])),
  );
  return articles.filter(
    (article, line) =>
      RELATIVE_WORDS.some((word) => article.text.includes(word)) &&
      doubtfulSections.has(decided.sectionOf[line] ?? -1) &&
      !reachesEach(dependencies[line], lineRange(0, articles.length - 1)),
  ).length;
};

const missesOf = (lines: string[]): Checked => {
  const articles = splitArticles(lines.join("\n"));
  const dependencies = lineDependencies(articles);
  const decided = articleStructure(articles);
  const doubtful = decided.heads.filter((head) => !head.plain);
  const narrowed = narrowedLines(articles, dependencies);
  if (doubtful.length > MOST_DOUBTFUL) return { checked: 0, missed: [], narrowed };
  const missed: string[] = [];
  const checks = Array.from({ length: 2 ** doubtful.length }).flatMap((_, mask) => {
    const chosen = new Set(
      doubtful.filter((__, bit) => (mask >> bit) & 1).map((head) => head.line),
    );
    return articles.flatMap((article, line) =>
      RELATIVE_WORDS.filter((word) => article.text.includes(word)).map((word) => {
        const real = decided.heads.filter(
          (head) =>
            head.section === decided.sectionOf[line] && (head.plain || chosen.has(head.line)),
        );
        const lost = trueTargets(decided, real, line, word).filter(
          (target) => !reaches(dependencies[line], target),
        );
        if (lost.length > 0)
          missed.push(`${word} on line ${line}, mask ${mask}: ${lost.join(",")}`);
        return word;
      }),
    );
  });
  return { checked: checks.length, missed, narrowed };
};

describe("前条・次条 in sections with doubtful heads, against every way the heads may be read", () => {
  it(`names every line the words may mean (seed ${SEED})`, () => {
    const random = createRandom(SEED);
    const results = Array.from({ length: DOCUMENTS }, () => {
      const lines = generatedDocument(random);
      return { lines, ...missesOf(lines) };
    });
    const failed = results.find((result) => result.missed.length > 0);
    assert.equal(failed, undefined, JSON.stringify(failed));
    assert.ok(results.reduce((sum, result) => sum + result.checked, 0) > 0);
    assert.ok(results.reduce((sum, result) => sum + result.narrowed, 0) > 0);
  });
});

const MANY_LINES = 64000;
const BUDGET_MS = 8000;

describe("the edges of the line's section", () => {
  it("names the whole of its own section past a few numbers, and nothing beyond it", () => {
    const lines = [
      "第100条 前。",
      "附則",
      "第1条 甲。",
      ...Array.from({ length: 9 }, (_, index) => `第${index + 1}条の2 乙。`),
      "２ 次条による。",
      "第50条 丁。",
      "附則",
      "第200条 終。",
    ];
    const reading = readingOf(splitArticles(lines.join("\n")));
    assert.deepEqual(besideByStartNumber(reading, 12, 1), [{ from: 1, to: 13 }]);
    // The next plain head starts counting again: 第50条 has no 第51条 after it.
    assert.deepEqual(besideByStartNumber(reading, 13, 1), []);
  });

  it("does not read 次条 past the end of the line's section", () => {
    const dependencies = dependenciesOf("第1条 次条による。/第1条の2 乙。/附則/第5条 丙。");
    assert.deepEqual(dependencies[0], [{ from: 1, to: 1 }]);
  });

  it("names nothing for 次条 when no head follows the line in its section", () => {
    const dependencies = dependenciesOf(
      "第1条 甲。/第1条の2 乙。/第3条 次条による。/２ 追記する。/附則/第5条 終。",
    );
    assert.deepEqual(dependencies[2], []);
  });

  it("starts 次条 at the first head after the line, and 前各条 at the line's section", () => {
    const next = dependenciesOf(
      "第1条 次条による。/２ 追加する。/第3条 甲。/第3条の2 乙。/第4条 丙。",
    );
    assert.deepEqual(next[0], [{ from: 2, to: 3 }]);
    const all = dependenciesOf("第1条 甲。/附則/第2条 乙。/第2条の2 丙。/第3条 前各条による。");
    assert.deepEqual(all[4], [{ from: 1, to: 3 }]);
  });
});

describe("前N条 counted back over several articles", () => {
  const PLAIN = "第1条 甲。/第2条 乙。/第3条 丙。/第4条 丁。/第5条 WORDS/第6条 戊。";
  const BRANCH = "第1条 甲。/第1条の2 乙。/第2条 丙。/第3条 丁。/第4条 戊。/第5条 WORDS/第6条 己。";

  it("reads 前２条 as the two articles before, without a doubtful head", () => {
    assert.deepEqual(dependenciesOf(PLAIN.replace("WORDS", "前２条による。"))[4], [
      { from: 3, to: 3 },
      { from: 2, to: 2 },
    ]);
  });

  it("reads 前２条 and the farthest of several counts back from the plain heads", () => {
    assert.deepEqual(dependenciesOf(BRANCH.replace("WORDS", "前２条による。"))[5], [
      { from: 3, to: 4 },
    ]);
    assert.deepEqual(dependenciesOf(BRANCH.replace("WORDS", "前三条及び前二条による。"))[5], [
      { from: 2, to: 4 },
    ]);
    assert.deepEqual(dependenciesOf(BRANCH.replace("WORDS", "前各条及び前二条による。"))[5], [
      { from: 0, to: 4 },
    ]);
  });

  it("reads the farthest count whichever comes first, and a count of more than one digit", () => {
    assert.deepEqual(dependenciesOf(BRANCH.replace("WORDS", "前二条及び前三条による。"))[5], [
      { from: 2, to: 4 },
    ]);
    const heads = Array.from({ length: 13 }, (_, index) => `第${index + 1}条 甲。`);
    const twelve = dependenciesOf(
      [...heads, "第14条 前１２条による。", "第14条の2 乙。"].join("/"),
    );
    assert.deepEqual(twelve[13], [{ from: 1, to: 12 }]);
  });

  it("reads a mixed count as every earlier article, after several plain heads", () => {
    assert.deepEqual(dependenciesOf(BRANCH.replace("WORDS", "前２十条による。"))[5], [
      { from: 0, to: 4 },
    ]);
  });
});

describe("a count mixing digits and kanji (前２十条)", () => {
  it("reaches every earlier article, with or without a doubtful head", () => {
    const plain = dependenciesOf("第1条 甲。/第2条 乙。/第3条 前２十条による。");
    assert.ok(reachesEach(plain[2], [0, 1]));
    const doubtful = dependenciesOf("第1条 甲。/第1条の2 乙。/第2条 前２十条による。");
    assert.ok(reachesEach(doubtful[2], [0, 1]));
  });

  it("reaches every earlier article when a mixed count reads as a smaller number (前十2条)", () => {
    const articles = Array.from({ length: 11 }, (_, index) => `第${index + 1}条 甲。`);
    const dependencies = dependenciesOf([...articles, "第12条 前十2条による。"].join("/"));
    assert.ok(reachesEach(dependencies[11], [0, 1, 10]));
  });

  it("names every earlier article as one span when the count reads as zero (前〇条)", () => {
    assert.deepEqual(dependenciesOf("第1条 甲。/第2条 乙。/第3条 前〇条による。")[2], [
      { from: 0, to: 1 },
    ]);
  });

  it("starts that span at the line's section", () => {
    const later = dependenciesOf("第1条 甲。/附則/第2条 乙。/第3条 前〇条による。");
    assert.deepEqual(later[3], [{ from: 1, to: 2 }]);
  });

  it("names one span when 前各条 and an unreadable count come together, in either order", () => {
    const plain = "第1条 甲。/第2条 乙。/第3条 丙。/第4条 丁。/第5条 WORDS/第6条 戊。";
    ["前各条及び前〇条による。", "前〇条及び前各条による。"].forEach((words) => {
      assert.deepEqual(dependenciesOf(plain.replace("WORDS", words))[4], [{ from: 0, to: 3 }]);
    });
  });
});

describe("reading many 前条 lines after a branch head", () => {
  it("in time", () => {
    const words = ["前条", "次条", "前各条", "前九九九条"];
    const text = [
      "第1条 甲。",
      "第1条の2 乙。",
      ...Array.from(
        { length: MANY_LINES },
        (_, index) => `２ ${words[index % words.length]}による。`,
      ),
      "第2条 丙。",
    ].join("\n");
    const started = performance.now();
    lineDependencies(splitArticles(text));
    assert.ok(performance.now() - started < BUDGET_MS);
  });
});

const timed = (work: () => void): number => {
  const started = performance.now();
  work();
  return performance.now() - started;
};

describe("reading many plain articles after a branch head, each naming those before it", () => {
  it("in time", () => {
    const text = [
      "第1条 甲。",
      "第1条の2 乙。",
      ...Array.from({ length: MANY_LINES }, (_, index) =>
        index % 2 === 0
          ? `第${index / 2 + 2}条 ${index % 4 === 0 ? "前各条" : "次条"}による。`
          : "２ 前九九九条による。",
      ),
    ].join("\n");
    assert.ok(timed(() => lineDependencies(splitArticles(text))) < BUDGET_MS);
  });
});

// Lines that each say 前各条 under one head share what they name, so carrying saved work over does not
// check a different span for each of them.
const CARRIED_LINES = 16000;
const KANJI_DIGITS = "甲乙丙丁戊己庚辛壬癸";
const uniqueName = (index: number): string =>
  Array.from(String(index), (digit) => KANJI_DIGITS[Number(digit)] ?? "").join("");

describe("carrying saved work over many lines saying 前各条 after a branch head", () => {
  it("in time", () => {
    const before = [
      "第1条 申請する。",
      "第1条の2 届け出る。",
      ...Array.from(
        { length: CARRIED_LINES },
        (_, index) => `申請${uniqueName(index)}は前各条による。`,
      ),
      "第2条 保存する。",
    ].join("\n");
    const work = savedFor(before);
    const after = splitArticles(before.replace("保存する", "保管する"));
    assert.ok(timed(() => assert.ok(carryOver(work, after).ok)) < BUDGET_MS);
  });
});
