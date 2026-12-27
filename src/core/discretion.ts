import type { Token } from "./detect.js";

const isVerb = (token: Token | undefined): boolean => token?.pos === "動詞";
const isAuxiliary = (token: Token | undefined): boolean => token?.pos === "助動詞";
const isPast = (token: Token): boolean =>
  isAuxiliary(token) && ["た", "だ"].includes(token.basicForm);
// Becoming or being able is a state, not an act (利用できなくなる・使えないままである).
const STATE_VERBS = new Set(["なる", "できる", "出来る", "ある", "いる"]);
const isState = (token: Token): boolean => isVerb(token) && STATE_VERBS.has(token.basicForm);
// 有料化・再登録 belong to the act; a count (１回) does not.
const isNounPart = (token: Token | undefined): boolean =>
  token !== undefined &&
  (token.pos === "接頭詞" ||
    (token.pos === "名詞" &&
      token.posDetail1 !== "数" &&
      (token.posDetail1 !== "接尾" || token.posDetail2 === "サ変接続")));
const isComplementPart = (token: Token | undefined): boolean =>
  token !== undefined && (token.pos === "接頭詞" || token.pos === "名詞");
const isCaseが = (token: Token | undefined): boolean =>
  token?.pos === "助詞" && token.posDetail1 === "格助詞" && token.surface === "が";
const isConnectingて = (token: Token | undefined): boolean =>
  token?.pos === "助詞" && token.posDetail1 === "接続助詞" && ["て", "で"].includes(token.surface);

// Only ことがある and ことがあります: not ありません・ありました・あれば, which mean something else.
const endingAt = (tokens: Token[], index: number): number | null => {
  const [koto, ga, aru, masu] = tokens.slice(index, index + 4);
  if (koto?.surface !== "こと" || !isCaseが(ga) || !isVerb(aru)) return null;
  if (aru?.surface === "ある") return index + 3;
  const polite = aru?.surface === "あり" && isAuxiliary(masu) && masu?.surface === "ます";
  return polite ? index + 4 : null;
};

const isVerbPart = (token: Token | undefined): boolean => isVerb(token) || isAuxiliary(token);

// 解除させていただく・破損してしまう: a dependent verb after て belongs to the one before it;
// 翌月になって行う is two acts, and only the last is asked about.
const verbStart = (tokens: Token[], end: number): number => {
  const start = { at: end };
  while (
    isVerbPart(tokens[start.at - 1]) ||
    (isConnectingて(tokens[start.at - 1]) &&
      isVerbPart(tokens[start.at - 2]) &&
      tokens[start.at]?.posDetail1 === "非自立")
  )
    start.at -= 1;
  return start.at;
};

// 停止する・取得させる・出勤停止とする: the noun is part of the act, shown with it.
const withNoun = (tokens: Token[], start: number): number => {
  const verb = tokens[start];
  if (verb === undefined || verb.basicForm !== "する") return start;
  const particle = tokens[start - 1];
  const from = { at: particle?.surface === "と" && particle.pos === "助詞" ? start - 1 : start };
  const nounEnd = from.at;
  // 対象外とする・０円とする: after と, the whole complement, amount and suffix included.
  const isPart = from.at < start ? isComplementPart : isNounPart;
  while (isPart(tokens[from.at - 1])) from.at -= 1;
  return from.at === nounEnd ? start : from.at;
};

// 〜ことがあるわけではない・〜ことがありますか deny or ask; they decide nothing.
const isDenied = (next: Token | undefined): boolean =>
  next !== undefined && ["か", "？", "?", "わけ"].includes(next.surface);

// The act, what comes before it in the sentence (to count the same words written earlier), and
// whether it is a complement with と, whose amount or range only the whole sentence shows.
export type DiscretionPhrase = { phrase: string; before: string; complement: boolean };

const surfaces = (tokens: Token[]): string => tokens.map((token) => token.surface).join("");

const phraseAt = (tokens: Token[], index: number): DiscretionPhrase | null => {
  const end = endingAt(tokens, index);
  const start = verbStart(tokens, index);
  const verbs = tokens.slice(start, index);
  if (end === null || !verbs.some(isVerb) || verbs.some(isPast) || verbs.some(isState)) return null;
  if (isDenied(tokens[end])) return null;
  const from = withNoun(tokens, start);
  // A guess from the words alone: a subject marked by が usually means something happens to it
  // (障害が発生する・時間がかかる) rather than someone deciding, though 上長が行う is skipped too.
  if (isCaseが(tokens[from - 1])) return null;
  return {
    phrase: surfaces(tokens.slice(from, end)),
    before: surfaces(tokens.slice(0, from)),
    complement: tokens[start - 1]?.surface === "と" && from < start,
  };
};

// Each act left to someone's judgement (解雇することがある・支給しないことがあります), from its verb.
export const discretionPhrases = (tokens: Token[]): DiscretionPhrase[] =>
  tokens.flatMap((token, index) => {
    if (token.surface !== "こと") return [];
    const phrase = phraseAt(tokens, index);
    return phrase === null ? [] : [phrase];
  });
