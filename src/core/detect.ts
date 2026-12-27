import type { Article } from "./articles.js";
import { discretionPhrases } from "./discretion.js";
import { withoutCitedProvisos } from "./proviso.js";
import { splitSentences } from "./articles.js";
import { PARTY } from "./documentKind.js";
import {
  ADD_CONDITION,
  ADD_DEADLINE,
  ADD_EXCEPTION,
  ADD_MEMBERS,
  ADD_NUMBER,
  ADD_PERMISSION_CONDITION,
} from "./writeIns.js";
import { ACTOR_SUFFIX, documentSubjects, listedActorsIn } from "./documentActors.js";
import {
  definedTermCandidates,
  definitionContextsAtLineStarts,
  type DefinitionContext,
} from "./definedTermCandidates.js";

export type Token = {
  surface: string;
  pos: string;
  posDetail1: string;
  posDetail2?: string;
  basicForm: string;
};

export type Tokenize = (text: string) => Token[];

export type Candidate = {
  articles: string[];
  kind: string;
  excerpt: string;
  question: string;
  options: string[];
  reason: string;
};

// Words that mark who acts when followed by は or が.
const SUBJECT_NOUNS = [
  "社員",
  "従業員",
  "職員",
  "上長",
  "所属長",
  "会社",
  "本人",
  "申請者",
  "担当者",
  "総務部",
  "経理部",
  "人事部",
];
// Customers and contract parties are offered as answers but never silence a question: a sentence
// is often about them rather than done by them (死亡した顧客は名簿から削除する).
const ACTOR_NOUNS = [
  ...SUBJECT_NOUNS,
  "委託者",
  "受託者",
  "当社",
  "お客様",
  "顧客",
  "買主",
  "売主",
  "貸主",
  "借主",
  "学生",
  "生徒",
  "教員",
];
const RECIPIENT_VERBS = new Set(["申請", "提出", "報告", "届出", "届け出", "連絡", "相談", "通知"]);
const NON_ACTION_VERBS = new Set(["要する", "ある", "なる", "いる", "できる", "おる"]);
const TIME_NOUNS = new Set([
  "事前",
  "事後",
  "前",
  "後",
  "当日",
  "速やか",
  "直ち",
  "早急",
  "期限",
  "同時",
]);
const MIN_OPTIONS = 2;
const MAX_OPTIONS = 4;

type TextPattern = {
  kind: string;
  pattern: RegExp;
  question: (match: string) => string;
  options: string[];
  reason: string;
};

