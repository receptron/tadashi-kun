import type { Article } from "./articles.js";
import type { Candidate } from "./detect.js";

// Every search below is bounded by these, so a long line without a definition stays linear.
const MAX_TERM_LENGTH = 40;
const LOOKBACK_LENGTH = 40;
const MAX_DEFINITION_LENGTH = 300;
const TERM = new RegExp(`「([^「」]{1,${MAX_TERM_LENGTH}})」`, "g");
const ALIAS_MARK = "以下";
const DEFINITION_END = "をいう";
const WHOLE_DOCUMENT = "この文章";
const UNNAMED_SCOPE = "書いてある範囲";

// Scopes are read from a list of permitted shapes, not by cutting whatever stands before において:
// この規程, 本章, この号及び次項, この条並びに同章. A scope written in any other shape, or a clause with
// anything else before the term, gets 書いてある範囲 — never widened to the whole document.
const SCOPE_UNIT =
  "(?:規程|規則|規約|約款|契約書|契約|要綱|要領|細則|条例|法律|法|編|章|節|款|目|条|項|号|別表|表)";
const SCOPE_ITEM = `(?:この|本|当該|同|次|前)${SCOPE_UNIT}`;
const SCOPE_LIST = `${SCOPE_ITEM}(?:(?:及び|並びに)${SCOPE_ITEM})*`;
const NAMED_SCOPE_BEFORE_TERM = new RegExp(`(${SCOPE_LIST})において(?:は)?$`);
const WHOLE_SCOPE = new RegExp(`^${SCOPE_LIST}$`);
// What may stand between 以下 and the term: separators, a scope with において, and 単に.
const ALIAS_BETWEEN =
  /^[、，\s]*(?:([^、，\s（）()「」。][^（）()「」。]*?)において(?:は)?[、，\s]*)?(?:単に[、，\s]*)?$/;
// A clause that starts with only an item number or a heading in parentheses: ２ 「職員」とは / （定義）「職員」とは.
const CLAUSE_START = /^(?:[0-9０-９一二三四五六七八九十]+|[（(][^（）()]*[）)])?$/;

type DefinedTerm = { term: string; scope: string; excerpt: string };

const trimSeparators = (text: string): string => text.replace(/[、，\s]+$/, "");

const definitionScope = (before: string): string => {
  const clause = trimSeparators(before.slice(before.lastIndexOf("。") + 1)).replace(/^\s+/, "");
  if (CLAUSE_START.test(clause)) return WHOLE_DOCUMENT;
  const named = NAMED_SCOPE_BEFORE_TERM.exec(clause);
  return named?.[1] ?? UNNAMED_SCOPE;
};

// 以下この号及び次項において「退職等」という: an alias only when nothing else stands after 以下, so
// 一万円以下の場合、「少額」という is not one.
const aliasScope = (before: string): string | null => {
  const at = before.lastIndexOf(ALIAS_MARK);
  if (at < 0) return null;
  const between = ALIAS_BETWEEN.exec(before.slice(at + ALIAS_MARK.length));
  if (between === null) return null;
  const scope = between[1];
  if (scope === undefined) return WHOLE_DOCUMENT;
  return WHOLE_SCOPE.test(scope) ? scope : UNNAMED_SCOPE;
};

const OPEN_PARENTHESES = new Set(["（", "("]);
const CLOSE_PARENTHESES = new Set(["）", ")"]);

// Where 「…」とは…をいう ends, skipping をいう and 。 inside a parenthesis such as 社員（役員を除く。）.
// The scan stops at the first をいう or 。 outside every parenthesis.
const definitionEnd = (after: string): number | null => {
  if (!/^[、，]?とは/.test(after)) return null;
  const scan = { depth: 0, end: -1 };
  after.split("").some((unit, at) => {
    if (scan.depth === 0 && after.startsWith(DEFINITION_END, at)) scan.end = at;
    if (scan.depth === 0 && (scan.end >= 0 || unit === "。")) return true;
    scan.depth += OPEN_PARENTHESES.has(unit) ? 1 : CLOSE_PARENTHESES.has(unit) ? -1 : 0;
    return false;
  });
  return scan.end < 0 ? null : scan.end + DEFINITION_END.length;
};

const termAt = (text: string, match: RegExpExecArray): DefinedTerm | null => {
  const [quoted, term] = match;
  const before = text.slice(Math.max(0, match.index - LOOKBACK_LENGTH), match.index);
  const after = text.slice(match.index + quoted.length, match.index + MAX_DEFINITION_LENGTH);
  const alias = after.startsWith("という") ? aliasScope(before) : null;
  if (alias !== null) return { term, scope: alias, excerpt: `${quoted}という` };
  const end = definitionEnd(after);
  if (end === null) return null;
  return { term, scope: definitionScope(before), excerpt: `${quoted}${after.slice(0, end)}` };
};

const firstOfEachTerm = (terms: DefinedTerm[]): DefinedTerm[] => {
  const seen = new Set<string>();
  return terms.filter(({ term }) => {
    if (seen.has(term)) return false;
    seen.add(term);
    return true;
  });
};

const definitionCandidate = (
  article: Article,
  { term, scope, excerpt }: DefinedTerm,
): Candidate => ({
  articles: [article.label],
  kind: "defined_term",
  excerpt,
  question: `「${term}」は、${scope}の中では、ここで決めた意味で使いますか？`,
  options: [
    "はい、ここで決めた意味で使う",
    "いいえ、指すものか使う範囲が違う（どう違うかを書き足す）",
  ],
  reason: "決めた言葉がほかの条文で同じものを指すかどうかで、条文どうしのつながりが変わる",
});

// Read over the whole article rather than sentence by sentence: 「職員」とは、社員（役員を除く。）をいう。
// is one definition, though a sentence splitter cuts it at the inner 。.
export const definedTermCandidates = (article: Article): Candidate[] =>
  firstOfEachTerm(
    Array.from(article.text.matchAll(TERM)).flatMap((match) => termAt(article.text, match) ?? []),
  ).map((term) => definitionCandidate(article, term));
