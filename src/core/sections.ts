import { renderedLine, type Article } from "./articles.js";
import type { Candidate } from "./detect.js";
import type { DocumentKind } from "./documentKind.js";
import type { SectionPosition } from "./prompts.js";

// The language model is asked for at most MAX_QUESTIONS questions at a time, so a long document
// read in one request loses the ambiguities near its end; a section of this size keeps it short.
export const SECTION_CHARS = 4000;

const lengthOf = (article: Article): number => Array.from(renderedLine(article)).length;

type Packing = { sections: Article[][]; lastLength: number };

// Appends in place, so packing stays linear in the number of lines however many sections there are.
const pack =
  (budget_chars: number) =>
  (packing: Packing, article: Article): Packing => {
    const length = lengthOf(article);
    const last = packing.sections.at(-1);
    if (last === undefined || (last.length > 0 && packing.lastLength + length > budget_chars)) {
      packing.sections.push([article]);
      return { sections: packing.sections, lastLength: length };
    }
    last.push(article);
    return { sections: packing.sections, lastLength: packing.lastLength + length };
  };

// Sections break only between lines, so a line longer than the budget is a section of its own.
// There is always one section, so a short or empty document is read exactly as before.
export const splitSections = (
  articles: readonly Article[],
  budget_chars: number = SECTION_CHARS,
): Article[][] => articles.reduce(pack(budget_chars), { sections: [[]], lastLength: 0 }).sections;

// Each line's candidates go with that line's section, so every one is asked about once, and a
// second line with the same label (two 第1条) keeps its own.
export const candidatesBySection = (
  candidatesByArticle: readonly Candidate[][],
  sections: readonly Article[][],
): Candidate[][] => {
  const starts = sections.reduce<number[]>(
    (offsets, section) => {
      offsets.push((offsets.at(-1) ?? 0) + section.length);
      return offsets;
    },
    [0],
  );
  return sections.map((section, index) =>
    candidatesByArticle.slice(starts[index], (starts[index] ?? 0) + section.length).flat(),
  );
};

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

// How a section is named to the person: where it sits, and the first and last line it holds.
export const sectionName = (task: SectionTask): string => {
  const { index, total } = task.position;
  const first = task.articles[0]?.label ?? "";
  const last = task.articles.at(-1)?.label ?? "";
  return `区切り ${index + 1}/${total}（${first === last ? first : `${first}〜${last}`}）`;
};
