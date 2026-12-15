import type { Article } from "./articles.js";

export const DOCUMENT_KINDS = [
  "regulation",
  "contract",
  "procedure",
  "specification",
  "notice",
  "other",
] as const;

export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export const DOCUMENT_KIND_NAMES: Record<DocumentKind, string> = {
  regulation: "規程",
  contract: "契約書",
  procedure: "手順書",
  specification: "仕様書",
  notice: "お知らせ",
  other: "その他の文章",
};

// The kind with the most weighted clues wins; on a tie, the earlier one. Contract words weigh
// more because a contract is numbered by articles just as a regulation is.
const CLUES: [DocumentKind, RegExp, number][] = [
  ["contract", /甲|乙|契約|委託者|受託者|当事者/, 3],
  ["notice", /お知らせ|各位|ご案内|ご注意|ください/, 1],
  ["specification", /仕様|要件|機能|画面|入力値|システム/, 1],
  ["procedure", /手順|作業|まず|次に|操作|確認する/, 1],
  ["regulation", /規程|規則|規定|第[0-9０-９一二三四五六七八九十百千]+条|社員|従業員/, 1],
];

const MIN_CLUE_COUNT = 2;

const clueCount = (text: string, clue: RegExp): number =>
  text.match(new RegExp(clue.source, "g"))?.length ?? 0;

type Score = { kind: DocumentKind; count: number };

const NO_CLUES: Score = { kind: "other", count: MIN_CLUE_COUNT - 1 };

export const guessDocumentKind = (articles: readonly Article[]): DocumentKind => {
  const text = articles.map((article) => `${article.label} ${article.text}`).join("\n");
  return CLUES.map(([kind, clue, weight]) => ({
    kind,
    count: clueCount(text, clue) * weight,
  })).reduce((best, score) => (score.count > best.count ? score : best), NO_CLUES).kind;
};

const FOCUS: Record<DocumentKind, string> = {
  regulation: "誰が・どの場合に・何をする／しないか、例外がどこまで及ぶか",
  contract: "どちらの当事者の義務か、期限、解除や違反のときの扱い、例外の範囲",
  procedure: "手順の順番、各手順の担当者、手順を飛ばしてよい場合、終わりの条件",
  specification: "数値の範囲（以上・未満）、入力が想定外のときの動き、同じものを指す言葉の揺れ",
  notice: "対象になる人、期限、しなければならないことと任意のことの区別",
  other: "誰が・いつ・どの場合に・何をするか",
};

export const ambiguityFocus = (kind: DocumentKind): string => FOCUS[kind];
