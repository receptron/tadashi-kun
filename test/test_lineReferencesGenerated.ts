import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { lineDependencies, type Span } from "../src/core/lineDependencies.js";
import { createRandom, seedFromEnv } from "./helpers.js";

// A document built from a model that knows what each reference means, as ids of the model's lines.
// `home` is the ids of the lines of the article the line sits in.
type ModelLine = { id: number; text: string; targets: number[] | null; home: number[] };
type Article = { label: string; lines: ModelLine[]; paragraphs: ModelLine[][] };

const SEED = seedFromEnv();
const DOCUMENTS = 400;
const MAX_ARTICLES = 5;

const pickFrom = <T>(random: () => number, items: readonly T[]): T | undefined =>
  items[Math.floor(random() * items.length)];

const counter = (): (() => number) => {
  const state = { next: 0 };
  return () => state.next++;
};

// Plain numbers run 第1条, 第2条, … with no gap and no branch article.
type Numbers = "plain" | "mixed";

const labelsOf = (random: () => number, count: number, numbers: Numbers): string[] =>
  Array.from({ length: count }).reduce((labels: string[]) => {
    const last = labels.at(-1);
    const number = last === undefined ? 1 : Number(/第(\d+)条/.exec(last)?.[1] ?? 0) + 1;
    const mixed = numbers === "mixed";
    const gap = mixed && random() < 0.2 ? 1 : 0;
    const branch = mixed && last !== undefined && random() < 0.2;
    return [...labels, branch ? `${last.replace(/の\d+$/, "")}の2` : `第${number + gap}条`];
  }, []);

const articleOf = (label: string, nextId: () => number, random: () => number): Article => {
  const head: ModelLine = { id: nextId(), text: `${label} 支給する。`, targets: null, home: [] };
  const items =
    random() < 0.5
      ? [1, 2].map((n) => ({
          id: nextId(),
          text: `${"①②"[n - 1]} 社員${n}。`,
          targets: null,
          home: [],
        }))
      : [];
  const second: ModelLine[] =
    random() < 0.5 ? [{ id: nextId(), text: "２ 精算する。", targets: null, home: [] }] : [];
  const title: ModelLine[] =
    random() < 0.3 ? [{ id: nextId(), text: "（目的）", targets: null, home: [] }] : [];
  const paragraphs = [[head, ...items], ...(second.length > 0 ? [second] : [])];
  const lines = [head, ...items, ...second, ...title];
  lines.forEach((line) => line.home.push(...lines.map((each) => each.id)));
  return { label, lines, paragraphs };
};

const ids = (lines: readonly ModelLine[]): number[] => lines.map((each) => each.id);

// One reference put on a line, with the model lines it truly points at.
const refer = (random: () => number, all: Article[][], section: Article[], at: number) => {
  const article = section[at];
  const paragraph = article?.paragraphs[1];
  const choices: { words: string; targets: number[] }[] = [
    ...(at > 0 ? [{ words: "前条の場合", targets: ids(section[at - 1]?.lines ?? []) }] : []),
    ...(at > 1
      ? [
          {
            words: "前二条の場合",
            targets: ids([...(section[at - 1]?.lines ?? []), ...(section[at - 2]?.lines ?? [])]),
          },
        ]
      : []),
    ...(at + 1 < section.length
      ? [{ words: "次条の場合", targets: ids(section[at + 1]?.lines ?? []) }]
      : []),
    ...(paragraph === undefined
      ? []
      : [{ words: "前項の場合", targets: ids(article?.paragraphs[0] ?? []) }]),
  ];
  const other = pickFrom(random, all.flat());
  if (other !== undefined) {
    const named = all.flat().filter((each) => each.label === other.label);
    choices.push({
      words: `${other.label}の場合`,
      targets: ids(named.flatMap((each) => each.lines)),
    });
  }
  return { choice: pickFrom(random, choices), line: paragraph?.[0] ?? article?.lines[0] };
};

