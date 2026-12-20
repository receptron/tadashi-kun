import { startsPlainly, type Article } from "./articles.js";
import { shortDigest } from "./sourceChange.js";
import type { LineMark } from "./state.js";

// Any word that can define, name or scope a term marks its whole sentence. The list is broad on
// purpose: some safe edits are refused rather than one definition missed.
const DEFINING_WORD = /とは|いう|いいます|以下|同じ|定義|称する|指す/;
const CLOSER_OF = new Map(
  [..."（(「『【［[〔｛{〈《“｢〝"].map((opener, index) => [
    opener,
    [..."）)」』】］]〕｝}〉》”｣〟"][index],
  ]),
);
// 「1）」 after a space, a mark or the start of the text numbers a list item and closes nothing.
const LIST_MARK_BEFORE = /(?:^|[\s\u3000、。，,：:；;「『])[0-9０-９]{1,2}$/;

// Only a number after a word that names numbered things (「別表 1）を」), then a particle, closes there.
const NAMED_NUMBER_BEFORE = /(?:表|図|様式|号|項|条|章|節|欄)[\s\u3000]*[0-9０-９]{1,2}$/;
const CLOSE_FOLLOWED_BY = /^[をにのはがとでへもや、。，,]/;

const isListMark = (chars: readonly string[], index: number): boolean => {
  if (chars[index] !== "）" && chars[index] !== ")") return false;
  const before = chars.slice(0, index).join("");
  if (!LIST_MARK_BEFORE.test(before)) return false;
  return !(NAMED_NUMBER_BEFORE.test(before) && CLOSE_FOLLOWED_BY.test(chars[index + 1] ?? ""));
};

export const isDefinition = (text: string): boolean => DEFINING_WORD.test(text);

// Brackets are followed in order and by kind: a closer only closes the bracket it matches, so a
// list mark like 1） never closes an open 「 or （.
const openAfter = (open: readonly string[], text: string): string[] => {
  const chars = [...text];
  return chars.reduce(
    (stack, char, index) => {
      const closer = CLOSER_OF.get(char);
      if (closer !== undefined) stack.push(closer);
      else if (char === stack[stack.length - 1] && !isListMark(chars, index)) stack.pop();
      return stack;
    },
    [...open],
  );
};

// A sentence ends only on a line ending in 。 with every bracket opened so far closed again;
// a 。 inside brackets, or one followed by a closing bracket, does not end it.
const continuesFlags = (articles: readonly Article[]): boolean[] => {
  const flags: boolean[] = [];
  articles.reduce<string[]>((open, article) => {
    const text = article.text.trim();
    const after = openAfter(open, text);
    flags.push(after.length > 0 || !text.endsWith("。"));
    return after;
  }, []);
  return flags;
};

const sentenceRuns = (continues: readonly boolean[]): number[][] =>
  continues.reduce<number[][]>((runs, _, index) => {
    const last = runs[runs.length - 1];
    if (index > 0 && continues[index - 1] === true && last !== undefined) last.push(index);
    else runs.push([index]);
    return runs;
  }, []);

// A defining word can be split over a line break, so it is looked for in the joined sentence.
const definingFlags = (articles: readonly Article[], continues: readonly boolean[]): boolean[] => {
  const flags = articles.map(() => false);
  sentenceRuns(continues).forEach((run) => {
    const joined = run.map((index) => articles[index]?.text.trim() ?? "").join("");
    if (isDefinition(joined)) run.forEach((index) => (flags[index] = true));
  });
  return flags;
};

export const lineDigest = (text: string): string => shortDigest(text.trim());

const DEFINES: Pick<LineMark, "defines"> = { defines: true };
const CONTINUES: Pick<LineMark, "continues"> = { continues: true };
const NUMBER_IN_TEXT: Pick<LineMark, "numberInText"> = { numberInText: true };

// A number or a title alone on its line, followed by a line that runs on (「第6条」「に違反した者」),
// is part of that sentence too.
const BARE_HEADING = /^(?:[（(][^（）()]*[）)])?$/;
const LINE_NUMBER_LABEL = /^[0-9]+行目$/;

const runsIntoNext = (article: Article, next: Article | undefined): boolean =>
  article.label.startsWith("第") &&
  BARE_HEADING.test(article.text.trim()) &&
  next !== undefined &&
  LINE_NUMBER_LABEL.test(next.label) &&
  !startsPlainly(next.text.trim());

const numberInText = (articles: readonly Article[], index: number): boolean => {
  const article = articles[index];
  if (article === undefined) return false;
  return article.numberInText === true || runsIntoNext(article, articles[index + 1]);
};

export const lineMarks = (articles: readonly Article[]): LineMark[] => {
  const continues = continuesFlags(articles);
  const defines = definingFlags(articles, continues);
  return articles.map((article, index) => ({
    label: article.label,
    digest: lineDigest(article.text),
    ...(defines[index] === true ? DEFINES : {}),
    ...(continues[index] === true ? CONTINUES : {}),
    ...(numberInText(articles, index) ? NUMBER_IN_TEXT : {}),
  }));
};
