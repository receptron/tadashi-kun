// A wrapped line can begin with 第N条 (「…手続は、」「第1条に準ずる。」): the sentence before it is still
// open and the text after the number goes on with a particle. Such a 第N条 is no clear end of an article.
// The particle may come after a paragraph or item number (「第1条第2項に準ずる。」); a line ending in 、
// before it is wrapped whatever follows.
const GOES_ON =
  /^(?:[\s\u3000]*の?[\s\u3000]*第?[\s\u3000]*[0-9０-９一二三四五六七八九十]+[\s\u3000]*[項号])*[\s\u3000]*[にのをでとがはもへ、。]/;
const OPEN_CLAUSE = /[、，,][\s\u3000]*$/;

// Whether a line the splitter read as starting with 第N条 may instead go on from the line before it.
export const startsMidSentence = (previousText: string, text: string): boolean =>
  OPEN_CLAUSE.test(previousText) || GOES_ON.test(text);
