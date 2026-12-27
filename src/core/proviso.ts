import type { Token } from "./detect.js";

const PROVISO_WORDS = ["ただし", "但し"];
const MASK = "＊";

// Only the conjunction sets something aside. 前項ただし書・ただし書き・但し書後段 name a proviso
// written elsewhere; the tokenizer reads them as a verb, one noun, or the conjunction before 書 alone.
const isConjunction = (token: Token, next: Token | undefined): boolean =>
  PROVISO_WORDS.includes(token.surface) && token.pos === "接続詞" && next?.surface !== "書";

// The text with every ただし that is not the conjunction blanked out, in the order the tokens read it.
export const withoutCitedProvisos = (text: string, tokens: Token[]): string => {
  const masked = tokens.reduce(
    (done, token, index) => {
      const word = PROVISO_WORDS.find((proviso) => token.surface.includes(proviso));
      if (word === undefined) return done;
      const at = done.text.indexOf(word, done.cursor);
      if (at < 0) return done;
      const cursor = at + word.length;
      if (isConjunction(token, tokens[index + 1])) return { text: done.text, cursor };
      const blanked = `${done.text.slice(0, at)}${MASK.repeat(word.length)}${done.text.slice(cursor)}`;
      return { text: blanked, cursor };
    },
    { text, cursor: 0 },
  );
  return masked.text;
};