const TEXT_PATTERNS: TextPattern[] = [
  {
    kind: "permission",
    pattern:
      /要しない|必要としない|必要はない|しなくてもよい|しなくてよい|なくてもよい|なくてよい/g,
    question: (match) => `「${match}」はどちらの意味ですか？`,
    options: ["手続きや行為そのものがなく、誰もしない", "してもしなくてもよい"],
    reason: "「しなくてよい」と「してはならない・しない」のどちらにも読める",
  },
  {
    kind: "permission",
    // Only a sentence that ends in it allows something: 「できる者」「できる書類」「できる限り」 do not.
    pattern:
      /(?:(?<!なく)てもよい(?:です)?|ことができ(?:る|ます)|でき(?:る|ます)|差し?支え(?:ない|ありません))(?:(?:もの|こと)と(?:する|します))?(?=(?:[ \t\u3000]*[（(][^（）()]*[）)])?(?:。|$))/g,
    question: (match) => `「${match}」は、いつでもそうしてよいのですか？`,
    options: ["いつでもしてよい（条件はない）", ADD_PERMISSION_CONDITION],
    reason: "いつしてよいかがはっきりしない（できることを書いただけのこともある）",
  },
  {
    kind: "exception",
    // Every 限り limits a rule except the few that mean "as far as possible" or "there is a limit" (限りがある・限りのある).
    // 〜ができる限り・確認できる限り name a condition; できる限り・可能な限り alone mean "as far as possible".
    pattern:
      /除き|除く|(?:この|その)限り(?:で(?:は)?ない|にあらず)?|限り(?=において|で、)|(?:(?<=ができる|確認できる)|(?<!できる|出来る|可能な|能う))限り(?=は(?!っきり|やく|やめ))|(?<=ができる|確認できる)限り(?=、)|(?<!できる|出来る|可能な|能う)限り(?!なく|が|のある)|ただし|但し/,
    question: (match) => `「${match}」で外す範囲は、この条文だけですか？ほかの条文にも及びますか？`,
    options: ["この条文だけ", "ほかの条文にも及ぶ"],
    reason: "例外がどの条文まで及ぶかが書かれていない",
  },
  {
    kind: "hedge",
    pattern: /原則として|原則|通常|必要に応じて|適宜|場合によっては/,
    question: (match) => `「${match}」の例外は、どんな場合ですか？`,
    options: [ADD_EXCEPTION, "例外はない（いつも成り立つ）"],
    reason: "例外がどこまで許されるかが決まっていない",
  },
  {
    kind: "vague_deadline",
    pattern: /速やかに|遅滞なく|直ちに|ただちに|早急に|できるだけ早く|なるべく早く/g,
    question: (match) => `「${match}」は、具体的にいつまでですか？`,
    options: [ADD_DEADLINE, "期限は決めない（目安でよい）"],
    reason: "期限がはっきりせず、守ったかどうかを決められない",
  },
  {
    kind: "vague_quantity",
    pattern:
      /(?<!の)程度|おおむね|概ね|若干|多少|(?<![0-9０-９][0-9０-９,，.．]*[\s\u3000]*(?:万|千|百)?(?:円|ドル|ポイント|日分|時間分|か月分|ヶ月分|個|点|台))相当の|相当数/g,
    question: (match) => `「${match}」は、どれだけを指しますか？`,
    options: [ADD_NUMBER, "数は決めない（目安でよい）"],
    reason: "量がはっきりせず、足りているかどうかを決められない",
  },
  {
    kind: "negation_scope",
    pattern: /(全員|すべて|全て|いずれも)[^。]*(?<!なければなら|なくてはなら)(ない|ません)/,
    question: () => "否定はどこまでかかりますか？",
    options: ["一つも〜しない", "全部が〜するわけではない"],
    reason: "「全員」と否定が同じ文にあり、否定のかかる範囲が二通りに読める",
  },
];

// Asked in this order, which numbers the questions: permissions and exceptions, then decisions.
const isBeforeDiscretion = (entry: TextPattern): boolean =>
  entry.kind === "permission" || entry.kind === "exception";

// Each distinct wording gets its own question: 「速やかに」 and 「直ちに」 may need different answers.
const distinctMatches = (pattern: RegExp, text: string): string[] =>
  pattern.global
    ? [...new Set(Array.from(text.matchAll(pattern), (match) => match[0]))]
    : [pattern.exec(text)?.[0] ?? ""].filter((match) => match !== "");

const DISCRETION = {
  kind: "discretion",
  question: (match: string) => `「${match}」は、どんなときにそうしますか？`,
  options: [ADD_CONDITION, "決めた条件はない（その時の判断に任せる）"],
  reason: "するかどうかを決める条件が書かれていない",
} as const;

type DiscretionPlace = {
  sentence: string;
  phrase: string;
  nth: number;
  written: number;
  complement: boolean;
};

const timesWritten = (text: string, words: string): number => text.split(words).length - 1;

// A sentence written twice is one place. The same words twice in one sentence are counted as
// written, so 「2か所目」 points at the second one in the sentence even when the first is not asked.
const discretionPlaces = (sentences: TokenizedSentence[]): DiscretionPlace[] => {
  const places = sentences.flatMap(({ sentence, tokens }) =>
    discretionPhrases(tokens).map(({ phrase, before, complement }) => ({
      sentence,
      phrase,
      nth: timesWritten(before, phrase) + 1,
      written: timesWritten(sentence, phrase),
      complement,
    })),
  );
  const keys = places.map(({ sentence, phrase, nth }) => JSON.stringify([sentence, phrase, nth]));
  return places.filter((_, index) => keys.indexOf(keys[index] ?? "") === index);
};

