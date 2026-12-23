import type { Article } from "./articles.js";
import type { Candidate } from "./detect.js";

// Every search below is bounded by these, so a long line without a definition stays linear.
const MAX_TERM_LENGTH = 40;
const LOOKBACK_LENGTH = 40;
const MAX_DEFINITION_LENGTH = 300;
const TERM = new RegExp(`「([^「」]{1,${MAX_TERM_LENGTH}})」`, "g");
const ALIAS_MARK = "以下";
const SCOPE_MARK = "において";
const DEFINITION_END = "をいう";
// The scope word itself: この規程, 本章, この号及び次項. Anything before it (a heading in brackets,
// 第2項の規定にかかわらず) is not part of the scope.
const SCOPE_WORDS = /(?:この|本|当該|同)[^、，。（）「」\s]{1,20}$/;
const WHOLE_DOCUMENT = "この文章";
const UNNAMED_SCOPE = "書いてある範囲";

type DefinedTerm = { term: string; scope: string; excerpt: string };

const trimCommas = (text: string): string => text.replace(/^[、，]+|[、，]+$/g, "");

// A scope written but not recognized is never widened to the whole document.
const scopeBefore = (text: string): string => {
  const trimmed = trimCommas(text);
  if (!trimmed.endsWith(SCOPE_MARK)) return WHOLE_DOCUMENT;
  return SCOPE_WORDS.exec(trimmed.slice(0, -SCOPE_MARK.length))?.[0] ?? UNNAMED_SCOPE;
};

// 以下この号及び次項において「退職等」という, inside the parenthesis that holds it.
const aliasScope = (before: string): string | null => {
  const at = before.lastIndexOf(ALIAS_MARK);
  if (at < 0) return null;
  const between = before.slice(at + ALIAS_MARK.length);
  return /[（(「。]/.test(between) ? null : scopeBefore(between);
};

const parenthesisDepths = (text: string): number[] =>
  text.split("").reduce<number[]>((depths, unit) => {
    const depth = depths.at(-1) ?? 0;
    depths.push(
      depth + (unit === "（" || unit === "(" ? 1 : unit === "）" || unit === ")" ? -1 : 0),
    );
    return depths;
  }, []);

// Where 「…」とは…をいう ends, skipping をいう and 。 inside a parenthesis such as 社員（役員を除く。）.
const definitionEnd = (after: string): number | null => {
  if (!/^[、，]?とは/.test(after)) return null;
  const depths = parenthesisDepths(after);
  const isOutside = (at: number): boolean => (at === 0 ? 0 : depths[at - 1]) === 0;
  const end = after
    .split("")
    .findIndex((__unit, at) => isOutside(at) && after.startsWith(DEFINITION_END, at));
  const stop = after.split("").findIndex((unit, at) => isOutside(at) && unit === "。");
  return end >= 0 && (stop < 0 || end < stop) ? end + DEFINITION_END.length : null;
};

const termAt = (text: string, match: RegExpExecArray): DefinedTerm | null => {
  const [quoted, term] = match;
  const before = text.slice(Math.max(0, match.index - LOOKBACK_LENGTH), match.index);
  const after = text.slice(match.index + quoted.length, match.index + MAX_DEFINITION_LENGTH);
  const alias = after.startsWith("という") ? aliasScope(before) : null;
  if (alias !== null) return { term, scope: alias, excerpt: `${quoted}という` };
  const end = definitionEnd(after);
  if (end === null) return null;
  return { term, scope: scopeBefore(before), excerpt: `${quoted}${after.slice(0, end)}` };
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
