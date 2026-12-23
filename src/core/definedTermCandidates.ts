import type { Article } from "./articles.js";
import type { Candidate } from "./detect.js";
import {
  isInsideQuote,
  isStrayClose,
  NO_QUOTE,
  quoteStates,
  quoteStatesAtLineStarts,
  type QuoteState,
} from "./quoteScan.js";

// Every search below is bounded by these, so a long line without a definition stays linear.
const MAX_TERM_LENGTH = 40;
const LOOKBACK_LENGTH = 40;
const MAX_DEFINITION_LENGTH = 300;
const TERM = new RegExp(`「([^「」]{1,${MAX_TERM_LENGTH}})」`, "g");
// An alias sits in a parenthesis that opens with 以下: （以下この号において「退職等」という。）. Between
// 以下 and the term only separators, a clause ending in において and 単に may stand, so
// 一万円以下の場合、「少額」という is not one.
const ALIAS_INTRO = /[（(]以下([^（）()「」。]*)$/;
// という closes the parenthesis (という。） / という）), so という表示を付す is not an alias.
const ALIAS_END = /^という[。]?[）)]/;
const ALIAS_BETWEEN =
  /^[、，\s]*(?:[^、，\s][^、，]*?において(?:は)?[、，\s]*)?(?:単に[、，\s]*)?$/;
// Shapes are permitted, not rejected: a definition opens with とは and a comma (「職員」とは、), so
// とは異なり and とは別に do not; it ends at をいう before 。、 or a closing parenthesis, or at をいい
// before a comma (「本店」とは、東京の事務所をいい、「支店」とは…), so をいうものではない does not.
// The character after the ending must be seen: an ending cut off by the length limit or by the end of
// the line (「職員」とは、役員をいう / ものではない。) is not one.
const DEFINITION_START = /^とは[、，]/;
// Permitted shape: a definition is asked only when its clause holds no other とは. Which とは an ending
// closes is not readable from characters (「第三者」とは、「甲」及び「乙」とは、…をいう defines the first,
// 「甲」とは、…直接取引とは…をいう the last), so a second one, with or without a comma, in or out of a
// parenthesis, drops every definition in the clause. Only a comparison (とは異なり, とは別に) may stand
// beside it, and a とは inside a quotation is cited text, not counted. This misses some real
// definitions on purpose.
const COMPARISON = /^とは(?:異な|別に)/;
const DEFINITION_ENDS = [/^をいう[。、，）)]/, /^をいい[、，]/];
const ENDING_LENGTH = 3;
const OPEN_PARENTHESES = new Set(["（", "("]);
const CLOSE_PARENTHESES = new Set(["）", ")"]);

type DefinedTerm = { term: string; excerpt: string; isDefinition: boolean };

const isAlias = (before: string, after: string): boolean => {
  const intro = ALIAS_INTRO.exec(before);
  return ALIAS_END.test(after) && intro !== null && ALIAS_BETWEEN.test(intro[1]);
};

const isEndingAt = (text: string, at: number): boolean =>
  DEFINITION_ENDS.some((ending) => ending.test(text.slice(at, at + ENDING_LENGTH + 1)));

const isCompetingAt = (text: string, at: number): boolean =>
  text.startsWith("とは", at) && !COMPARISON.test(text.slice(at, at + ENDING_LENGTH + 1));

// Where 「…」とは…をいう ends, skipping をいう and 。 inside a parenthesis such as 社員（役員を除く。）
// or inside a quotation (『「届出」とは、…をいう。』にいう). The scan stops at the first ending or 。
// outside every parenthesis and quotation.
const definitionEnd = (after: string): number | null => {
  if (!DEFINITION_START.test(after)) return null;
  const { before } = quoteStates(after, NO_QUOTE);
  const scan = { depth: 0, end: -1 };
  after.split("").some((unit, at) => {
    if (isInsideQuote(before[at])) return false;
    const ending = scan.depth === 0 && isEndingAt(after, at);
    if (ending) scan.end = at + ENDING_LENGTH;
    if (scan.depth === 0 && (ending || unit === "。")) return true;
    // A parenthesis that opened before the term closes here: the definition did not end inside it.
    if (scan.depth === 0 && CLOSE_PARENTHESES.has(unit)) return true;
    scan.depth += OPEN_PARENTHESES.has(unit) ? 1 : CLOSE_PARENTHESES.has(unit) ? -1 : 0;
    return false;
  });
  return scan.end < 0 ? null : scan.end;
};

const termAt = (text: string, match: RegExpExecArray): DefinedTerm | null => {
  const [quoted, term] = match;
  const before = text.slice(Math.max(0, match.index - LOOKBACK_LENGTH), match.index);
  const limit = match.index + MAX_DEFINITION_LENGTH;
  const after = text.slice(match.index + quoted.length, limit);
  if (isAlias(before, after)) return { term, excerpt: `${quoted}という`, isDefinition: false };
  const end = definitionEnd(after);
  if (end === null) return null;
  return { term, excerpt: `${quoted}${after.slice(0, end)}`, isDefinition: true };
};

