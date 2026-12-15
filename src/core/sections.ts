import { renderedLine, type Article } from "./articles.js";
import type { Candidate } from "./detect.js";
import type { DocumentKind } from "./documentKind.js";
import type { SectionPosition } from "./prompts.js";

// The language model is asked for at most MAX_QUESTIONS questions at a time, so a long document
// read in one request loses the ambiguities near its end; a section of this size keeps it short.
export const SECTION_CHARS = 4000;

const lengthOf = (article: Article): number => Array.from(renderedLine(article)).length;

const sectionLength = (section: readonly Article[]): number =>
  section.reduce((total, article) => total + lengthOf(article), 0);

// Sections break only between lines, so a line longer than the budget is a section of its own.
// There is always one section, so a short or empty document is read exactly as before.
export const splitSections = (
  articles: readonly Article[],
  budget_chars: number = SECTION_CHARS,
): Article[][] =>
  articles.reduce<Article[][]>(
    (sections, article) => {
      const last = sections.at(-1) ?? [];
      if (last.length > 0 && sectionLength(last) + lengthOf(article) > budget_chars)
        return [...sections, [article]];
      return [...sections.slice(0, -1), [...last, article]];
    },
    [[]],
  );

const sectionOf = (candidate: Candidate, sections: readonly Article[][]): number => {
  const first = candidate.articles[0];
  const index = sections.findIndex((section) => section.some((article) => article.label === first));
  return Math.max(index, 0);
};

// Each candidate goes to the section holding its first article, so every one is asked about once.
export const candidatesBySection = (
  candidates: readonly Candidate[],
  sections: readonly Article[][],
): Candidate[][] =>
  sections.map((__section, index) =>
    candidates.filter((candidate) => sectionOf(candidate, sections) === index),
  );

export type SectionTask = {
  articles: Article[];
  candidates: Candidate[];
  kind: DocumentKind;
  position: SectionPosition;
};

export const sectionTasks = (
  articles: readonly Article[],
  candidates: readonly Candidate[],
  kind: DocumentKind,
): SectionTask[] => {
  const sections = splitSections(articles);
  const assigned = candidatesBySection(candidates, sections);
  return sections.map((section, index) => ({
    articles: section,
    candidates: assigned[index] ?? [],
    kind,
    position: { index, total: sections.length },
  }));
};
