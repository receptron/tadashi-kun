import type { Article } from "./articles.js";
import type { ArticleSplit } from "./readingSplits.js";
import { answersForSections } from "./prompts.js";
import type { Answer } from "./state.js";

export const SPLIT_ENDING = "式に直すたびに読み方が分かれました。どの読み方が合っていますか？";

export const isSplitAnswer = (answer: Answer): boolean => answer.question.endsWith(SPLIT_ENDING);

// One section of the document: its lines, and where its first line sits in the whole document.
export type SectionAt = {
  articles: readonly Article[];
  document: readonly Article[];
  offset: number;
};

// The same 「（2つ目の第1条）」 the dictionary questions use, counted over the whole document.
const occurrenceNote = (document: readonly Article[], at: number): string => {
  const label = document[at]?.label;
  if (label === undefined) return "";
  const same = document.flatMap((article, index) => (article.label === label ? [index] : []));
  return same.length > 1 ? `（${same.indexOf(at) + 1}つ目の${label}）` : "";
};

export type SplitWhere = { note: string; quoted: string | null; grouped: boolean };

// Lines that share a number and that no rule pins down are named together and none is quoted.
export const splitWhere = (split: ArticleSplit, section: SectionAt): SplitWhere => {
  const { place } = split;
  if (place.kind === "line")
    return {
      note: occurrenceNote(section.document, section.offset + place.index),
      quoted: section.articles[place.index]?.text ?? null,
      grouped: false,
    };
  const notes = section.articles.flatMap((article, index) =>
    article.label === split.article
      ? [occurrenceNote(section.document, section.offset + index)]
      : [],
  );
  return { note: notes.join(""), quoted: null, grouped: place.kind === "grouped" };
};

const NOTE = /（([0-9]+)つ目の([^）]+)）/gu;

// The lines a question names, as its 「（2つ目の第1条）」 notes.
export const notesOf = (question: string): string[] =>
  [...question.matchAll(NOTE)].map(([note]) => note);

// The document positions a question's notes name, or null when none names a line still there.
const notedPositions = (document: readonly Article[], question: string): number[] | null => {
  const notes = [...question.matchAll(NOTE)];
  if (notes.length === 0) return null;
  const positions = notes.flatMap(([, nth, label]) => {
    const same = document.flatMap((article, index) => (article.label === label ? [index] : []));
    const at = same[Number(nth) - 1];
    return at === undefined ? [] : [at];
  });
  return positions.length === 0 ? null : positions;
};

// A comparison's answer about one of several same-numbered lines goes only to that line's section;
// every other answer goes where answersForSections sends it.
export const sectionAnswers = (sections: Article[][], answers: Answer[]): Answer[][] => {
  const routed = answersForSections(sections, answers);
  const document = sections.flat();
  const starts = sections.map((__section, index) =>
    sections.slice(0, index).reduce((sum, section) => sum + section.length, 0),
  );
  return routed.map((answers, index) => {
    const start = starts[index] ?? 0;
    const end = start + (sections[index]?.length ?? 0);
    return answers.filter((answer) => {
      if (!isSplitAnswer(answer)) return true;
      const positions = notedPositions(document, answer.question);
      return positions === null || positions.some((at) => at >= start && at < end);
    });
  });
};