// Quoted with its sentence when the same words are written anywhere else in the article, asked or not.
const placeQuestion = (place: DiscretionPlace, sentences: string[]): string => {
  const elsewhere = sentences.some(
    (sentence) => sentence !== place.sentence && sentence.includes(place.phrase),
  );
  if (!elsewhere && place.written < 2 && !place.complement)
    return DISCRETION.question(place.phrase);
  const count = place.written > 1 ? `（${place.nth}か所目）` : "";
  return `「${place.sentence}」の${DISCRETION.question(place.phrase)}${count}`;
};

const discretionCandidates = (article: Article, sentences: TokenizedSentence[]): Candidate[] => {
  const places = discretionPlaces(sentences);
  return places.map((place) => ({
    articles: [article.label],
    kind: DISCRETION.kind,
    excerpt: place.phrase,
    question: placeQuestion(
      place,
      sentences.map(({ sentence }) => sentence),
    ),
    options: [...DISCRETION.options],
    reason: DISCRETION.reason,
  }));
};

// Only the exception search reads the text with cited provisos blanked out; every other excerpt
// is quoted from the text as written.
const textCandidates = (
  article: Article,
  provisoText: string,
  patterns: TextPattern[],
): Candidate[] =>
  patterns.flatMap((entry) =>
    distinctMatches(entry.pattern, entry.kind === "exception" ? provisoText : article.text).map(
      (match) => ({
        articles: [article.label],
        kind: entry.kind,
        excerpt: match,
        question: entry.question(match),
        options: entry.options,
        reason: entry.reason,
      }),
    ),
  );

// 等 is a word of its own in 売上等 or 交通費等, but part of the word in 平等 or 一等.
const OPEN_LIST_WORDS = new Set(["等", "など"]);

// Each list gets its own question, quoted with its sentence.
type ListPlace = { sentence: string; word: string };

const listPlaces = (sentences: TokenizedSentence[]): ListPlace[] =>
  sentences.flatMap(({ sentence, tokens }) =>
    tokens
      .filter((token) => OPEN_LIST_WORDS.has(token.surface))
      .map((token) => ({ sentence, word: token.surface })),
  );

const openListCandidates = (article: Article, sentences: TokenizedSentence[]): Candidate[] =>
  listPlaces(sentences).map(({ sentence, word }) => ({
    articles: [article.label],
    kind: "open_list",
    excerpt: sentence,
    question: `「${sentence}」の「${word}」には、挙げたもの以外も入りますか？`,
    options: ["挙げたものだけ", ADD_MEMBERS],
    reason: "挙げたものだけか、ほかも含むかが二通りに読める",
  }));

const isActorNoun = (token: Token | undefined): boolean =>
  token?.pos === "名詞" &&
  (SUBJECT_NOUNS.includes(token.surface) || ACTOR_SUFFIX.test(token.surface));

// A が-marked actor counts as the subject of the final action only in one permitted shape, read
// from parts of speech rather than word lists: between them stand only noun phrases that end in a
// case particle (旅費を, 上長へ), adverbs, and commas after a particle; and after the action come
// only endings (しなければならない, してください). Anything else may be a clause with its own actor
// — 到着次第、 死亡直後に 不在、 作成した文書を — and asks. This deliberately asks about some
// sentences that do name the actor, such as 社員が出張する場合は申請する.
const STRAIGHT_QUOTES = new Set(['"', "＂"]);
const CASE_PARTICLES = new Set(["を", "に", "へ", "から", "まで", "より"]);
const PLAIN_NOUNS = new Set(["一般", "固有名詞", "サ変接続", "代名詞", "数"]);

