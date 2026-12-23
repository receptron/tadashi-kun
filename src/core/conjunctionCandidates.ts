import type { Article } from "./articles.js";
import type { Candidate } from "./detect.js";

const AND_WORDS = new Set(["及び", "並びに"]);
const CONNECTORS = /及び|並びに|又は|若しくは/g;
// A heuristic phrase boundary, read character by character: punctuation, brackets, and kana that
// are usually particles. It is an approximation — 子ども is cut at も and から is not a boundary.
const PHRASE_BREAK = /[、，,。はがをにでも（）()]/;
// に that modifies a noun inside the listed items (各号に掲げる事由) does not end the phrase.
const NOUN_MODIFIER = /に(?=掲げる|定める|規定する)/g;
const OPEN_QUOTES = new Set(["「", "『"]);
const CLOSE_QUOTES = new Set(["」", "』"]);
const STRAIGHT_QUOTES = new Set(['"', "＂"]);
const QUOTED_OPERAND = /^(?:「[^「」]*」|"[^"]*"|＂[^＂]*＂)$/;
const PAIR = 2;

type QuoteState = { depth: number; straight: boolean };

const NO_QUOTE: QuoteState = { depth: 0, straight: false };

const stepQuote = (state: QuoteState, unit: string): QuoteState => {
  if (OPEN_QUOTES.has(unit)) return { ...state, depth: state.depth + 1 };
  if (CLOSE_QUOTES.has(unit)) return { ...state, depth: Math.max(0, state.depth - 1) };
  return STRAIGHT_QUOTES.has(unit) ? { ...state, straight: !state.straight } : state;
};

const isInside = (state: QuoteState): boolean => state.depth > 0 || state.straight;

// Per UTF-16 unit of one sentence: inside a quotation (its marks included), and a phrase boundary.
type Layout = { quoted: boolean[]; breaks: boolean[]; end: QuoteState };

const layoutOf = (sentence: string, start: QuoteState): Layout => {
  const units = sentence.split("");
  const after = units.reduce<QuoteState[]>((states, unit) => {
    states.push(stepQuote(states.at(-1) ?? start, unit));
    return states;
  }, []);
  const quoted = units.map(
    (__unit, at) => isInside(at === 0 ? start : after[at - 1]) || isInside(after[at]),
  );
  const modifiers = new Set(Array.from(sentence.matchAll(NOUN_MODIFIER), (match) => match.index));
  const breaks = units.map(
    (unit, at) => !quoted[at] && !modifiers.has(at) && PHRASE_BREAK.test(unit),
  );
  return { quoted, breaks, end: after.at(-1) ?? start };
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

const unquoted = (operand: string): string =>
  QUOTED_OPERAND.test(operand) ? operand.slice(1, -1) : operand;

type Phrase = { text: string; operands: string[]; words: string[] };

const phraseOf = (sentence: string, chain: Connector[], { breaks }: Layout): Phrase => {
  const start = breaks.slice(0, chain[0].start).lastIndexOf(true) + 1;
  const tailBreak = breaks.indexOf(true, chain[chain.length - 1].end);
  const end = tailBreak < 0 ? sentence.length : tailBreak;
  const bounds = [start, ...chain.flatMap(({ start: from, end: to }) => [from, to]), end];
  const operands = Array.from({ length: chain.length + 1 }, (__unused, at) =>
    unquoted(sentence.slice(bounds[at * PAIR], bounds[at * PAIR + 1])),
  );
  return { text: sentence.slice(start, end), operands, words: chain.map(({ word }) => word) };
};

const isAnd = (word: string): boolean => AND_WORDS.has(word);

// The two groupings of A○B△C in the document's own words, the and grouped first, then the or. Or is
// inclusive, as in the formulas: 「少なくとも」 keeps the reading where both hold. Only 並びに with
// 若しくは has a drafting rule making the and the larger break, so there the or grouping comes first.
const mixedOptions = ([a, b, c]: string[], [first, second]: string[]): string[] => {
  const groupings = isAnd(first)
    ? [
        `「${a}」と「${b}」の両方か、「${c}」（少なくとも一方）`,
        `「${a}」と、「${b}」か「${c}」の少なくとも一方`,
      ]
    : [
        `「${a}」か、「${b}」と「${c}」の両方（少なくとも一方）`,
        `「${a}」か「${b}」の少なくとも一方と、「${c}」`,
      ];
  const orInside = [first, second].includes("並びに") && [first, second].includes("若しくは");
  return orInside ? [groupings[1], groupings[0]] : groupings;
};

// In Japanese drafting 並びに and 又は join the larger groups, 及び and 若しくは the smaller ones.
const DRAFTING_RULE =
  "「並びに」「又は」を大きな区切り、「及び」「若しくは」を小さな区切りとして読む";
const OTHER_GROUPING = "別の区切り方で読む（どこで区切るかを書き足す）";

const isThreeParts = ({ operands, words }: Phrase): boolean =>
  words.length === PAIR && operands.every((operand) => operand.length > 0);

const optionsFor = (phrase: Phrase): string[] =>
  isThreeParts(phrase) && isAnd(phrase.words[0]) !== isAnd(phrase.words[1])
    ? mixedOptions(phrase.operands, phrase.words)
    : [DRAFTING_RULE, OTHER_GROUPING];

const scopeCandidate = (article: Article, sentence: string, layout: Layout): Candidate[] => {
  const chain = chainsIn(sentence, layout).find(
    (each) => new Set(each.map(({ word }) => word)).size > 1,
  );
  if (chain === undefined) return [];
  const phrase = phraseOf(sentence, chain, layout);
  return [
    {
      articles: [article.label],
      kind: "conjunction_scope",
      excerpt: sentence,
      question: `「${phrase.text}」は、どこで区切って読みますか？`,
      options: optionsFor(phrase),
      reason: "どこで区切るかで、条件の組み合わせや、どの語に何がかかるかが変わる",
    },
  ];
};

type Scan = { candidates: Candidate[]; quote: QuoteState };

// One question per sentence, about its first phrase that joins two different connectors. Whether a
// quotation is open carries over from the sentences before: 「次のいずれか。A及びB又はC」.
export const conjunctionCandidates = (article: Article, sentences: string[]): Candidate[] =>
  sentences.reduce<Scan>(
    ({ candidates, quote }, sentence) => {
      const layout = layoutOf(sentence, quote);
      candidates.push(...scopeCandidate(article, sentence, layout));
      return { candidates, quote: layout.end };
    },
    { candidates: [], quote: NO_QUOTE },
  ).candidates;
