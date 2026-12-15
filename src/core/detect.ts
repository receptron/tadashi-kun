import type { Article } from "./articles.js";
import { splitSentences } from "./articles.js";
import { PARTY } from "./documentKind.js";

export type Token = { surface: string; pos: string; posDetail1: string; basicForm: string };

export type Tokenize = (text: string) => Token[];

export type Candidate = {
  articles: string[];
  kind: string;
  excerpt: string;
  question: string;
  options: string[];
  reason: string;
};

const ACTOR_NOUNS = [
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
  "委託者",
  "受託者",
  "当社",
  "お客様",
  "顧客",
  "買主",
  "売主",
  "貸主",
  "借主",
];
const ACTOR_SUFFIX = /(者|長|部|課|員|社)$/;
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
    pattern: /要しない|必要としない|必要はない|しなくてもよい|しなくてよい|てもよい|ことができる/,
    question: (match) => `「${match}」はどちらの意味ですか？`,
    options: ["手続きや行為そのものがなく、誰もしない", "してもしなくてもよい"],
    reason: "「しなくてよい」と「してはならない・しない」のどちらにも読める",
  },
  {
    kind: "exception",
    pattern: /除き|除く|限り|ただし|但し/,
    question: (match) => `「${match}」で外す範囲は、この条文だけですか？ほかの条文にも及びますか？`,
    options: ["この条文だけ", "ほかの条文にも及ぶ"],
    reason: "例外がどの条文まで及ぶかが書かれていない",
  },
  {
    kind: "hedge",
    pattern: /原則として|原則|通常|必要に応じて|適宜|場合によっては/,
    question: (match) => `「${match}」の例外は、どんな場合ですか？`,
    options: ["例外を条文に書き足す", "例外はない（いつも成り立つ）"],
    reason: "例外がどこまで許されるかが決まっていない",
  },
  {
    kind: "vague_deadline",
    pattern: /速やかに|遅滞なく|直ちに|ただちに|早急に|できるだけ早く|なるべく早く/g,
    question: (match) => `「${match}」は、具体的にいつまでですか？`,
    options: ["期限を書き足す（例: 3営業日以内）", "期限は決めない（目安でよい）"],
    reason: "期限がはっきりせず、守ったかどうかを決められない",
  },
  {
    kind: "vague_quantity",
    pattern:
      /(?<!の)程度|おおむね|概ね|若干|多少|(?<![0-9０-９][0-9０-９,，.．]*[\s\u3000]*(?:万|千|百)?(?:円|ドル|ポイント|日分|時間分|か月分|ヶ月分|個|点|台))相当の|相当数/g,
    question: (match) => `「${match}」は、どれだけを指しますか？`,
    options: ["数を書き足す", "数は決めない（目安でよい）"],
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

// Each distinct wording gets its own question: 「速やかに」 and 「直ちに」 may need different answers.
const distinctMatches = (pattern: RegExp, text: string): string[] =>
  pattern.global
    ? [...new Set(Array.from(text.matchAll(pattern), (match) => match[0]))]
    : [pattern.exec(text)?.[0] ?? ""].filter((match) => match !== "");

const textCandidates = (article: Article): Candidate[] =>
  TEXT_PATTERNS.flatMap((entry) =>
    distinctMatches(entry.pattern, article.text).map((match) => ({
      articles: [article.label],
      kind: entry.kind,
      excerpt: match,
      question: entry.question(match),
      options: entry.options,
      reason: entry.reason,
    })),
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
    options: ["挙げたものだけ", "挙げたもの以外も入る（何が入るかを書き足す）"],
    reason: "挙げたものだけか、ほかも含むかが二通りに読める",
  }));

const isActorNoun = (token: Token): boolean =>
  token.pos === "名詞" &&
  (ACTOR_NOUNS.includes(token.surface) ||
    PARTIES.includes(token.surface) ||
    ACTOR_SUFFIX.test(token.surface));

// 甲 after 別紙 names a document, not a party.
const KANJI_END = /[\u4e00-\u9fff々]$/;

const isSubjectAt = (tokens: Token[], index: number): boolean => {
  const actor = tokens[index - 1];
  if (actor === undefined || !isActorNoun(actor)) return false;
  return !PARTIES.includes(actor.surface) || !KANJI_END.test(tokens[index - 2]?.surface ?? "");
};

// A が-marked actor counts as the subject only in two shapes: only plain words (nouns, particles
// that mark a case, commas, adverbs) stand between it and the final action;
// or one action ends right before a condition noun (出張する場合は, not 入室した時を) with plain
// words on either side.
// Any other clause may describe a noun (顧客が指定した書類を, 甲が責任者である案件を), so the
// question is asked; this deliberately asks about some sentences that do name the actor.
const CONDITION_NOUNS = new Set([
  "場合",
  "とき",
  "時",
  "際",
  "前",
  "後",
  "うち",
  "間",
  "ため",
  "限り",
  "都度",
]);

// と and で are left out: 不在と判断する and 不在で持ち帰る say something about the actor.
const CASE_PARTICLES = new Set(["を", "に", "へ", "から", "まで", "より", "は", "も"]);

// What may follow a condition noun: 場合は, ときに, 際、 — not 時を, 時と場所, 場合分け.
const AFTER_CONDITION = new Set(["は", "に", "も", "、"]);

