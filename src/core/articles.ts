// An item keeps the line as written (with its number) in `line`: the number can change how the
// first word is read, and the regulation detector read it that way.
export type Article = { label: string; text: string; line?: string };

// Spaces inside the number are allowed because PDFs print 「第 1 条」; the label drops them.
const ARTICLE_HEAD =
  /^(第[\s\u3000]*[0-9０-９一二三四五六七八九十百千]+[\s\u3000]*条(?:の[0-9０-９一二三四五六七八九十]+|[\s\u3000]*の[\s\u3000]*[0-9０-９一二三四五六七八九十]+(?=[\s\u3000]|$))?)[\s\u3000]*(.*)$/;

const LINE_LABEL = /^[0-9]+行目$/;
// 「1.」「1)」「(1)」「①」; 「1.5倍」 is a number, not an item.
const ITEM_HEAD =
  /^((?:[0-9０-９]+(?:[.．](?![0-9０-９])|[)）])|[(（][0-9０-９]+[)）]|[\u2460-\u2473]))[\s\u3000]*(.+)$/;

// 「２ 前項の…」「一 目的」, the way statutes number paragraphs and items; the space is required, and
// a unit right after it (「1 月 1 日から」「3 名以上」) means the number is a quantity, not an item.
const SPACED_ITEM_HEAD =
  /^([0-9０-９]{1,2}|[一二三四五六七八九十]{1,3})[\s\u3000]+(?![日月年時分秒週名人円件回歳割倍個条項号行箇%％])(\S.*)$/;

const itemHead = (text: string): RegExpExecArray | null =>
  ITEM_HEAD.exec(text) ?? SPACED_ITEM_HEAD.exec(text);

const byArticleNumber = (line: string, index: number): Article => {
  const match = ARTICLE_HEAD.exec(line);
  return match
    ? { label: match[1].replace(/[\s\u3000]/g, ""), text: match[2] }
    : { label: `${index + 1}行目`, text: line };
};

// The source digest is built from this form, so reading item numbers does not mark saved work as changed.
export const splitArticleLines = (text: string): Article[] =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map(byArticleNumber);

// Item numbers repeat from section to section, so the line keeps the label unique.
const withItemNumber = (article: Article): Article => {
  const match = LINE_LABEL.test(article.label) ? itemHead(article.text) : null;
  return match
    ? { label: `${match[1]}（${article.label}）`, text: match[2], line: article.text }
    : article;
};

export const splitArticles = (text: string): Article[] =>
  splitArticleLines(text).map(withItemNumber);

export const splitSentences = (text: string): string[] =>
  text
    .split(/(?<=。)/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);

// How a line is shown to the language model: its label, a space, its text.
export const renderedLine = (article: Article): string => `${article.label} ${article.text}`;
