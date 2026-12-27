import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { carryOver, type SavedWork } from "../src/core/carryOver.js";
import { RedoLines, sameLines, spreadOverLines, type Spreadable } from "../src/core/carrySpread.js";
import type { Span } from "../src/core/lineDependencies.js";
import { lineMarks } from "../src/core/lineMarks.js";
import type { LineMark } from "../src/core/state.js";
import { createRandom, seedFromEnv } from "./helpers.js";

const RUNS = 2000;
const MOST_LINES = 14;
const seed = seedFromEnv();
const randomInt = (random: () => number, low: number, high: number): number =>
  low + Math.floor(random() * (high - low + 1));
const linesIn = (span: Span): number[] =>
  Array.from({ length: Math.max(0, span.to - span.from + 1) }, (_, offset) => span.from + offset);

// A span still holds while its lines moved together, none is read again, and its end stayed put.
const holdsIn = (
  lines: Spreadable,
  redo: ReadonlySet<number>,
  line: number,
  span: Span,
): boolean => {
  const at = lines.newToOld.get(line);
  if (at === undefined) return false;
  const after = span.to + 1;
  const endHolds =
    after < lines.lines.current.length
      ? !lines.newToOld.has(after) || lines.newToOld.get(after) === at + (after - line)
      : at + (span.to - line) === lines.lines.old.length - 1;
  const moved = linesIn(span).every((each) => lines.newToOld.get(each) === each + at - line);
  return moved && !linesIn(span).some((each) => redo.has(each)) && endHolds;
};

// The rules spreading must close the set under, one pass after another until nothing joins.
const spreadByPasses = (lines: Spreadable, start: ReadonlySet<number>): Set<number> => {
  const redo = new Set(start);
  const isKept = (old: number): boolean => {
    const next = lines.oldToNew.get(old);
    return next !== undefined && !redo.has(next);
  };
  const addOld = (olds: number[]): void =>
    olds.forEach((old) => {
      const next = lines.oldToNew.get(old);
      if (next !== undefined) redo.add(next);
    });
  const pass = (): void => {
    const labels = new Set(lines.lines.current.map((mark) => mark.label));
    labels.forEach((label) => {
      const group = lines.lines.current.flatMap((mark, line) =>
        mark.label === label ? [line] : [],
      );
      const oldLabels = new Set(
        group.map((line) => lines.lines.old[lines.newToOld.get(line) ?? -1]?.label),
      );
      if (oldLabels.size > 1 || group.some((line) => redo.has(line)))
        group.forEach((line) => redo.add(line));
    });
    lines.sentences.current.forEach((sentence) => {
      if (sentence.some((line) => redo.has(line))) sentence.forEach((line) => redo.add(line));
    });
    lines.sentences.old.forEach((sentence) => {
      if (sentence.some((old) => !isKept(old))) addOld(sentence);
    });
    const last = lines.lines.current.length - 1;
    lines.dependencies.forEach((spans, line) =>
      spans.forEach((span) => {
        if (redo.has(line))
          linesIn({ from: Math.max(span.from, 0), to: Math.min(span.to, last) }).forEach((each) =>
            redo.add(each),
          );
        else if (!holdsIn(lines, redo, line, span)) redo.add(line);
      }),
    );
    const lastOld = lines.lines.old.length - 1;
    lines.lines.old.forEach((mark, old) => {
      if (isKept(old)) return;
      (mark.leansOn ?? [])
        .flat()
        .forEach((span) => addOld(linesIn({ from: span.from, to: Math.min(span.to, lastOld) })));
    });
  };
  const grow = (): void => {
    const before = redo.size;
    pass();
    if (redo.size !== before) grow();
  };
  grow();
  return redo;
};

// Mostly short spans, so that some stay put and the line right after them decides.
const randomSpan = (random: () => number, size: number): Span => {
  const from = randomInt(random, -1, size);
  const longest = random() < 0.7 ? 2 : size + 1;
  return { from, to: Math.min(randomInt(random, from - 1, from + longest), size) };
};

