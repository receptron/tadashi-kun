import type { Article } from "./articles.js";
import type { Candidate } from "./detect.js";

const AND_WORDS = new Set(["及び", "並びに"]);
const CONNECTORS = /及び|並びに|又は|若しくは/g;
// A comma, a particle or a bracket between two connectors usually puts them in different phrases
// (社員及び契約社員は、出張又は研修のとき), where neither decides how far the other one reaches.
const PHRASE_BREAK = /[、，,。はがをにでも（）()「」]/;
// In Japanese drafting 並びに and 又は join the larger groups, 及び and 若しくは the smaller ones.
const LARGER_WORD = new Map([
  ["及び", "並びに"],
  ["並びに", "並びに"],
  ["又は", "又は"],
  ["若しくは", "又は"],
]);
const SMALLER_WORD = new Map([
  ["並びに", "及び"],
  ["又は", "若しくは"],
]);

type Connector = { word: string; start: number; end: number };

const connectorsIn = (sentence: string): Connector[] =>
  Array.from(sentence.matchAll(CONNECTORS), (match) => ({
    word: match[0],
    start: match.index,
    end: match.index + match[0].length,
  }));

const isScopePair = (sentence: string, first: Connector, second: Connector): boolean =>
  first.word !== second.word && !PHRASE_BREAK.test(sentence.slice(first.end, second.start));

const scopePair = (sentence: string): [Connector, Connector] | null => {
  const connectors = connectorsIn(sentence);
  const at = connectors.findIndex(
    (connector, index) => index > 0 && isScopePair(sentence, connectors[index - 1], connector),
  );
  return at < 0 ? null : [connectors[at - 1], connectors[at]];
};

const isMixed = (first: string, second: string): boolean =>
  AND_WORDS.has(first) !== AND_WORDS.has(second);

// The two groupings of A○B△C, written out with A, B and C so the reader can match them to the text.
const mixedOptions = (first: string, second: string): string[] => {
  const andWord = AND_WORDS.has(first) ? first : second;
  const orWord = AND_WORDS.has(first) ? second : first;
  const andFirst = AND_WORDS.has(first);
  return [
    `「${andWord}」で結んだものを先にまとめる（${andFirst ? "AとBの両方、またはC" : "A、またはBとCの両方"}）`,
    `「${orWord}」で結んだものを先にまとめる（${andFirst ? "Aと、BかCのどちらか" : "AかBのどちらかと、C"}）`,
  ];
};

const sameFamilyOptions = (word: string): string[] => {
  const larger = LARGER_WORD.get(word) ?? word;
  const smaller = SMALLER_WORD.get(larger) ?? word;
  return [
    `「${larger}」で大きく区切り、「${smaller}」で結んだものをひとまとまりとして読む`,
    "別の区切り方で読む（どこで区切るかを書き足す）",
  ];
};

const scopeCandidate = (article: Article, sentence: string): Candidate[] => {
  const pair = scopePair(sentence);
  if (pair === null) return [];
  const [first, second] = pair.map(({ word }) => word);
  return [
    {
      articles: [article.label],
      kind: "conjunction_scope",
      excerpt: sentence,
      question: `「${sentence}」で、「${first}」と「${second}」は、どこまでを結びますか？`,
      options: isMixed(first, second) ? mixedOptions(first, second) : sameFamilyOptions(first),
      reason: "どこで区切るかで、条件の組み合わせや、どの語に何がかかるかが変わる",
    },
  ];
};

const ALIAS = /以下[、，]?(?:([^「」。、，]+?)において)?「([^「」]+)」という/g;
const DEFINITION = /(?:([^「」。、，]+?)において)?「([^「」]+)」とは[^。]*?をいう/g;

type DefinedTerm = { term: string; scope: string | null; excerpt: string };

const definedTerms = (sentence: string): DefinedTerm[] => [
  ...Array.from(sentence.matchAll(ALIAS), (match) => ({
    term: match[2],
    scope: match[1] ?? null,
    excerpt: match[0],
  })),
  ...Array.from(sentence.matchAll(DEFINITION), (match) => ({
    term: match[2],
    scope: match[1] ?? null,
    excerpt: match[0],
  })),
];

const definitionCandidate = (
  article: Article,
  { term, scope, excerpt }: DefinedTerm,
): Candidate => ({
  articles: [article.label],
  kind: "defined_term",
  excerpt,
  question: `「${term}」は、${scope ?? "この文章"}の中では、ここで決めた意味で使いますか？`,
  options: [
    "はい、ここで決めた意味で使う",
    "いいえ、指すものか使う範囲が違う（どう違うかを書き足す）",
  ],
  reason: "決めた言葉がほかの条文で同じものを指すかどうかで、条文どうしのつながりが変わる",
});

const firstOfEachTerm = (terms: DefinedTerm[]): DefinedTerm[] =>
  terms.filter((entry, at) => terms.findIndex((other) => other.term === entry.term) === at);

export const wordingCandidates = (article: Article, sentences: string[]): Candidate[] => [
  ...sentences.flatMap((sentence) => scopeCandidate(article, sentence)),
  ...firstOfEachTerm(sentences.flatMap(definedTerms)).map((term) =>
    definitionCandidate(article, term),
  ),
];
