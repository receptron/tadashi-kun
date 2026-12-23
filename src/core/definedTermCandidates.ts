import { startsNumberedUnit, type Article } from "./articles.js";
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
// Only these shapes are asked; anything else is left alone, so some real definitions are missed on purpose.
// - A definition opens its clause: the term stands where a sentence begins (the start of a line that
//   begins one, or right after a 。 or をいい、 outside parentheses and quotations), with at most a scope
//   phrase before it (この規程において「職員」とは、). So 「甲」及び「乙」とは and 第三者（「乙」とは… are not.
// - It opens with とは and a comma, and its clause (up to the next such 。 or をいい、) holds no other
//   とは outside quotations, comma or not, because which とは an ending closes is not readable from
//   characters. A comparison (とは異なり, とは別に) is not counted.
// - It ends at をいう。, or at をいい、 going straight on to the next term 「…」. をいう、 is not an
//   ending (「職員」とは、役員をいう、という解釈は採らない), nor is をいう cut off by the end of a line.
const DEFINITION_START = /^とは[、，]/;
const COMPARISON = /^とは(?:異な|別に)/;
const DEFINITION_ENDS = [/^をいう。/, /^をいい[、，]「/];
const CHAIN_CUT = /^をいい[、，]/;
const ENDING_LENGTH = 3;
const ENDING_LOOKAHEAD = 5;
const SCOPE_BEFORE_TERM =
  /(?:(?:この|本)[^、。「」（）()]{0,20}において(?:は)?[、，]?)?[\s\u3000]*$/;
const CLAUSE_CUT_LENGTH = 4;
const CLAUSE_CUT_BEFORE = /(?:。|をいい[、，])$/;
// A line that is only a bracketed heading, such as （定義）, ends no sentence and continues none.
const HEADING = /^[（(【［[][^）)】］\]]*[）)】］\]]$/;
const OPEN_PARENTHESES = new Set(["（", "("]);
const CLOSE_PARENTHESES = new Set(["）", ")"]);

type DefinedTerm = { term: string; excerpt: string; isDefinition: boolean };

const isAlias = (before: string, after: string): boolean => {
  const intro = ALIAS_INTRO.exec(before);
  return ALIAS_END.test(after) && intro !== null && ALIAS_BETWEEN.test(intro[1]);
};

const isEndingAt = (text: string, at: number): boolean =>
  DEFINITION_ENDS.some((ending) => ending.test(text.slice(at, at + ENDING_LOOKAHEAD)));

const isCompetingAt = (text: string, at: number): boolean =>
  text.startsWith("とは", at) && !COMPARISON.test(text.slice(at, at + ENDING_LOOKAHEAD));

const isClauseCutAt = (text: string, at: number, depth: number): boolean =>
  depth === 0 && (text[at] === "。" || CHAIN_CUT.test(text.slice(at, at + ENDING_LOOKAHEAD)));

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

// What the lines before leave open at a line start: a quotation, a parenthesis, an unfinished sentence.
export type DefinitionContext = { quote: QuoteState; depth: number; sentenceStart: boolean };
const DOCUMENT_START: DefinitionContext = { quote: NO_QUOTE, depth: 0, sentenceStart: true };

type ClauseScan = { depth: number; depthBefore: number[]; clauseOf: number[]; competing: number[] };

const readClauses = (text: string, before: QuoteState[], depth: number): ClauseScan =>
  text.split("").reduce<ClauseScan>(
    (scan, unit, at) => {
      const current = scan.competing.length - 1;
      scan.clauseOf.push(current);
      scan.depthBefore.push(scan.depth);
      if (isInsideQuote(before[at])) return scan;
      if (isCompetingAt(text, at)) scan.competing[current] += 1;
      const cuts = isClauseCutAt(text, at, scan.depth);
      const step = OPEN_PARENTHESES.has(unit) ? 1 : CLOSE_PARENTHESES.has(unit) ? -1 : 0;
      scan.depth = Math.max(0, scan.depth + step);
      if (cuts) scan.competing.push(0);
      return scan;
    },
    { depth, depthBefore: [], clauseOf: [], competing: [0] },
  );

// A numbered article or item begins anew; any other line begins a sentence only after a line that ended
// one (。) or a heading line, so a wrapped line (…契約当事者（法人を / 含む。）…「乙」とは) is not one.
const lineContext = (
  article: Article,
  previous: Article | undefined,
  quote: QuoteState,
  depth: number,
) => {
  const numbered = startsNumberedUnit(article);
  const lineDepth = numbered ? 0 : depth;
  const afterSentence =
    previous === undefined || previous.text.endsWith("。") || HEADING.test(previous.text);
  const sentenceStart = !isInsideQuote(quote) && lineDepth === 0 && (numbered || afterSentence);
  return { quote, depth: lineDepth, sentenceStart };
};

export const definitionContextsAtLineStarts = (articles: Article[]): DefinitionContext[] => {
  const quotes = quoteStatesAtLineStarts(articles.map(({ text }) => text));
  return articles.reduce<{ contexts: DefinitionContext[]; depth: number }>(
    (carry, article, index) => {
      const context = lineContext(article, articles[index - 1], quotes[index], carry.depth);
      carry.contexts.push(context);
      const { before } = quoteStates(article.text, context.quote);
      return {
        contexts: carry.contexts,
        depth: readClauses(article.text, before, context.depth).depth,
      };
    },
    { contexts: [], depth: 0 },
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
  const { depthBefore, clauseOf, competing } = readClauses(text, before, start.depth);
  const isCutAt = (at: number) =>
    !isInsideQuote(before[at]) &&
    depthBefore[at] === 0 &&
    CLAUSE_CUT_BEFORE.test(text.slice(Math.max(0, at - CLAUSE_CUT_LENGTH + 1), at + 1));
  const opensClause = (index: number): boolean => {
    const window = text.slice(Math.max(0, index - LOOKBACK_LENGTH), index);
    const prefixEnd = index - (SCOPE_BEFORE_TERM.exec(window)?.[0].length ?? 0);
    return prefixEnd === 0 ? start.sentenceStart : isCutAt(prefixEnd - 1);
  };
  return {
    isQuoted: (match: RegExpExecArray) =>
      match.index < lastStrayClose || isInsideQuote(before[match.index]),
    isDefinitionShape: (match: RegExpExecArray) =>
      opensClause(match.index) && competing[clauseOf[match.index]] === 1,
  };
};

// Read over the whole article rather than sentence by sentence: 「職員」とは、社員（役員を除く。）をいう。
// is one definition, though a sentence splitter cuts it at the inner 。.
export const definedTermCandidates = (
  article: Article,
  context: DefinitionContext = DOCUMENT_START,
): Candidate[] => {
  const { isQuoted, isDefinitionShape } = readArticle(article.text, context);
  const terms = Array.from(article.text.matchAll(TERM))
    .filter((match) => !isQuoted(match))
    .flatMap((match) => {
      const found = termAt(article.text, match);
      return found === null || (found.isDefinition && !isDefinitionShape(match)) ? [] : [found];
    });
  return firstOfEachTerm(terms).map((term) => definitionCandidate(article, term));
};