const randomSentences = (random: () => number, size: number): number[][] =>
  Array.from({ length: size }, (_, line) => line).reduce<number[][]>((sentences, line) => {
    const last = sentences[sentences.length - 1];
    if (last !== undefined && random() < 0.4) last.push(line);
    else sentences.push([line]);
    return sentences;
  }, []);

const randomMarks = (random: () => number, size: number, oldSize: number): LineMark[] =>
  Array.from({ length: size }, (_, line) => ({
    label: `L${randomInt(random, 0, Math.max(1, Math.floor(size / 2)))}`,
    digest: `d${line}`,
    leansOn:
      random() < 0.2
        ? undefined
        : Array.from({ length: randomInt(random, 0, 2) }, () =>
            Array.from({ length: randomInt(random, 0, 2) }, () => randomSpan(random, oldSize)),
          ),
  }));

// Lines kept in order: each old line pairs with a later new line than the one before it, or none.
const randomPairs = (random: () => number, oldSize: number, size: number): Map<number, number> => {
  const pairs = new Map<number, number>();
  Array.from({ length: oldSize }).reduce<number>((next, _, old) => {
    const at = next + randomInt(random, 0, 1);
    if (at >= size || random() < 0.15) return next;
    pairs.set(old, at);
    return at + 1;
  }, 0);
  return pairs;
};

const randomLines = (random: () => number): Spreadable => {
  const oldSize = randomInt(random, 1, MOST_LINES);
  const size = randomInt(random, 1, MOST_LINES);
  const oldToNew = randomPairs(random, oldSize, size);
  const newToOld = new Map([...oldToNew].map(([old, next]) => [next, old]));
  const current = randomMarks(random, size, size);
  const unpaired = current.flatMap((_, line) => (newToOld.has(line) ? [] : [line]));
  return {
    lines: { old: randomMarks(random, oldSize, oldSize), current },
    oldToNew,
    newToOld,
    redo: new RedoLines(unpaired.filter(() => random() < 0.6)),
    dependencies: current.map((mark) => (mark.leansOn ?? []).flat()),
    sentences: { old: randomSentences(random, oldSize), current: randomSentences(random, size) },
  };
};

const sorted = (lines: Iterable<number>): number[] => [...lines].sort((a, b) => a - b);

const describedAs = (lines: Spreadable, start: ReadonlySet<number>): string =>
  JSON.stringify({
    lines: lines.lines,
    pairs: [...lines.oldToNew],
    start: [...start],
    sentences: lines.sentences,
  });

describe(`spreadOverLines over generated pairings (seed ${seed})`, () => {
  it("reads again exactly the lines the rules reach, pass by pass", () => {
    const random = createRandom(seed);
    Array.from({ length: RUNS }).forEach(() => {
      const lines = randomLines(random);
      const start = new Set(lines.redo);
      spreadOverLines(lines);
      assert.deepEqual(
        sorted(lines.redo),
        sorted(spreadByPasses(lines, start)),
        describedAs(lines, start),
      );
    });
  });

  it("goes on from what it reached when more lines join between calls", () => {
    const random = createRandom(seed);
    Array.from({ length: RUNS }).forEach(() => {
      const lines = randomLines(random);
      spreadOverLines(lines);
      const more = randomInt(random, 0, lines.lines.current.length - 1);
      const start = new Set([...lines.redo, more]);
      lines.redo.add(more);
      spreadOverLines(lines);
      assert.deepEqual(sorted(lines.redo), sorted(spreadByPasses(lines, start)));
    });
  });
});

const mark = (label: string, leansOn?: Span[][]): LineMark => ({ label, digest: label, leansOn });

// Line 0 points at line 1; one old line is gone right after what it points at.
const pointingPastGone = (oldCount: number, pairs: [number, number][]): Spreadable => {
  const current = [mark("a", [[{ from: 1, to: 1 }]]), mark("b"), mark("c")].slice(0, pairs.length);
  const old = Array.from({ length: oldCount }, (_, index) => mark(`old${index}`));
  return {
    lines: { old, current },
    oldToNew: new Map(pairs),
    newToOld: new Map(pairs.map(([before, now]) => [now, before])),
    redo: new RedoLines(),
    dependencies: current.map((each) => (each.leansOn ?? []).flat()),
    sentences: {
      old: old.map((_, index) => [index]),
      current: current.map((_, index) => [index]),
    },
  };
};