const firstOfEachTerm = (terms: DefinedTerm[]): DefinedTerm[] => {
  const seen = new Set<string>();
  return terms.filter(({ term }) => {
    if (seen.has(term)) return false;
    seen.add(term);
    return true;
  });
};

// The question names no scope: where a definition applies is read from the sentence that makes it,
// and every rule that tried to cut that scope out of the text widened some scope to the whole document.
const definitionCandidate = (article: Article, { term, excerpt }: DefinedTerm): Candidate => ({
  articles: [article.label],
  kind: "defined_term",
  excerpt,
  question: `「${term}」は、決めた文に書いてある範囲では、ここで決めた意味で使いますか？`,
  options: [
    "はい、ここで決めた意味で使う",
    "いいえ、指すものか使う範囲が違う（どう違うかを書き足す）",
  ],
  reason: "決めた言葉が、決めた範囲の条文で同じものを指すかどうかで、条文どうしのつながりが変わる",
});

// A clause ends at a definition ending or at a 。 outside every parenthesis, never inside a quotation,
// and runs on across a line end (第三者とは、…「甲」及び / 「乙」とは、…をいう). openCompeting is how many
// とは the clause still open at the line start already holds.
export type DefinitionContext = { quote: QuoteState; openCompeting: number };
const DOCUMENT_START: DefinitionContext = { quote: NO_QUOTE, openCompeting: 0 };

type ClauseScan = { depth: number; clauseOf: number[]; competing: number[] };

const readClauses = (text: string, before: QuoteState[], openCompeting: number): ClauseScan =>
  text.split("").reduce<ClauseScan>(
    (scan, unit, at) => {
      const current = scan.competing.length - 1;
      scan.clauseOf.push(current);
      if (isInsideQuote(before[at])) return scan;
      if (isCompetingAt(text, at)) scan.competing[current] += 1;
      const closes = isEndingAt(text, at) || (scan.depth === 0 && unit === "。");
      const step = OPEN_PARENTHESES.has(unit) ? 1 : CLOSE_PARENTHESES.has(unit) ? -1 : 0;
      scan.depth = Math.max(0, scan.depth + step);
      if (closes) scan.competing.push(0);
      return scan;
    },
    { depth: 0, clauseOf: [], competing: [openCompeting] },
  );

export const definitionContextsAtLineStarts = (texts: string[]): DefinitionContext[] => {
  const quotes = quoteStatesAtLineStarts(texts);
  return texts.reduce<{ contexts: DefinitionContext[]; openCompeting: number }>(
    (carry, text, index) => {
      const quote = quotes[index];
      carry.contexts.push({ quote, openCompeting: carry.openCompeting });
      const { before } = quoteStates(text, quote);
      const { competing } = readClauses(text, before, carry.openCompeting);
      return { contexts: carry.contexts, openCompeting: competing[competing.length - 1] };
    },
    { contexts: [], openCompeting: 0 },
  ).contexts;
};

// A term inside another quotation is part of a text shown or cited (画面に『「甲」とは…』と表示する).
// The quotation state at the article start comes from the lines before it; when the text begins
// midway through a quotation anyway, everything before a closing mark that closes nothing is inside it.
const readArticle = (text: string, start: DefinitionContext) => {
  const { before } = quoteStates(text, start.quote);
  const lastStrayClose = text
    .split("")
    .reduce((last, unit, at) => (isStrayClose(unit, before[at]) ? at : last), -1);
  const { clauseOf, competing } = readClauses(text, before, start.openCompeting);
  return {
    isQuoted: (match: RegExpExecArray) =>
      match.index < lastStrayClose || isInsideQuote(before[match.index]),
    isAloneInClause: (match: RegExpExecArray) => competing[clauseOf[match.index]] === 1,
  };
};

// Read over the whole article rather than sentence by sentence: 「職員」とは、社員（役員を除く。）をいう。
// is one definition, though a sentence splitter cuts it at the inner 。.
export const definedTermCandidates = (
  article: Article,
  context: DefinitionContext = DOCUMENT_START,
): Candidate[] => {
  const { isQuoted, isAloneInClause } = readArticle(article.text, context);
  const terms = Array.from(article.text.matchAll(TERM))
    .filter((match) => !isQuoted(match))
    .flatMap((match) => {
      const found = termAt(article.text, match);
      return found === null || (found.isDefinition && !isAloneInClause(match)) ? [] : [found];
    });
  return firstOfEachTerm(terms).map((term) => definitionCandidate(article, term));
};
