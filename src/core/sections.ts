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

// Each line's candidates go with that line's section, so every one is asked about once, and a
// second line with the same label (two 第1条) keeps its own.
export const candidatesBySection = (
  candidatesByArticle: readonly Candidate[][],
  sections: readonly Article[][],
): Candidate[][] =>
  sections.reduce<{ start: number; groups: Candidate[][] }>(
    ({ start, groups }, section) => ({
      start: start + section.length,
      groups: [...groups, candidatesByArticle.slice(start, start + section.length).flat()],
    }),
    { start: 0, groups: [] },
  ).groups;

export type SectionTask = {
  articles: Article[];
  candidates: Candidate[];
  kind: DocumentKind;
  position: SectionPosition;
};

export const sectionTasks = (
  articles: readonly Article[],
  candidatesByArticle: readonly Candidate[][],
  kind: DocumentKind,
): SectionTask[] => {
  const sections = splitSections(articles);
  const assigned = candidatesBySection(candidatesByArticle, sections);
  return sections.map((section, index) => ({
    articles: section,
    candidates: assigned[index] ?? [],
    kind,
    position: { index, total: sections.length },
  }));
};
