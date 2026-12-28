import type { Article } from "./articles.js";
import type { ArticleSplit } from "./readingSplits.js";
import { answersForSections } from "./prompts.js";
import type { Answer } from "./state.js";

const SPLIT_ENDING = "式に直すたびに読み方が分かれました。どの読み方が合っていますか？";

// Where in the whole document each number is written, made once per run and shared by sections.
type Occurrences = ReadonlyMap<string, readonly number[]>;

// One section of the document: its lines, and where its first line sits in the whole document.
export type SectionAt = { articles: Article[]; occurrences: Occurrences; offset: number };

const occurrencesOf = (document: readonly Article[]): Occurrences => {
  const found = new Map<string, number[]>();
  document.forEach((article, index) => {
    const seen = found.get(article.label);
    if (seen === undefined) found.set(article.label, [index]);
    else seen.push(index);
  });
  return found;
};

const offsetsOf = (sections: readonly Article[][]): number[] => {
  const offsets: number[] = [];
  sections.reduce((start, section) => {
    offsets.push(start);
    return start + section.length;
  }, 0);
  return offsets;
};

export const sectionsAt = (sections: Article[][]): SectionAt[] => {
  const occurrences = occurrencesOf(sections.flat());
  const offsets = offsetsOf(sections);
  return sections.map((articles, index) => ({
    articles,
    occurrences,
    offset: offsets[index] ?? 0,
  }));
};

export const wholeSection = (articles: Article[]): SectionAt => ({
  articles,
  occurrences: occurrencesOf(articles),
  offset: 0,
});

// The same 「（2つ目の第1条）」 the dictionary questions use, counted over the whole document.
const occurrenceNote = (section: SectionAt, index: number): string => {
  const label = section.articles[index]?.label;
  if (label === undefined) return "";
  const same = section.occurrences.get(label) ?? [];
  return same.length > 1 ? `（${same.indexOf(section.offset + index) + 1}つ目の${label}）` : "";
};

export type SplitWhere = { note: string; quoted: string | null };

// Kept the same each time, so a later comparison of the same line replaces its earlier answer.
export const splitQuestionText = (article: string, note = ""): string =>
  `${article}${note}は、${SPLIT_ENDING}`;

// A number the section does not have names no line, so nothing is quoted.
export const splitWhere = (split: ArticleSplit, section: SectionAt): SplitWhere =>
  split.place.kind === "line"
    ? {
        note: occurrenceNote(section, split.place.index),
        quoted: section.articles[split.place.index]?.text ?? null,
      }
    : { note: "", quoted: null };

const NOTE = /（([0-9]+)つ目の([^）]+)）/gu;

// Only a question exactly as a comparison writes it, about its one number, is a comparison's
// answer; any other question, however alike, is routed as answers always were.
export const isSplitAnswer = (answer: Answer): boolean => {
  const [article, ...others] = answer.articles;
  if (article === undefined || others.length > 0) return false;
  const notes = [...answer.question.matchAll(NOTE)];
  if (!notes.every(([, , label]) => label === article)) return false;
  const note = notes.map(([whole]) => whole).join("");
  return answer.question === splitQuestionText(article, note);
};

type Noted = { note: string; at: number | undefined };

const notedLines = (occurrences: Occurrences, question: string): Noted[] =>
  [...question.matchAll(NOTE)].map(([note, nth, label = ""]) => ({
    note,
    at: occurrences.get(label)?.[Number(nth) - 1],
  }));

// A comparison's answer whose notes name no line of the document any more has no place to go.
const unplaced = (occurrences: Occurrences, answer: Answer): boolean => {
  const noted = notedLines(occurrences, answer.question);
  return noted.length > 0 && noted.every(({ at }) => at === undefined);
};

// Every section shares one occurrence index, so the first one's covers the whole document.
export const unplacedAnswers = (sections: readonly SectionAt[], answers: Answer[]): Answer[] => {
  const occurrences = sections[0]?.occurrences;
  if (occurrences === undefined) return [];
  return answers.filter((answer) => isSplitAnswer(answer) && unplaced(occurrences, answer));
};

export const unplacedLine = (answers: readonly Answer[]): string =>
  `読み比べの答えのうち、${answers.map((answer) => answer.articles.join("・")).join("、")}についての答えは、指している行が今の文章にないので、言語モデルに送りません。`;

const inSection = (section: SectionAt, at: number | undefined): boolean =>
  at !== undefined && at >= section.offset && at < section.offset + section.articles.length;

// The note counts over the whole document, which a section's request does not show, so the copy
// sent also says which of the section's lines it is.
const localQuestion = (section: SectionAt, question: string): string =>
  notedLines(section.occurrences, question).reduce(
    (text, { note, at }) =>
      at === undefined || !inSection(section, at)
        ? text
        : text.replace(
            note,
            `${note.slice(0, -1)}、この区切りの条文の${at - section.offset + 1}行目）`,
          ),
    question,
  );

const belongs = (section: SectionAt, answer: Answer): boolean => {
  if (!isSplitAnswer(answer)) return true;
  const noted = notedLines(section.occurrences, answer.question);
  return noted.length === 0 || noted.some(({ at }) => inSection(section, at));
};

// The copy a section's request carries: its comparison answers name the section's own line.
export const sentAnswers = (section: SectionAt, answers: readonly Answer[]): Answer[] =>
  answers
    .filter((answer) => belongs(section, answer))
    .map((answer) =>
      isSplitAnswer(answer)
        ? { ...answer, question: localQuestion(section, answer.question) }
        : answer,
    );

// A comparison's answer about one of several same-numbered lines goes only to that line's section;
// every other answer goes where answersForSections sends it.
export const sectionAnswers = (sections: readonly SectionAt[], answers: Answer[]): Answer[][] => {
  const routed = answersForSections(
    sections.map((section) => section.articles),
    answers,
  );
  return sections.map((section, index) =>
    (routed[index] ?? []).filter((answer) => belongs(section, answer)),
  );
};