const isPlainNoun = (token: Token | undefined): boolean =>
  token?.pos === "名詞" && PLAIN_NOUNS.has(token.posDetail1);

// 総務部へ and 申請書を name a place or a thing; 入院中に, 不在時、 and 到着次第 set a time, and the
// dictionary marks those time words as usable like adverbs (副詞可能).
const isPlainSuffix = (token: Token): boolean =>
  token.pos === "名詞" && token.posDetail1 === "接尾" && token.posDetail2 !== "副詞可能";

const isCaseParticle = (token: Token | undefined): boolean =>
  token?.pos === "助詞" && CASE_PARTICLES.has(token.surface);

// 来店直前に, 到着寸前まで and 来店直前から set a time around an event, though the dictionary tags
// 直前 as plain; an object (…を) is not a time.
const isAroundEvent = (token: Token, previous: Token, beforePrevious: Token | undefined): boolean =>
  token.surface !== "を" &&
  beforePrevious?.posDetail1 === "サ変接続" &&
  previous.posDetail1 !== "サ変接続";

// 結果を and 内容を are objects even though the dictionary also lets 結果 stand as an adverb.
const isObjectNoun = (token: Token, next: Token | undefined): boolean =>
  token.pos === "名詞" && token.posDetail1 === "副詞可能" && next?.surface === "を";

// 業務の結果を is one noun phrase. After an event noun it is a clause of its own (担当の案件,
// 甲 being in charge), and 不在のため asks anyway because ため is not a plain noun.
const isNounLink = (token: Token, previous: Token | undefined): boolean =>
  token.surface === "の" &&
  token.posDetail1 === "連体化" &&
  isPlainNoun(previous) &&
  previous?.posDetail1 !== "サ変接続";

const isPlainStep = (tokens: Token[], at: number): boolean => {
  const [token, previous, next] = [tokens[at], tokens[at - 1], tokens[at + 1]];
  if (isPlainNoun(token) || isPlainSuffix(token) || isObjectNoun(token, next)) return true;
  if (isCaseParticle(token))
    return previous?.pos === "名詞" && !isAroundEvent(token, previous, tokens[at - 2]);
  if (token.pos === "記号" && token.posDetail1 === "読点") return previous?.pos !== "名詞";
  return isNounLink(token, previous) || token.pos === "副詞";
};

// Where the last action phrase starts and ends: 申請(する), 持ち帰る, or 無効(に)(する).
type ActionSpan = { start: number; end: number };

const isComplement = (token: Token | undefined): boolean =>
  token !== undefined &&
  (isPlainNoun(token) || isPlainSuffix(token) || token.posDetail1 === "形容動詞語幹");

const isComplementAction = (tokens: Token[], at: number): boolean =>
  tokens[at].pos === "動詞" &&
  tokens[at].basicForm === "する" &&
  tokens[at - 1]?.pos === "助詞" &&
  (tokens[at - 1].surface === "に" || tokens[at - 1].surface === "と") &&
  isComplement(tokens[at - 2]);

// 報告する方針とする wraps the real action 報告する, which keeps its recipient question.
const isVerbPart = (token: Token | undefined): boolean =>
  token?.pos === "動詞" || token?.pos === "助動詞";

// 振込先とする names the whole noun run 振込先, not just its suffix 先.
const complementStart = (tokens: Token[], last: number): number =>
  last > 0 && isComplement(tokens[last - 1]) ? complementStart(tokens, last - 1) : last;

const actionAt = (tokens: Token[], at: number): ActionSpan | null => {
  const token = tokens[at];
  if (isActionNoun(token, tokens[at + 1])) return { start: at, end: at + 1 };
  if (isComplementAction(tokens, at)) {
    const start = complementStart(tokens, at - 2);
    return isVerbPart(tokens[start - 1]) ? null : { start, end: at };
  }
  const isVerb = token.pos === "動詞" && token.posDetail1 === "自立" && token.basicForm !== "する";
  return isVerb ? { start: at, end: at } : null;
};

