import type { Article } from "./articles.js";
import type { Candidate } from "./detect.js";
import { isInsideQuote, NO_QUOTE, quoteStates, type QuoteState } from "./quoteScan.js";

const AND_WORDS = new Set(["及び", "並びに"]);
const CONNECTORS = /及び|並びに|又は|若しくは/g;
// A heuristic phrase boundary, read character by character: punctuation, brackets, and kana that
// are usually particles. It is an approximation — 子ども is cut at も and から is not a boundary.
const PHRASE_BREAK = /[、，,。はがをにでも（）()]/;
const PAIR = 2;

// Per UTF-16 unit of one sentence: inside a quotation (its marks included), and a phrase boundary.
type Layout = { quoted: boolean[]; breaks: boolean[]; end: QuoteState };

const layoutOf = (sentence: string, start: QuoteState): Layout => {
  const units = sentence.split("");
  const { before, end } = quoteStates(sentence, start);
  const quoted = units.map(
    (__unit, at) => isInsideQuote(before[at]) || isInsideQuote(before[at + 1] ?? end),
  );
  const breaks = units.map((unit, at) => !quoted[at] && PHRASE_BREAK.test(unit));
  return { quoted, breaks, end };
};

type Connector = { word: string; start: number; end: number };

// A quoted connector is part of a name or a text to display (画面に「A及びB又はC」と表示する).
const connectorsIn = (sentence: string, { quoted }: Layout): Connector[] =>
  Array.from(sentence.matchAll(CONNECTORS), (match) => ({
    word: match[0],
    start: match.index,
    end: match.index + match[0].length,
  })).filter(({ start }) => !quoted[start]);

// Connectors that follow each other with no boundary between them form one phrase.
const chainsIn = (sentence: string, layout: Layout): Connector[][] =>
  connectorsIn(sentence, layout).reduce<Connector[][]>((chains, connector) => {
    const chain = chains.at(-1);
    const previous = chain?.at(-1);
    const joined = previous && !layout.breaks.slice(previous.end, connector.start).includes(true);
    if (chain && joined) chain.push(connector);
    else chains.push([connector]);
    return chains;
  }, []);

const isAnd = (word: string): boolean => AND_WORDS.has(word);

// In Japanese drafting 並びに and 又は join the larger groups, 及び and 若しくは the smaller ones.
const SMALL_WORDS = new Set(["及び", "若しくは"]);
const DRAFTING_RULE =
  "「並びに」「又は」を大きな区切り、「及び」「若しくは」を小さな区切りとして読む";
const OTHER_GROUPING = "別の区切り方で読む（どこで区切るかを書き足す）";

const groupFirst = (word: string): string => `「${word}」でつないだものを先にひとまとまりにする`;

// The options name the connectors, not the words they join: a boundary read from characters cuts
// operands (これらに代わる書類 → これら), and a grouping written out in words claims an inclusive or
// exclusive reading the sentence may not make. The first option, taken by --yes, is the drafting
// rule's reading: the smaller connector groups first. A pair of one size (及び with 若しくは, 並びに
// with 又は) has no such reading, so it is not asked about.
const optionsFor = (words: string[]): string[] | null => {
  const small = words.filter((word) => SMALL_WORDS.has(word));
  if (small.length !== 1) return null;
  if (isAnd(words[0]) === isAnd(words[1])) return [DRAFTING_RULE, OTHER_GROUPING];
  const large = words.find((word) => !SMALL_WORDS.has(word)) ?? "";
  return [groupFirst(small[0]), groupFirst(large)];
};

// いずれか一方 / いずれか一つ groups a choice explicitly, against the drafting rule as often as with it
// Each of the three operands must be a bare noun: non-empty and without hiragana. Hiragana is where a
// choice (旅券のうち一方, 証明書のいずれか一方), a verb (広範囲に及び) or a noun 並び (文字の並びに) hides,
// and any of those can group the operands against the drafting rule or join nothing at all. This
// rejects many sound phrases (これらに代わる書類) on purpose: a missed question costs less than a wrong
// first option.
const HIRAGANA = /[\u3041-\u309F]/;

