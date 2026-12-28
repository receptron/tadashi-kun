import type { Article } from "./articles.js";
import type { ArticleSplit } from "./readingSplits.js";
import { answersForSections } from "./prompts.js";
import type { Answer } from "./state.js";

const SPLIT_ENDING = "式に直すたびに読み方が分かれました。どの読み方が合っていますか？";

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

// Kept the same each time, so a later comparison of the same line replaces its earlier answer.
export const splitQuestionText = (
  article: string,
  where: Pick<SplitWhere, "note" | "grouped"> = { note: "", grouped: false },
): string =>
  where.grouped
    ? `${article}${where.note}は、どの行の式か決められないので、まとめて比べました。${SPLIT_ENDING}`
    : `${article}${where.note}は、${SPLIT_ENDING}`;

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

// Only a question exactly as a comparison writes it, about its one number, is a comparison's
// answer; any other question, however alike, is routed as answers always were.
export const isSplitAnswer = (answer: Answer): boolean => {
  const [article, ...others] = answer.articles;
  if (article === undefined || others.length > 0) return false;
  const notes = [...answer.question.matchAll(NOTE)];
  if (!notes.every(([, , label]) => label === article)) return false;
  const note = notes.map(([whole]) => whole).join("");
  return [false, true].some(
    (grouped) => answer.question === splitQuestionText(article, { note, grouped }),
  );
};

type Noted = { note: string; at: number | undefined };

const notedLines = (document: readonly Article[], question: string): Noted[] =>
  [...question.matchAll(NOTE)].map(([note, nth, label]) => ({
    note,
    at: document.flatMap((article, index) => (article.label === label ? [index] : []))[
      Number(nth) - 1
    ],
  }));

// A comparison's answer whose notes name no line of the document any more has no place to go.
const unplaced = (document: readonly Article[], answer: Answer): boolean => {
  if (!isSplitAnswer(answer)) return false;
  const noted = notedLines(document, answer.question);
  return noted.length > 0 && noted.every(({ at }) => at === undefined);
};

export const unplacedAnswers = (sections: Article[][], answers: Answer[]): Answer[] =>
  answers.filter((answer) => unplaced(sections.flat(), answer));

export const unplacedLine = (answers: readonly Answer[]): string =>
  `読み比べの答えのうち、${answers.map((answer) => answer.articles.join("・")).join("、")}についての答えは、指している行が今の文章にないので、言語モデルに送りません。`;

const inSection = (section: SectionAt, at: number | undefined): boolean =>
  at !== undefined && at >= section.offset && at < section.offset + section.articles.length;

// The note counts over the whole document, which a section's request does not show, so the copy
// sent also says which of the section's lines it is.
const localQuestion = (section: SectionAt, question: string): string =>
  notedLines(section.document, question).reduce(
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
  const noted = notedLines(section.document, answer.question);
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

export const sectionsAt = (sections: Article[][]): SectionAt[] => {
  const document = sections.flat();
  return sections.map((articles, index) => ({
    articles,
    document,
    offset: sections.slice(0, index).reduce((sum, section) => sum + section.length, 0),
  }));
};

// A comparison's answer about one of several same-numbered lines goes only to that line's section;
// every other answer goes where answersForSections sends it.
export const sectionAnswers = (sections: Article[][], answers: Answer[]): Answer[][] => {
  const routed = answersForSections(sections, answers);
  return sectionsAt(sections).map((section, index) =>
    (routed[index] ?? []).filter((answer) => belongs(section, answer)),
  );
};
