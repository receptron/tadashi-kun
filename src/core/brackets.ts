// Every paired bracket the documents use, opener and closer at the same position.
export const PAIRED_OPENERS = "（(「『【［[〔｛{〈《“｢〝";
export const PAIRED_CLOSERS = "）)」』】］]〕｝}〉》”｣〟";
export const PARENTHESES = "（()）";

const OPENERS = new Set(PAIRED_OPENERS);
const CLOSERS = new Set(PAIRED_CLOSERS);
// The text with every bracket and what it holds taken out, innermost first; a closer closes the
// nearest opener still open, whatever its kind, and one with nothing open stays.
export const withoutBrackets = (text: string): string => {
  const walk = [...text].reduce<{ kept: string[]; open: number[] }>(
    (state, character) => {
      const opener = CLOSERS.has(character) ? state.open.pop() : undefined;
      if (opener !== undefined) state.kept.length = opener;
      else {
        if (OPENERS.has(character)) state.open.push(state.kept.length);
        state.kept.push(character);
      }
      return state;
    },
    { kept: [], open: [] },
  );
  return walk.kept.join("");
};
