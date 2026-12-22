// A URL ends at white space, quotes, angle brackets, or the Japanese punctuation, kana and
// full-width forms that prose writes straight after it ("…/v1。", "…/v1を"). A client sends
// those percent-encoded, so a URL that really holds them is not cut short.
const URL_IN_TEXT = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>\u3000-\u30ff\uff00-\uffef]+/gi;
const UNREADABLE_URL = "（URL）";

const originAndPath = (written: string): string => {
  if (!URL.canParse(written)) return UNREADABLE_URL;
  const url = new URL(written);
  return `${url.origin}${url.pathname}`;
};

// Every URL cut to where it points: its user part, query and fragment are dropped.
export const urlsCutToOriginAndPath = (text: string): string =>
  text.replace(URL_IN_TEXT, originAndPath);
