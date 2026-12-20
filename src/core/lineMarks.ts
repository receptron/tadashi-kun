import type { Article } from "./articles.js";
import { shortDigest } from "./sourceChange.js";
import type { LineMark } from "./state.js";

// Any word that can define, name or scope a term marks the line. The list is broad on purpose: a
// change near one is read whole, and some safe edits are refused rather than one definition missed.
const DEFINING_WORD = /とは|いう|いいます|以下|同じ|定義|称する|指す/;
const SENTENCE_END = /。[）)」』]*$/;

export const isDefinition = (text: string): boolean => DEFINING_WORD.test(text);

export const endsSentence = (text: string): boolean => SENTENCE_END.test(text.trim());

export const lineDigest = (text: string): string => shortDigest(text.trim());

const DEFINES: Pick<LineMark, "defines"> = { defines: true };
const CONTINUES: Pick<LineMark, "continues"> = { continues: true };

export const lineMarks = (articles: readonly Article[]): LineMark[] =>
  articles.map((article) => ({
    label: article.label,
    digest: lineDigest(article.text),
    ...(isDefinition(article.text) ? DEFINES : {}),
    ...(endsSentence(article.text) ? {} : CONTINUES),
  }));
