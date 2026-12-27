import type { Token } from "./detect.js";

const PROVISO_WORDS = ["ただし", "但し"];
const MASK = "＊";
const PROVISO_PATTERN = /ただし|但し/g;

// Only the conjunction sets something aside. 前項ただし書・ただし書き・但し書後段 name a proviso
// written elsewhere; the tokenizer reads them as a verb, one noun, or the conjunction before 書 alone.
const isConjunction = (token: Token, next: Token | undefined): boolean =>
  PROVISO_WORDS.includes(token.surface) && token.pos === "接続詞" && next?.surface !== "書";

// Where each conjunction ただし starts in the text, found by laying the tokens over it in order.
const conjunctionStarts = (text: string, tokens: Token[]): number[] =>
  tokens.reduce(
    (done, token, index) => {
      const at = text.indexOf(token.surface, done.cursor);
      if (at < 0) return done;
      const starts = isConjunction(token, tokens[index + 1]) ? [...done.starts, at] : done.starts;
      return { cursor: at + token.surface.length, starts };
    },
    { cursor: 0, starts: new Array<number>() },
  ).starts;

// The text with every ただし blanked out except the conjunctions: a cited proviso, the verb ただす,
// or letters split across two words (ただ・しばらく) set nothing aside.
export const withoutCitedProvisos = (text: string, tokens: Token[]): string => {
  const starts = conjunctionStarts(text, tokens);
  return text.replace(PROVISO_PATTERN, (word: string, offset: number) =>
    starts.includes(offset) ? word : MASK.repeat(word.length),
  );
};