const operandsOf = (
  sentence: string,
  [first, second]: Connector[],
  { breaks }: Layout,
): string[] => {
  const start = breaks.slice(0, first.start).lastIndexOf(true) + 1;
  const tailBreak = breaks.indexOf(true, second.end);
  const end = tailBreak < 0 ? sentence.length : tailBreak;
  return [
    sentence.slice(start, first.start),
    sentence.slice(first.end, second.start),
    sentence.slice(second.end, end),
  ];
};

const isBareNoun = (operand: string): boolean => operand.length > 0 && !HIRAGANA.test(operand);

const distinctWords = (chain: Connector[]): number => new Set(chain.map(({ word }) => word)).size;

// Asked only in a shape the answers can settle, as far as characters show it: exactly one phrase joins
// different connectors, and it has exactly two. With three (A及びB若しくはC及びD) the drafting rule
// leaves groupings open, and with two such phrases the question could not say which one it means.
const scopeCandidate = (article: Article, sentence: string): Candidate[] => {
  const layout = layoutOf(sentence, NO_QUOTE);
  const chains = chainsIn(sentence, layout).filter((chain) => distinctWords(chain) > 1);
  if (chains.length !== 1 || chains[0].length !== PAIR) return [];
  if (!operandsOf(sentence, chains[0], layout).every(isBareNoun)) return [];
  const words = chains[0].map(({ word }) => word);
  const options = optionsFor(words);
  if (options === null) return [];
  return [
    {
      articles: [article.label],
      kind: "conjunction_scope",
      excerpt: sentence,
      question: `「${sentence}」で、「${words[0]}」「${words[1]}」は、どこで区切って読みますか？`,
      options,
      reason: "どこで区切るかで、条件の組み合わせや、どの語に何がかかるかが変わる",
    },
  ];
};

const PARENTHESIS_DEPTH: Record<string, number> = { "（": 1, "(": 1, "）": -1, ")": -1 };
// A closing mark met outside every quotation closes one that opened before the piece (an article line
// that starts midway through quoted text: 申請書及び領収書又は証明書」と表示する).
const CLOSING_QUOTES = new Set(["」", "』", "”"]);

type Bracketing = { depth: number; quote: QuoteState; dipped: boolean };
const CLOSED: Bracketing = { depth: 0, quote: NO_QUOTE, dipped: false };

// Parentheses counted outside quotations only (入力欄に「（」を入力する).
const bracketingAfter = (sentence: string, start: Bracketing): Bracketing => {
  const { before, end } = quoteStates(sentence, start.quote);
  return sentence.split("").reduce<Bracketing>(
    ({ depth, dipped }, unit, at) => {
      const outside = !isInsideQuote(before[at]);
      const next = outside ? depth + (PARENTHESIS_DEPTH[unit] ?? 0) : depth;
      const strayClose = outside && CLOSING_QUOTES.has(unit);
      return { depth: Math.max(0, next), quote: end, dipped: dipped || next < 0 || strayClose };
    },
    { ...start, quote: end, dipped: false },
  );
};

const isClosed = ({ depth, quote }: Bracketing): boolean => depth === 0 && !isInsideQuote(quote);

type Scan = { candidates: Candidate[]; state: Bracketing };

// One question per sentence. A sentence splitter cuts 申請書（写しを含む。）又は… and
// 「原本を提出する。写しは認めない。」 at the inner 。; a piece that starts or ends inside a parenthesis
// or a quotation is not a whole sentence, so it is not asked about rather than quoted cut or rebuilt.
export const conjunctionCandidates = (article: Article, sentences: string[]): Candidate[] =>
  sentences.reduce<Scan>(
    ({ candidates, state }, sentence) => {
      const next = bracketingAfter(sentence, state);
      if (isClosed(state) && isClosed(next) && !next.dipped) {
        candidates.push(...scopeCandidate(article, sentence));
      }
      return { candidates, state: next };
    },
    { candidates: [], state: CLOSED },
  ).candidates;