describe("a span whose next line is gone", () => {
  it("is read again when a line after it was taken out", () => {
    const lines = pointingPastGone(4, [
      [0, 0],
      [1, 1],
      [3, 2],
    ]);
    spreadOverLines(lines);
    assert.deepEqual(sorted(lines.redo), [0, 1]);
  });

  it("is read again when the last line after it was taken out", () => {
    const lines = pointingPastGone(3, [
      [0, 0],
      [1, 1],
    ]);
    spreadOverLines(lines);
    assert.deepEqual(sorted(lines.redo), [0, 1]);
  });

  it("stays when nothing around it moved", () => {
    const lines = pointingPastGone(3, [
      [0, 0],
      [1, 1],
      [2, 2],
    ]);
    spreadOverLines(lines);
    assert.deepEqual(sorted(lines.redo), []);
  });
});

describe(`sameLines (seed ${seed})`, () => {
  it("agrees with mapping the saved span line by line", () => {
    const random = createRandom(seed);
    Array.from({ length: RUNS }).forEach(() => {
      const lines = randomLines(random);
      const before = randomSpan(random, lines.lines.old.length);
      const now = randomSpan(random, lines.lines.current.length);
      const last = lines.lines.old.length - 1;
      const moved = linesIn({ from: before.from, to: Math.min(before.to, last) }).map((old) =>
        lines.oldToNew.get(old),
      );
      const naive =
        moved.length === linesIn(now).length && moved.every((next, at) => next === now.from + at);
      assert.equal(sameLines(lines, before, now), naive);
    });
  });
});

const savedFor = (text: string): SavedWork => {
  const articles = splitArticles(text);
  return {
    lines: lineMarks(articles),
    answers: articles.map((article, index) => ({
      questionId: `q${index}`,
      articles: [article.label],
      question: "？",
      answer: "はい",
    })),
    formalization: { entity: "社員", predicates: [], rules: [], assumptions: [], limitations: [] },
  };
};

const CHAIN = 4000;
const BUDGET_MS = 8000;

describe("spreading along a long chain", () => {
  it("sends a change back along every 次条 before it in one go", () => {
    const body = Array.from({ length: CHAIN }, (_, index) => `第${index + 2}条 次条による。`);
    const before = ["第1条 甲。", ...body, `第${CHAIN + 2}条 乙。`].join("\n");
    const after = ["第1条 甲。", ...body, `第${CHAIN + 2}条 丙。`].join("\n");
    const saved = savedFor(before);
    const started = performance.now();
    const result = carryOver(saved, splitArticles(after));
    const elapsed = performance.now() - started;
    assert.ok(result.ok);
    assert.equal(result.carried.redo.length, CHAIN + 1);
    assert.ok(elapsed < BUDGET_MS, `${Math.round(elapsed)}ms`);
  });
});

const LONG_SENTENCE = 40000;

describe("spreading through one long sentence", () => {
  it("sends a sentence back once, not once for each of its lines", () => {
    const lines = Array.from({ length: LONG_SENTENCE }, (_, line) => line);
    const marks = lines.map((line) => mark(`L${line}`));
    const spreadable: Spreadable = {
      lines: { old: marks, current: marks },
      oldToNew: new Map(lines.map((line) => [line, line])),
      newToOld: new Map(lines.map((line) => [line, line])),
      redo: new RedoLines([0]),
      dependencies: lines.map(() => []),
      sentences: { old: [lines], current: [lines] },
    };
    const started = performance.now();
    spreadOverLines(spreadable);
    const elapsed = performance.now() - started;
    assert.equal(spreadable.redo.size, LONG_SENTENCE);
    assert.ok(elapsed < BUDGET_MS, `${Math.round(elapsed)}ms`);
  });
});
