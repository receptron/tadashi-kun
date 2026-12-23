import type { Article } from "./articles.js";

export type DocumentKind =
  "regulation" | "contract" | "procedure" | "specification" | "notice" | "other";

export const DOCUMENT_KINDS: readonly DocumentKind[] = [
  "regulation",
  "contract",
  "procedure",
  "specification",
  "notice",
  "other",
];

export const DOCUMENT_KIND_NAMES: Record<DocumentKind, string> = {
  regulation: "規程",
  contract: "契約書",
  procedure: "手順書",
  specification: "仕様書",
  notice: "お知らせ",
  other: "その他の文章",
};

// 甲・乙・丙 standing alone name a party; inside 甲府 or 乙女 they do not.
export const PARTY = /(?<![一-鿿々])[甲乙丙](?![一-鿿々])/;

// The kind with the most weighted clues wins; on a tie, the earlier one. Contract words weigh
// more because a contract is numbered by articles just as a regulation is.
const CONTRACT_WEIGHT = 3;
const CLUE_WEIGHT = 1;

const CLUES: [DocumentKind, RegExp, number][] = [
  ["contract", new RegExp(`${PARTY.source}|契約|委託者|受託者|当事者`), CONTRACT_WEIGHT],
  ["notice", /お知らせ|各位|ご案内|ご注意|ください/, CLUE_WEIGHT],
  ["specification", /仕様|要件|機能|画面|入力値|システム/, CLUE_WEIGHT],
  ["procedure", /手順|作業|まず|次に|操作|確認する/, CLUE_WEIGHT],
  ["regulation", /規程|規則|規定|第[0-9０-９一二三四五六七八九十百千]+条|社員|従業員/, CLUE_WEIGHT],
];

const MIN_CLUE_COUNT = 2;

const clueCount = (text: string, clue: RegExp): number =>
  text.match(new RegExp(clue.source, "g"))?.length ?? 0;

type Score = { kind: DocumentKind; count: number };

const NO_CLUES: Score = { kind: "other", count: MIN_CLUE_COUNT - 1 };

// Only a title names an agreement (利用規約, 運送約款, 業務委託契約書); the articles after it would
// otherwise each count for a regulation. 規約 alone also titles bylaws (管理規約), and in a body a
// notice or a manual mentions the terms of use, so neither counts.
const AGREEMENT_TITLE = /(利用規約|約款|契約書?)$/;
// A title is a plain first line of words only. Rather than listing what is not a title (第2章,
// 1、, 画面名：, a sentence), anything with a digit, a mark or a leading 第 is left to the clues.
const PLAIN_LINE = /^[0-9]+行目$/;
const TITLE_WORDS = /^[一-鿿々〆ぁ-んァ-ヶー・\s\u3000]+$/;
const NUMBERED_HEADING = /^第/;

const hasAgreementTitle = (articles: readonly Article[]): boolean => {
  const first = articles.at(0);
  if (first === undefined || !PLAIN_LINE.test(first.label)) return false;
  const title = first.text.trim();
  return TITLE_WORDS.test(title) && !NUMBERED_HEADING.test(title) && AGREEMENT_TITLE.test(title);
};

export const guessDocumentKind = (articles: readonly Article[]): DocumentKind => {
  if (hasAgreementTitle(articles)) return "contract";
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
