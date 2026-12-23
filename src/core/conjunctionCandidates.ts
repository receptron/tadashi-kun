import type { Article } from "./articles.js";
import type { Candidate } from "./detect.js";

const AND_WORDS = new Set(["及び", "並びに"]);
const CONNECTORS = /及び|並びに|又は|若しくは/g;
// A heuristic phrase boundary, read character by character: punctuation, brackets, and kana that
// are usually particles. It is an approximation — 子ども is cut at も and から is not a boundary.
const PHRASE_BREAK = /[、，,。はがをにでも（）()]/;
const OPEN_QUOTES = new Set(["「", "『"]);
const CLOSE_QUOTES = new Set(["」", "』"]);
const PAIR = 2;

type Connector = { word: string; start: number; end: number };

const connectorsIn = (sentence: string): Connector[] =>
  Array.from(sentence.matchAll(CONNECTORS), (match) => ({
    word: match[0],
    start: match.index,
    end: match.index + match[0].length,
  }));

const hasBreak = (text: string): boolean => PHRASE_BREAK.test(text);

// Connectors that follow each other with no boundary between them form one phrase.
const chainsIn = (sentence: string): Connector[][] =>
  connectorsIn(sentence).reduce<Connector[][]>((chains, connector) => {
    const chain = chains.at(-1);
    const previous = chain?.at(-1);
    if (chain && previous && !hasBreak(sentence.slice(previous.end, connector.start)))
      chain.push(connector);
    else chains.push([connector]);
    return chains;
  }, []);

const quoteDepth = (text: string): number =>
  text
    .split("")
    .reduce(
      (depth, unit) => depth + (OPEN_QUOTES.has(unit) ? 1 : CLOSE_QUOTES.has(unit) ? -1 : 0),
      0,
    );

// A quoted phrase is a name or a text to display (画面に「A及びB又はC」と表示する), not a condition.
const isAsked = (sentence: string, chain: Connector[]): boolean =>
  new Set(chain.map(({ word }) => word)).size > 1 &&
  quoteDepth(sentence.slice(0, chain[0].start)) <= 0;

const unquoted = (operand: string): string =>
  /^「[^「」]*」$/.test(operand) ? operand.slice(1, -1) : operand;

type Phrase = { text: string; operands: string[]; words: string[] };

const phraseOf = (sentence: string, chain: Connector[]): Phrase => {
  const head = sentence.slice(0, chain[0].start).split("");
  const start = head.reduce((last, unit, at) => (hasBreak(unit) ? at : last), -1) + 1;
  const tailStart = chain[chain.length - 1].end;
  const tailBreak = sentence
    .slice(tailStart)
    .split("")
    .findIndex((unit) => hasBreak(unit));
  const end = tailBreak < 0 ? sentence.length : tailStart + tailBreak;
  const bounds = [start, ...chain.flatMap(({ start: from, end: to }) => [from, to]), end];
  const operands = Array.from({ length: chain.length + 1 }, (__unused, at) =>
    unquoted(sentence.slice(bounds[at * PAIR], bounds[at * PAIR + 1])),
  );
  return { text: sentence.slice(start, end), operands, words: chain.map(({ word }) => word) };
};

const isAnd = (word: string): boolean => AND_WORDS.has(word);

// The two groupings of A○B△C, written with the document's own words. Or is inclusive here, as in the
// formulas: 「少なくとも」 keeps the reading where both hold.
const mixedOptions = ([a, b, c]: string[], [first]: string[]): string[] =>
  isAnd(first)
    ? [
        `「${a}」と「${b}」の両方か、「${c}」（少なくとも一方）`,
        `「${a}」と、「${b}」か「${c}」の少なくとも一方`,
      ]
    : [
        `「${a}」か、「${b}」と「${c}」の両方（少なくとも一方）`,
        `「${a}」か「${b}」の少なくとも一方と、「${c}」`,
      ];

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

const scopeCandidate = (article: Article, sentence: string): Candidate[] => {
  const chain = chainsIn(sentence).find((each) => isAsked(sentence, each));
  if (chain === undefined) return [];
  const phrase = phraseOf(sentence, chain);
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

// One question per sentence, about its first phrase that joins two different connectors.
export const conjunctionCandidates = (article: Article, sentences: string[]): Candidate[] =>
  sentences.flatMap((sentence) => scopeCandidate(article, sentence));
