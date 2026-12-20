import type { Article } from "./articles.js";
import { shortDigest } from "./sourceChange.js";
import type { LineMark } from "./state.js";

// A definition changes how other lines read, so a change to one is never checked line by line.
const DEFINITION_HEAD = /「[^」]+」\s*とは/;
const DEFINITION_TAIL = /(?:をいう|をいいます)。?$/;

export const isDefinition = (text: string): boolean =>
  DEFINITION_HEAD.test(text) || DEFINITION_TAIL.test(text.trim());

export const lineDigest = (text: string): string => shortDigest(text.trim());

export const lineMarks = (articles: readonly Article[]): LineMark[] =>
  articles.map((article) =>
    isDefinition(article.text)
      ? { label: article.label, digest: lineDigest(article.text), defines: true }
      : { label: article.label, digest: lineDigest(article.text) },
  );