const modelDocument = (random: () => number, numbers: Numbers = "mixed"): ModelLine[] => {
  const nextId = counter();
  const sections = (random() < 0.4 ? [0, 1] : [0]).map(() =>
    labelsOf(random, 1 + Math.floor(random() * MAX_ARTICLES), numbers).map((label) =>
      articleOf(label, nextId, random),
    ),
  );
  sections.forEach((section) =>
    section.forEach((__, at) => {
      if (random() < 0.5) return;
      const { choice, line } = refer(random, sections, section, at);
      if (choice === undefined || line === undefined) return;
      line.text = line.text.replace(/。$/, `、${choice.words}は除く。`);
      line.targets = choice.targets;
    }),
  );
  return sections.flatMap((section, index) => [
    ...(index > 0 ? [{ id: nextId(), text: "附則", targets: null, home: [] }] : []),
    ...section.flatMap((article) => article.lines),
  ]);
};

type Written = { text: string; id: number };

// A line may be wrapped before its reference word, or have the word cut by a line break.
const writeOut = (random: () => number, lines: readonly ModelLine[], perturb: boolean): Written[] =>
  lines.flatMap((line) => {
    const at = line.text.indexOf("、");
    if (!perturb || line.targets === null || at < 0 || random() < 0.5)
      return [{ text: line.text, id: line.id }];
    const rest = line.text.slice(at + 1);
    const cut = random() < 0.5 ? 1 : 0;
    return [
      { text: line.text.slice(0, at + 1 + cut), id: line.id },
      { text: rest.slice(cut), id: line.id },
    ];
  });

const uncovered = (model: readonly ModelLine[], written: readonly Written[]): string[] => {
  const dependencies = lineDependencies(splitArticles(written.map((each) => each.text).join("\n")));
  const covers = (spans: Span[], index: number): boolean =>
    spans.some((span) => span.from <= index && index <= span.to);
  return model.flatMap((line) => {
    if (line.targets === null) return [];
    const own = written.flatMap((each, index) => (each.id === line.id ? [index] : []));
    const spans = own.flatMap((index) => dependencies[index] ?? []);
    const targets = written.flatMap((each, index) =>
      line.targets?.includes(each.id) ? [index] : [],
    );
    return targets
      .filter((index) => !own.includes(index) && !covers(spans, index))
      .map((index) => `${line.text} → ${written[index]?.text}`);
  });
};

describe(`lineDependencies on generated documents (seed ${SEED})`, () => {
  it("names every line a reference truly points at, however the lines are wrapped", () => {
    const random = createRandom(SEED);
    Array.from({ length: DOCUMENTS }).forEach((__, round) => {
      const model = modelDocument(random);
      const written = writeOut(random, model, round % 2 === 1);
      const missed = uncovered(model, written);
      assert.deepEqual(
        missed,
        [],
        `seed ${SEED}, document ${round}:\n${written.map((each) => each.text).join("\n")}`,
      );
    });
  });

  it("names only true targets, the line's own article, or the line before when nothing is doubtful", () => {
    const random = createRandom(SEED);
    Array.from({ length: DOCUMENTS }).forEach((__, round) => {
      const model = modelDocument(random, "plain");
      const text = model.map((line) => line.text);
      const dependencies = lineDependencies(splitArticles(text.join("\n")));
      const strays = model.flatMap((line, index) => {
        const allowed = new Set([...(line.targets ?? []), ...line.home, model[index - 1]?.id]);
        const named = (dependencies[index] ?? []).flatMap((span) =>
          Array.from({ length: span.to - span.from + 1 }, (_, offset) => span.from + offset),
        );
        return named
          .filter((at) => !allowed.has(model[at]?.id))
          .map((at) => `${line.text} → ${text[at]}`);
      });
      assert.deepEqual(strays, [], `seed ${SEED}, document ${round}:\n${text.join("\n")}`);
    });
  });
});
