import type { Article } from "./articles.js";
import type { Candidate } from "./detect.js";
import { isInsideQuote, NO_QUOTE, quoteStates, type QuoteState } from "./quoteScan.js";

const AND_WORDS = new Set(["及び", "並びに"]);
// の並びに is the noun 並び (文字の並びに誤りがある), not the connector.
const CONNECTORS = /及び|(?<!の)並びに|又は|若しくは/g;
// A heuristic phrase boundary, read character by character: punctuation, brackets, and kana that
// are usually particles. It is an approximation — 子ども is cut at も and から is not a boundary.
const PHRASE_BREAK = /[、，,。はがをにでも（）()]/;
// に that modifies a noun inside the listed items (各号に掲げる事由) does not end the phrase.
const NOUN_MODIFIER = /に(?=掲げる|定める|規定する|代わる|準ずる)/g;
const PAIR = 2;

// Per UTF-16 unit of one sentence: inside a quotation (its marks included), and a phrase boundary.
type Layout = { quoted: boolean[]; breaks: boolean[]; end: QuoteState };

const layoutOf = (sentence: string, start: QuoteState): Layout => {
  const units = sentence.split("");
  const { before, end } = quoteStates(sentence, start);
  const quoted = units.map(
    (__unit, at) => isInsideQuote(before[at]) || isInsideQuote(before[at + 1] ?? end),
  );
  const modifiers = new Set(Array.from(sentence.matchAll(NOUN_MODIFIER), (match) => match.index));
  const breaks = units.map(
    (unit, at) => !quoted[at] && !modifiers.has(at) && PHRASE_BREAK.test(unit),
  );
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

// The options name the connectors, not the words they join: a boundary read from characters cuts
// operands (これらに代わる書類 → これら), and a grouping written out in words claims an inclusive or
// exclusive reading the sentence may not make.
const mixedOptions = (words: string[]): string[] => {
  const andWord = words.find(isAnd) ?? "";
  const orWord = words.find((word) => !isAnd(word)) ?? "";
  const groupings = [
    `「${andWord}」でつないだものを先にひとまとまりにする`,
    `「${orWord}」でつないだものを先にひとまとまりにする`,
  ];
  // Only 並びに with 若しくは has a drafting rule deciding which is the larger break: 並びに.
  return andWord === "並びに" && orWord === "若しくは" ? [groupings[1], groupings[0]] : groupings;
};

// In Japanese drafting 並びに and 又は join the larger groups, 及び and 若しくは the smaller ones.
const DRAFTING_RULE =
  "「並びに」「又は」を大きな区切り、「及び」「若しくは」を小さな区切りとして読む";
const OTHER_GROUPING = "別の区切り方で読む（どこで区切るかを書き足す）";

const optionsFor = (words: string[]): string[] =>
  words.length === PAIR && isAnd(words[0]) !== isAnd(words[1])
    ? mixedOptions(words)
    : [DRAFTING_RULE, OTHER_GROUPING];

const scopeCandidate = (article: Article, sentence: string, layout: Layout): Candidate[] => {
  const chain = chainsIn(sentence, layout).find(
    (each) => new Set(each.map(({ word }) => word)).size > 1,
  );
  if (chain === undefined) return [];
  const words = chain.map(({ word }) => word);
  const named = [...new Set(words)].map((word) => `「${word}」`).join("");
  return [
    {
      articles: [article.label],
      kind: "conjunction_scope",
      excerpt: sentence,
      question: `「${sentence}」で、${named}は、どこで区切って読みますか？`,
      options: optionsFor(words),
      reason: "どこで区切るかで、条件の組み合わせや、どの語に何がかかるかが変わる",
    },
  ];
};

const PARENTHESIS_DEPTH: Record<string, number> = { "（": 1, "(": 1, "）": -1, ")": -1 };

type Joined = { sentences: string[]; open: string[]; depth: number; quote: QuoteState };

// A sentence splitter cuts 申請書（写しを含む。）又は… and 「原本を提出する。写しは認めない。」 at the
// inner 。; join the pieces back while a parenthesis or a quotation is open, counting parentheses
// only outside quotations (入力欄に「（」を入力する). A piece still open at the article end is dropped:
// its sentence is not known, so no question quotes it.
const joinOpenPieces = (sentences: string[]): string[] =>
  sentences.reduce<Joined>(
    ({ sentences: done, open, depth, quote }, sentence) => {
      const { before, end } = quoteStates(sentence, quote);
      const next = sentence
        .split("")
        .reduce(
          (level, unit, at) =>
            isInsideQuote(before[at]) ? level : Math.max(0, level + (PARENTHESIS_DEPTH[unit] ?? 0)),
          depth,
        );
      open.push(sentence);
      if (next > 0 || isInsideQuote(end)) return { sentences: done, open, depth: next, quote: end };
      done.push(open.join(""));
      return { sentences: done, open: [], depth: 0, quote: end };
    },
    { sentences: [], open: [], depth: 0, quote: NO_QUOTE },
  ).sentences;

type Scan = { candidates: Candidate[]; quote: QuoteState };

// One question per sentence, about its first phrase that joins two different connectors. Whether a
// quotation is open carries over from the sentences before: 「次のいずれか。A及びB又はC」.
export const conjunctionCandidates = (article: Article, sentences: string[]): Candidate[] =>
  joinOpenPieces(sentences).reduce<Scan>(
    ({ candidates, quote }, sentence) => {
      const layout = layoutOf(sentence, quote);
      candidates.push(...scopeCandidate(article, sentence, layout));
      return { candidates, quote: layout.end };
    },
    { candidates: [], quote: NO_QUOTE },
  ).candidates;