export const lastAction = (tokens: Token[]): ActionSpan | null =>
  tokens.reduce<ActionSpan | null>((last, __token, at) => actionAt(tokens, at) ?? last, null);

const isEnding = (token: Token): boolean =>
  ["動詞", "助動詞", "記号"].includes(token.pos) ||
  (token.pos === "助詞" && (token.posDetail1 === "接続助詞" || token.surface === "と")) ||
  (token.pos === "名詞" && token.posDetail1 === "非自立");

const governsFinalAction = (tokens: Token[], index: number): boolean => {
  const action = lastAction(tokens);
  if (action === null || action.start <= index) return false;
  const between = tokens.slice(index + 1, action.start);
  const plain = between.every((__token, at) => isPlainStep(tokens, index + 1 + at));
  return plain && tokens.slice(action.end + 1).every(isEnding);
};

// 「甲は契約を解除する」と記載する: a topic inside a quotation is not the one who writes it.
const quoteStep = (token: Token): number =>
  token.posDetail1 === "括弧開" ? 1 : token.posDetail1 === "括弧閉" ? -1 : 0;

// How many quotations are open, counted over the sentences before this one too: in
// 「利用は自由。甲は無料」と表示する the second sentence starts inside the quotation.
type QuoteState = { depth: number; straight: number };

const NO_QUOTE: QuoteState = { depth: 0, straight: 0 };

const quoteStateAfter = (tokens: Token[], start: QuoteState): QuoteState =>
  tokens.reduce(
    (state, token) => ({
      depth: state.depth + quoteStep(token),
      straight: state.straight + (STRAIGHT_QUOTES.has(token.surface) ? 1 : 0),
    }),
    start,
  );

const isQuoted = (tokens: Token[], index: number, start: QuoteState): boolean => {
  const state = quoteStateAfter(tokens.slice(0, index), start);
  return state.depth > 0 || state.straight % 2 === 1;
};

// Every rule here only narrows the one the regulation detector always used (an actor word right
// before は or が), so no sentence goes quieter than it did there.
const isSubjectMarker = (tokens: Token[], index: number, quote: QuoteState): boolean => {
  const token = tokens[index];
  if (token.pos !== "助詞" || !isActorNoun(tokens[index - 1])) return false;
  if (token.surface === "は") return !isQuoted(tokens, index, quote);
  return token.surface === "が" && governsFinalAction(tokens, index);
};

const hasSubject = (tokens: Token[], quote: QuoteState): boolean =>
  tokens.some((__token, index) => isSubjectMarker(tokens, index, quote));

const isActionNoun = (token: Token, next: Token | undefined): boolean =>
  token.posDetail1 === "サ変接続" && next !== undefined && next.basicForm === "する";

export const mainVerb = (tokens: Token[]): string | null => {
  const verbs = tokens.flatMap((token, index) => {
    if (isActionNoun(token, tokens[index + 1])) return [`${token.surface}する`];
    const isVerb = token.pos === "動詞" && token.posDetail1 === "自立";
    return isVerb && token.basicForm !== "する" ? [token.basicForm] : [];
  });
  return verbs.length > 0 ? verbs[verbs.length - 1] : null;
};

const isActionVerb = (verb: string): boolean => !NON_ACTION_VERBS.has(verb);

const isRecipientMarker = (token: Token, previous: Token | undefined): boolean =>
  token.pos === "助詞" &&
  (token.surface === "に" || token.surface === "へ") &&
  !(previous !== undefined && TIME_NOUNS.has(previous.surface));

const hasRecipient = (tokens: Token[]): boolean =>
  tokens.some((token, index) => isRecipientMarker(token, tokens[index - 1]));

const needsRecipient = (verb: string | null, tokens: Token[]): boolean =>
  verb !== null && RECIPIENT_VERBS.has(verb.replace(/する$/, "")) && !hasRecipient(tokens);

