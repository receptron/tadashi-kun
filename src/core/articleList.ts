import { renderedLine, type Article } from "./articles.js";

export const SEND_ARTICLES_QUESTION = "この条文を言語モデルに送って進めますか？";
export const NOTHING_SENT_MESSAGE = "やめました。言語モデルには何も送っていません。";

const LOST_TEXT_HINT =
  "抜けている条文や、途中で切れている条文があれば、ファイルからの読み取りで文字が落ちています。";
const RETRY_HINT = "PDF かテキストで保存し直したファイルで試してください。";

const hint = (willSend: boolean): string =>
  willSend
    ? `${LOST_TEXT_HINT}そのときは「いいえ」と答えて、${RETRY_HINT}`
    : `${LOST_TEXT_HINT}そのときは、${RETRY_HINT}`;

// The lines are the ones the language model is given, so what the reader checks is what is sent.
export const articleListLines = (articles: Article[], willSend: boolean): string[] => {
  if (articles.length === 0) return ["", "ファイルから条文を一つも読み取れませんでした。"];
  return [
    "",
    `ファイルから読み取った条文（${articles.length} 件）:`,
    ...articles.map((article) => `  ${renderedLine(article)}`),
    hint(willSend),
  ];
};
