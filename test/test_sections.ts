import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderedLine, type Article } from "../src/core/articles.js";
import type { Candidate } from "../src/core/detect.js";
import { candidatesBySection, SECTION_CHARS, splitSections } from "../src/core/sections.js";
import { createRandom, seedFromEnv } from "./helpers.js";

const seed = seedFromEnv();
const RUNS = 300;
const MAX_LINES = 40;
const MAX_LINE_CHARS = 120;
const BUDGET_CHARS = 200;

const lengthOf = (article: Article): number => Array.from(renderedLine(article)).length;

const randomArticles = (random: () => number): Article[] =>
  Array.from({ length: Math.floor(random() * MAX_LINES) }, (__, index) => ({
    label: `${index + 1}行目`,
    text: "あ".repeat(1 + Math.floor(random() * MAX_LINE_CHARS)),
  }));

const candidateFor = (articles: string[]): Candidate => ({
  articles,
  kind: "missing_subject",
  excerpt: "",
  question: articles.join("・"),
  options: [],
  reason: "",
});

describe(`splitSections (seed ${seed})`, () => {
  it("keeps every line once, in order, and goes over the budget only with a single line", () => {
    const random = createRandom(seed);
    Array.from({ length: RUNS }).forEach(() => {
      const articles = randomArticles(random);
      const sections = splitSections(articles, BUDGET_CHARS);
      assert.deepEqual(sections.flat(), articles);
      sections.forEach((section) => {
        const total = section.reduce((sum, article) => sum + lengthOf(article), 0);
        assert.ok(total <= BUDGET_CHARS || section.length === 1, JSON.stringify(section));
      });
      sections.slice(0, -1).forEach((section, index) => {
        const total = section.reduce((sum, article) => sum + lengthOf(article), 0);
        const next = sections[index + 1]?.[0];
        assert.ok(next !== undefined && total + lengthOf(next) > BUDGET_CHARS);
      });
    });
  });

  it("returns one section for a short or empty document", () => {
    assert.deepEqual(splitSections([]), [[]]);
    const short = [{ label: "第1条", text: "申請する。" }];
    assert.deepEqual(splitSections(short), [short]);
  });

  it("cuts at the default budget", () => {
    const line = { label: "1行目", text: "あ".repeat(SECTION_CHARS) };
    assert.equal(splitSections([line, line]).length, 2);
    const half = { label: "1行目", text: "あ".repeat(SECTION_CHARS / 2 - 10) };
    assert.equal(splitSections([half, half]).length, 1);
  });
});

describe(`candidatesBySection (seed ${seed})`, () => {
  it("puts every line's candidates, in order, in the section holding that line", () => {
    const random = createRandom(seed);
    Array.from({ length: RUNS }).forEach(() => {
      const articles = randomArticles(random);
      const sections = splitSections(articles, BUDGET_CHARS);
      const byArticle = articles.map((article) =>
        Array.from({ length: Math.floor(random() * 3) }, (__, n) =>
          candidateFor([article.label, String(n)]),
        ),
      );
      const assigned = candidatesBySection(byArticle, sections);
      assert.equal(assigned.length, sections.length);
      assert.deepEqual(assigned.flat(), byArticle.flat());
      sections.forEach((section, index) =>
        assert.deepEqual(
          assigned[index],
          byArticle
            .filter((__, line) => section.some((article) => article === articles[line]))
            .flat(),
        ),
      );
    });
  });

  it("keeps a repeated label's candidates with their own line", () => {
    const first = { label: "第1条", text: "a" };
    const second = { label: "第1条", text: "b" };
    const fromSecond = candidateFor(["第1条", "2つ目"]);
    assert.deepEqual(candidatesBySection([[], [fromSecond]], [[first], [second]]), [
      [],
      [fromSecond],
    ]);
  });
});