const PARTIES = ["甲", "乙", "丙"];

const namedParties = (text: string): string[] =>
  PARTIES.filter((party) => new RegExp(PARTY.source.replace("[甲乙丙]", party)).test(text));

// 甲・乙・丙 come first so a contract's parties are never crowded out.
const actorOptions = (text: string, names: readonly string[]): string[] => {
  const found = [...new Set([...namedParties(text), ...names])];
  const padded = [...found, ...["会社", "本人"].filter((noun) => !found.includes(noun))];
  return padded.slice(0, Math.max(MIN_OPTIONS, Math.min(MAX_OPTIONS, found.length)));
};

// Who acts and to whom are offered apart: the one who reports is rarely the one reported to, so
// only the answers to 「誰が」 put the text's subjects before the listed words.
export type Actors = { subject: string[]; recipient: string[] };

export const actorChoices = (text: string, sentences: readonly Token[][]): Actors => {
  const listed = listedActorsIn(sentences, ACTOR_NOUNS);
  return {
    subject: actorOptions(text, [...documentSubjects(sentences), ...listed]),
    recipient: actorOptions(text, listed),
  };
};

const sentenceCandidates = (
  article: Article,
  { sentence, tokens, quote }: TokenizedSentence,
  actors: Actors,
): Candidate[] => {
  const verb = mainVerb(tokens);
  const subject: Candidate[] =
    verb && isActionVerb(verb) && !hasSubject(tokens, quote)
      ? [
          {
            articles: [article.label],
            kind: "missing_subject",
            excerpt: sentence,
            question: `「${verb}」のは誰ですか？`,
            options: actors.subject,
            reason: "誰がするかを確かめられない",
          },
        ]
      : [];
  const recipient: Candidate[] = needsRecipient(verb, tokens)
    ? [
        {
          articles: [article.label],
          kind: "missing_recipient",
          excerpt: sentence,
          question: `誰に「${verb}」のですか？`,
          options: actors.recipient,
          reason: "相手が書かれていない",
        },
      ]
    : [];
  return [...subject, ...recipient];
};

type TokenizedSentence = { sentence: string; tokens: Token[]; quote: QuoteState };

// A saved answer is keyed by its question, so two places in one article that would ask the same
// question get the sentence quoted, and then a count if the sentence itself repeats.
const questionCounts = (candidates: Candidate[]): Map<string, number> =>
  candidates.reduce(
    (counts, { question }) => counts.set(question, (counts.get(question) ?? 0) + 1),
    new Map<string, number>(),
  );

const withSentence = (candidate: Candidate): Candidate =>
  candidate.question.startsWith(`「${candidate.excerpt}」`)
    ? candidate
    : { ...candidate, question: `「${candidate.excerpt}」で、${candidate.question}` };

const withCounts = (candidates: Candidate[]): Candidate[] => {
  const totals = questionCounts(candidates);
  const seen = new Map<string, number>();
  return candidates.map((candidate) => {
    const nth = (seen.get(candidate.question) ?? 0) + 1;
    seen.set(candidate.question, nth);
    if ((totals.get(candidate.question) ?? 0) < 2) return candidate;
    return { ...candidate, question: `${candidate.question}（${nth}か所目）` };
  });
};

const distinguishRepeats = (candidates: Candidate[]): Candidate[] => {
  const totals = questionCounts(candidates);
  return withCounts(
    candidates.map((candidate) =>
      (totals.get(candidate.question) ?? 0) > 1 ? withSentence(candidate) : candidate,
    ),
  );
};

// Each sentence keeps its own questions; only whether it starts inside a quotation carries over.
const tokenizeSentences = (text: string, tokenize: Tokenize): TokenizedSentence[] =>
  splitSentences(text).reduce<TokenizedSentence[]>((done, sentence) => {
    const last = done.at(-1);
    const quote = last === undefined ? NO_QUOTE : quoteStateAfter(last.tokens, last.quote);
    done.push({ sentence, tokens: tokenize(sentence), quote });
    return done;
  }, []);

