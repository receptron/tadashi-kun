import { renderedLine, type Article } from "./articles.js";

export const SEND_ARTICLES_QUESTION = "この条文を言語モデルに送って進めますか？";
export const NOTHING_SENT_MESSAGE = "やめました。言語モデルには何も送っていません。";

const LOST_TEXT_HINT =
  "抜けている条文や、途中で切れている条文があれば、ファイルからの読み取りで文字が落ちています。";
const RETRY_HINT = "PDF かテキストで保存し直したファイルで試してください。";

const hint = (mayAsk: boolean): string =>
  mayAsk
    ? `${LOST_TEXT_HINT}そのときは、このあと「${SEND_ARTICLES_QUESTION}」と聞かれたら「いいえ」と答えて、${RETRY_HINT}`
    : `${LOST_TEXT_HINT}そのときは、${RETRY_HINT}`;

// Characters that move the cursor or reorder text could hide a clause on screen while it is
// still sent, so each is shown as its code instead. A tab only moves text along, so it stays.
const HIDING_RANGES: [number, number][] = [
  [0x00, 0x08],
  [0x0a, 0x1f],
  [0x7f, 0x9f],
  [0x200e, 0x200f],
  [0x202a, 0x202e],
  [0x2066, 0x2069],
];
const HEX = 16;
const CODE_DIGITS = 4;
const isHiding = (code: number): boolean =>
  HIDING_RANGES.some(([low, high]) => code >= low && code <= high);
const shown = (character: string): string => {
  const code = character.codePointAt(0) ?? 0;
  return isHiding(code)
    ? `<U+${code.toString(HEX).toUpperCase().padStart(CODE_DIGITS, "0")}>`
    : character;
};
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
