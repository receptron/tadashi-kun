import { splitArticles } from "./articles.js";

export type SourceStatus = "unknown" | "unchanged" | "changed";

const articleKey = (text: string): string => JSON.stringify(splitArticles(text));

export const compareSource = (
  savedText: string | undefined,
  currentText: string | null,
): SourceStatus => {
  if (savedText === undefined || currentText === null) return "unknown";
  return articleKey(savedText) === articleKey(currentText) ? "unchanged" : "changed";
};
