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

export const STALE_ANSWERS_MESSAGE =
  "保存済みの答えは、前の文章についてのものです。質問からやり直すには ask か check を実行してください";

export const hasStaleAnswers = (
  saved: { sourceText?: string | undefined; answers: readonly unknown[] },
  currentText: string | null,
): boolean =>
  saved.answers.length > 0 && compareSource(saved.sourceText, currentText) === "changed";
