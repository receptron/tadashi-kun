import type { Article } from "./articles.js";
import { articleNumber } from "./articleNumber.js";
import { PAIRED_CLOSERS, PAIRED_OPENERS } from "./brackets.js";

// A line that opens an article (第3条, 第3条の2), with the part of the line after the number.
export type Head = {
  line: number;
  section: number;
  label: string;
  number: number;
  branch: number | null;
  rest: string;
  // Plainly a head, not a wrapped line that starts with a mention.
  plain: boolean;
};

export type Structure = {
  heads: Head[];
  // The head each line belongs to (an index into heads), or null before the first head of a section.
  headOf: (number | null)[];
  sectionOf: number[];
};

const NUMBER = "[0-9０-９〇一二三四五六七八九十百千]+";
const SPACE = "[\\s\\u3000]*";
const HEAD = new RegExp(`^第${SPACE}(${NUMBER})${SPACE}条(?:${SPACE}の${SPACE}(${NUMBER}))?`);
// 附則 restarts the numbering, so it opens a section of its own.
const SECTION_MARK = /^附[\s\u3000]*則(?:[（(][^）)]*[）)])?$/;
const TITLE = /^(?:（[^（）]*）|\([^()]*\)|【[^【】]*】)$/;

type Parsed = Omit<Head, "line" | "section" | "plain"> & { kanjiBranch: boolean };

// Only a line the reader labelled 第N条 opens an article; an item (① 第1条。) cites one.
const parseHead = (article: Article): Parsed | null => {
  const found = HEAD.exec(article.label);
  if (found === null || found[1] === undefined) return null;
  const number = articleNumber(found[1]);
  const branch = found[2] === undefined ? null : articleNumber(found[2]);
  const label = branch === null ? `第${number}条` : `第${number}条の${branch}`;
  return {
    label,
    number,
    branch,
    kanjiBranch: /^[〇一二三四五六七八九十百千]/u.test(found[2] ?? ""),
    rest: article.text.trim(),
  };
};

// An item (① 附則) names the supplementary provisions; only a line of its own opens them.
export const isSectionMark = (article: Article): boolean =>
  !HEAD.test(article.label) &&
  SECTION_MARK.test((article.line ?? article.text).replace(/[\s\u3000]/g, ""));

export const isTitle = (article: Article): boolean => TITLE.test(article.text.trim());

// What follows the number of a head is its title or the first word of a sentence. Words that follow
// a mention instead (第2条に…, 第2条中…, 第2条第1項…, 第1条の3日以内…) make it a possible wrapped line;
// the line before it is checked too, so a wrapped line has to get past both.
const PARTICLE = /^[のにをはがでとへやもかまよ]/u;
const AFTER_A_MENTION = new RegExp(
  `^(?:第?${SPACE}${NUMBER}${SPACE}[項号]|中|及び|又は|並びに|若しくは|各${SPACE}[項号]|等|以[下上外内前後]|乃至|ないし|から|[、，,・。．」』）)】］〕｝〉》｣―‐～〜-]|本文|ただし書|但書|前段|後段|柱書|括弧書)`,
  "u",
);
const HAN = /^\p{Script=Han}/u;
const COUNTER = /^[日月年時分週人件回円箇ヶケかカ倍割名号項条]/u;
const OPENING = /^[（(【「『]/u;

const continuesLikeAMention = (text: string): boolean => {
  const joined = text.replace(/[\s\u3000]+/gu, "");
  return PARTICLE.test(joined) || AFTER_A_MENTION.test(joined);
};

const OPENS = PAIRED_OPENERS;
const CLOSES = PAIRED_CLOSERS;

// The words after any titles right after the number (第1条（例外（臨時））に), or null when a title
// is left open.
const afterTitles = (rest: string): string | null => {
  const walked = Array.from(rest).reduce(
    (walk: { depth: number; at: number; done: boolean }, character, index) => {
      if (walk.done) return walk;
      if (OPENS.includes(character)) return { ...walk, depth: walk.depth + 1 };
      if (CLOSES.includes(character) && walk.depth > 0) {
        return { ...walk, depth: walk.depth - 1, at: index + 1 };
      }
      if (walk.depth > 0 || /[\s\u3000]/u.test(character)) return walk;
      return { ...walk, done: true };
    },
    { depth: 0, at: 0, done: false },
  );
  return walked.depth > 0 ? null : Array.from(rest).slice(walked.at).join("").trim();
};

// A head with nothing after it (or only a title) is read from the next line's first words.
const startsPlainly = (head: Parsed, next: Article | undefined): boolean => {
  // 第1条（支給）とする。 is a mention with the article's title after it.
  const words = afterTitles(head.rest.trim());
  if (words === null) return false;
  // A bare number between items (① 本規程\n第一条\n② 記録) is a wrapped mention, not an article.
  if (words === "" && next?.line !== undefined) return false;
  // A bare number at the end of the text can only be a wrapped mention or an empty article.
  if (words === "")
    return next !== undefined && startsPlainly({ ...head, rest: next.text }, undefined);
  if (OPENING.test(words)) return true;
  if (head.branch !== null && COUNTER.test(words)) return false;
  // 第1条の一部 reads 一 as a branch; a branch written in kanji runs straight into a kanji word.
  if (head.kanjiBranch && HAN.test(words)) return false;
  return !continuesLikeAMention(words);
};

// The line before a head ends a sentence, a title, or a heading-like noun, never mid-sentence.
const ENDS_PLAINLY = /(?:[。．.）)」』】]|[\p{Script=Han}\p{Script=Katakana}0-9０-９])$/u;

const followsPlainly = (articles: readonly Article[], line: number): boolean => {
  const before = articles[line - 1];
  if (before === undefined) return true;
  const text = before.text.trim();
  // An item ends in a noun as often as not (① 本規程), so a head after one may continue it.
  if (before.line !== undefined && !/[。．]$/u.test(text)) return false;
  return isSectionMark(before) || TITLE.test(text) || ENDS_PLAINLY.test(text);
};

// A head owns its own line; a section mark owns nothing; any other line goes with the line before.
const ownerOf = (structure: Structure, line: number, isHead: boolean, isMark: boolean) => {
  if (isHead) return structure.heads.length - 1;
  return isMark || line === 0 ? null : (structure.headOf[line - 1] ?? null);
};

const step =
  (articles: readonly Article[]) =>
  (structure: Structure, article: Article, line: number): Structure => {
    const previousSection = structure.sectionOf[line - 1] ?? 0;
    const mark = isSectionMark(article);
    const section = mark ? previousSection + 1 : previousSection;
    const parsed = mark ? null : parseHead(article);
    if (parsed !== null) {
      const plain = startsPlainly(parsed, articles[line + 1]) && followsPlainly(articles, line);
      const { label, number, branch, rest } = parsed;
      structure.heads.push({ label, number, branch, rest, line, section, plain });
    }
    structure.headOf.push(ownerOf(structure, line, parsed !== null, mark));
    structure.sectionOf.push(section);
    return structure;
  };

export const articleStructure = (articles: readonly Article[]): Structure =>
  articles.reduce(step(articles), { heads: [], headOf: [], sectionOf: [] });