// An item's first sentence is also read as the line was written, number included: in ①来る, 来る is a
// verb, alone it is not, and the regulation detector asked about it. Any question either asks stays.
const withLineReading = (
  article: Article,
  first: TokenizedSentence,
  tokenize: Tokenize,
): TokenizedSentence[] => {
  const written = article.line === undefined ? undefined : splitSentences(article.line)[0];
  return written === undefined ? [first] : [first, { ...first, tokens: tokenize(written) }];
};

const uniqueQuestions = (candidates: Candidate[]): Candidate[] =>
  candidates.filter(
    (candidate, at) =>
      candidates.findIndex(
        (other) => other.kind === candidate.kind && other.question === candidate.question,
      ) === at,
  );

const sentencesCandidates = (
  article: Article,
  sentences: TokenizedSentence[],
  tokenize: Tokenize,
  actors: Actors,
): Candidate[] => {
  const [first, ...rest] = sentences;
  if (first === undefined) return [];
  const readings = withLineReading(article, first, tokenize);
  const fromFirst = readings.flatMap((reading) => sentenceCandidates(article, reading, actors));
  return [
    ...uniqueQuestions(fromFirst),
    ...rest.flatMap((sentence) => sentenceCandidates(article, sentence, actors)),
  ];
};

const articleCandidates = (
  article: Article,
  read: { tokenize: Tokenize; sentences: TokenizedSentence[]; provisoText: string },
  actors: Actors,
  definitionContext: DefinitionContext,
): Candidate[] => {
  const { tokenize, sentences } = read;
  return distinguishRepeats([
    ...sentencesCandidates(article, sentences, tokenize, actors),
    ...openListCandidates(article, sentences),
    ...definedTermCandidates(article, definitionContext),
    ...textCandidates(article, read.provisoText, TEXT_PATTERNS.filter(isBeforeDiscretion)),
    ...discretionCandidates(article, sentences),
    ...textCandidates(
      article,
      read.provisoText,
      TEXT_PATTERNS.filter((entry) => !isBeforeDiscretion(entry)),
    ),
  ]);
};

// Two lines can both be 第1条; their questions are told apart by which one they come from,
// or the two would share one saved answer. Counted in one pass, so long texts stay fast.
const sameLabelNotes = (articles: Article[]): string[] => {
  const totals = new Map<string, number>();
  articles.forEach((article) => totals.set(article.label, (totals.get(article.label) ?? 0) + 1));
  const seen = new Map<string, number>();
  return articles.map(({ label }) => {
    const nth = (seen.get(label) ?? 0) + 1;
    seen.set(label, nth);
    return (totals.get(label) ?? 0) > 1 ? `（${nth}つ目の${label}）` : "";
  });
};

// One list per line, in the lines' order, so a caller can tell two lines with one label apart.
export const detectCandidatesByArticle = (
  articles: Article[],
  tokenize: Tokenize,
): Candidate[][] => {
  const read = articles.map((article) => tokenizeSentences(article.text, tokenize));
  const text = articles.map((article) => article.text).join("\n");
  const actors = actorChoices(
    text,
    read.flat().map((sentence) => sentence.tokens),
  );
  const notes = sameLabelNotes(articles);
  const contexts = definitionContextsAtLineStarts(articles);
  return articles.map((article, index) => {
    const note = notes[index];
    const sentences = read[index];
    const provisoText = withoutCitedProvisos(
      article.text,
      sentences.flatMap((sentence) => sentence.tokens),
    );
    return articleCandidates(
      article,
      { tokenize, sentences, provisoText },
      actors,
      contexts[index],
    ).map((candidate) => ({
      ...candidate,
      question: `${note}${candidate.question}`,
    }));
  });
};

export const detectCandidates = (articles: Article[], tokenize: Tokenize): Candidate[] =>
  detectCandidatesByArticle(articles, tokenize).flat();