const isPlain = (token: Token): boolean =>
  token.pos === "名詞" ||
  (token.pos === "助詞" && CASE_PARTICLES.has(token.surface)) ||
  (token.pos === "記号" && token.posDetail1 === "読点") ||
  token.pos === "副詞";

const isActionPart = (token: Token): boolean =>
  token.pos === "動詞" ||
  token.pos === "助動詞" ||
  (token.pos === "名詞" && token.posDetail1 === "サ変接続");

const isFinalAction = (token: Token, next: Token | undefined): boolean =>
  isActionNoun(token, next) ||
  (token.pos === "動詞" && token.posDetail1 === "自立" && token.basicForm !== "する");

const finalActionAt = (tokens: Token[]): number =>
  tokens.reduce((last, token, at) => (isFinalAction(token, tokens[at + 1]) ? at : last), -1);

const trailingActionStart = (tokens: Token[]): number =>
  tokens.reduce((start, token, at) => (isActionPart(token) ? start : at + 1), 0);

const isConditionClause = (between: Token[], at: number): boolean => {
  const next = between[at + 1];
  if (!CONDITION_NOUNS.has(between[at].surface)) return false;
  if (next !== undefined && !AFTER_CONDITION.has(next.surface)) return false;
  const before = between.slice(0, at);
  const head = before.slice(0, trailingActionStart(before));
  return head.every(isPlain) && between.slice(at + 1).every(isPlain);
};

const governsFinalAction = (tokens: Token[], index: number): boolean => {
  const between = tokens.slice(index + 1, Math.max(index + 1, finalActionAt(tokens)));
  return between.every(isPlain) || between.some((__token, at) => isConditionClause(between, at));
};

const isSubjectMarker = (tokens: Token[], index: number): boolean => {
  const token = tokens[index];
  if (token.pos !== "助詞" || !isSubjectAt(tokens, index)) return false;
  if (token.surface === "は") return true;
  return token.surface === "が" && governsFinalAction(tokens, index);
};

const hasSubject = (tokens: Token[]): boolean =>
  tokens.some((__token, index) => isSubjectMarker(tokens, index));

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

export const actorOptions = (text: string): string[] => {
  const found = [...ACTOR_NOUNS.filter((noun) => text.includes(noun)), ...namedParties(text)];
  const padded = [...found, ...["会社", "本人"].filter((noun) => !found.includes(noun))];
  return padded.slice(0, Math.max(MIN_OPTIONS, Math.min(MAX_OPTIONS, found.length)));
};

const sentenceCandidates = (
  article: Article,
  sentence: string,
  tokens: Token[],
  actors: string[],
): Candidate[] => {
  const verb = mainVerb(tokens);
  const subject: Candidate[] =
    verb && isActionVerb(verb) && !hasSubject(tokens)
      ? [
          {
            articles: [article.label],
            kind: "missing_subject",
            excerpt: sentence,
            question: `「${verb}」のは誰ですか？`,
            options: actors,
            reason: "主語が書かれていない",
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
          options: actors,
          reason: "相手が書かれていない",
        },
      ]
    : [];
  return [...subject, ...recipient];
};

type TokenizedSentence = { sentence: string; tokens: Token[] };

// A saved answer is keyed by its question, so two places in one article that would ask the same
// question get the sentence quoted, and then a count if the sentence itself repeats.
const repeats = (candidates: Candidate[], candidate: Candidate): number =>
  candidates.filter((other) => other.question === candidate.question).length;

const withSentence = (candidate: Candidate): Candidate =>
  candidate.question.startsWith(`「${candidate.excerpt}」`)
    ? candidate
    : { ...candidate, question: `「${candidate.excerpt}」で、${candidate.question}` };

const withCount = (candidates: Candidate[], index: number): Candidate => {
  const candidate = candidates[index];
  if (repeats(candidates, candidate) < 2) return candidate;
  const nth = repeats(candidates.slice(0, index + 1), candidate);
  return { ...candidate, question: `${candidate.question}（${nth}か所目）` };
};

const distinguishRepeats = (candidates: Candidate[]): Candidate[] => {
  const quoted = candidates.map((candidate) =>
    repeats(candidates, candidate) > 1 ? withSentence(candidate) : candidate,
  );
  return quoted.map((__candidate, index) => withCount(quoted, index));
};

const articleCandidates = (article: Article, tokenize: Tokenize, actors: string[]): Candidate[] => {
  const sentences = splitSentences(article.text).map((sentence) => ({
    sentence,
    tokens: tokenize(sentence),
  }));
  return distinguishRepeats([
    ...sentences.flatMap(({ sentence, tokens }) =>
      sentenceCandidates(article, sentence, tokens, actors),
    ),
    ...openListCandidates(article, sentences),
    ...textCandidates(article),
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

export const detectCandidates = (articles: Article[], tokenize: Tokenize): Candidate[] => {
  const actors = actorOptions(articles.map((article) => article.text).join("\n"));
  const notes = sameLabelNotes(articles);
  return articles.flatMap((article, index) => {
    const note = notes[index];
    return articleCandidates(article, tokenize, actors).map((candidate) => ({
      ...candidate,
      question: `${note}${candidate.question}`,
    }));
  });
};
