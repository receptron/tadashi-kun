import type { Token } from "./detect.js";

const isVerb = (token: Token | undefined): boolean => token?.pos === "動詞";
const isAuxiliary = (token: Token | undefined): boolean => token?.pos === "助動詞";
const isPast = (token: Token): boolean =>
  isAuxiliary(token) && ["た", "だ"].includes(token.basicForm);
// Becoming or being able is a state, not an act (利用できなくなる・使えないままである).
const STATE_VERBS = new Set(["なる", "できる", "出来る", "ある", "いる"]);
const isState = (token: Token): boolean => isVerb(token) && STATE_VERBS.has(token.basicForm);
const isNoun = (token: Token | undefined): boolean =>
  token !== undefined &&
  token.pos === "名詞" &&
  token.posDetail1 !== "数" &&
  token.posDetail1 !== "接尾";
const isSubjectMarker = (token: Token | undefined): boolean =>
  token !== undefined && token.pos === "助詞" && token.surface === "が";

// こと・が・ある (or あり・ます) right after the verb: where it starts and where it ends.
const endingAt = (tokens: Token[], index: number): number | null => {
  const [koto, ga, aru, masu] = tokens.slice(index, index + 4);
  if (koto?.surface !== "こと" || !isSubjectMarker(ga) || aru?.basicForm !== "ある") return null;
  if (!isVerb(aru)) return null;
  return isAuxiliary(masu) && masu?.basicForm === "ます" ? index + 4 : index + 3;
};

const verbStart = (tokens: Token[], end: number): number => {
  const start = { at: end };
  while ([isVerb, isAuxiliary].some((is) => is(tokens[start.at - 1]))) start.at -= 1;
  return start.at;
};

// 停止する・取得させる・出勤停止とする: the noun is part of the act, shown with it.
const withNoun = (tokens: Token[], start: number): number => {
  const verb = tokens[start];
  if (verb === undefined || verb.basicForm !== "する") return start;
  const particle = tokens[start - 1];
  const from = { at: particle?.surface === "と" && particle.pos === "助詞" ? start - 1 : start };
  const nounEnd = from.at;
  while (isNoun(tokens[from.at - 1])) from.at -= 1;
  return from.at === nounEnd ? start : from.at;
};

const phraseAt = (tokens: Token[], index: number): string | null => {
  const end = endingAt(tokens, index);
  const start = verbStart(tokens, index);
  const verbs = tokens.slice(start, index);
  if (end === null || !verbs.some(isVerb) || verbs.some(isPast) || verbs.some(isState)) return null;
  const from = withNoun(tokens, start);
  // A subject marked by が is what happens to it (障害が発生する・時間がかかる), not someone's act.
  if (isSubjectMarker(tokens[from - 1])) return null;
  return tokens
    .slice(from, end)
    .map((token) => token.surface)
    .join("");
};

// Each act left to someone's judgement (解雇することがある・支給しないことがあります), from its verb.
export const discretionPhrases = (tokens: Token[]): string[] =>
  tokens.flatMap((token, index) => {
    if (token.surface !== "こと") return [];
    const phrase = phraseAt(tokens, index);
    return phrase === null ? [] : [phrase];
  });
