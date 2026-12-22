// A URL runs to white space, a double quote or an angle bracket. Anything else may be part of it as
// written in a server's or a command's text (raw kana, an apostrophe), so it is taken in and cut.
const URL_IN_TEXT = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"<>]+/gi;
const UNREADABLE_URL = "（URL）";

const hasNothingToCut = (url: URL): boolean =>
  url.username === "" && url.password === "" && url.search === "" && url.hash === "";

// Left as written when nothing would be cut, so prose glued after it ("…/v1。次へ") is not mangled.
const originAndPath = (written: string): string => {
  if (!URL.canParse(written)) return UNREADABLE_URL;
  const url = new URL(written);
  return hasNothingToCut(url) ? written : `${url.origin}${url.pathname}`;
};

// Every URL cut to where it points: its user part, query and fragment are dropped.
export const urlsCutToOriginAndPath = (text: string): string =>
  text.replace(URL_IN_TEXT, originAndPath);
