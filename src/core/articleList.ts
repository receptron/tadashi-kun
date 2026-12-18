import { renderedLine, type Article } from "./articles.js";

export const SEND_ARTICLES_QUESTION = "この条文を言語モデルに送って進めますか？";
export const NOTHING_SENT_MESSAGE = "やめました。言語モデルには何も送っていません。";

const LOST_TEXT_HINT =
  "抜けている条文や、途中で切れている条文があれば、ファイルからの読み取りで文字が落ちています。";
const RETRY_HINT =
  "テキストで保存し直したファイルで試してください（表で決まりを書いた文章でなければ、PDF でもかまいません）。";

const hint = (mayAsk: boolean): string =>
  mayAsk
    ? `${LOST_TEXT_HINT}そのときは、このあと「${SEND_ARTICLES_QUESTION}」と聞かれたら「いいえ」と答えて、${RETRY_HINT}`
    : `${LOST_TEXT_HINT}そのときは、${RETRY_HINT}`;

// Control characters move the cursor and bidirectional controls reorder text, so either could
// hide a clause on screen while it is still sent; each is shown as its code. A tab stays.
const HIDING = /^[\p{Cc}\p{Bidi_Control}]$/u;
const TAB = "\t";
const HEX = 16;
const CODE_DIGITS = 4;
const shown = (character: string): string =>
  character !== TAB && HIDING.test(character)
    ? `<U+${(character.codePointAt(0) ?? 0).toString(HEX).toUpperCase().padStart(CODE_DIGITS, "0")}>`
    : character;
export const visibleText = (text: string): string => Array.from(text, shown).join("");

// The lines are the ones the language model is given, so what the reader checks is what is sent.
export const articleListLines = (articles: Article[], mayAsk: boolean): string[] => {
  if (articles.length === 0) return ["", "ファイルから条文を一つも読み取れませんでした。"];
  return [
    "",
    `ファイルから読み取った条文（${articles.length} 件）:`,
    ...articles.map((article) => `  ${visibleText(renderedLine(article))}`),
    hint(mayAsk),
  ];
};
