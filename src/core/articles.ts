// An item keeps the line as written (with its number) in `line`: the number can change how the
// first word is read, and the regulation detector read it that way.
// numberInText: the 第N条 at the start runs into the sentence (「第5条に違反した者」), so it is not a heading.
export type Article = { label: string; text: string; line?: string; numberInText?: true };

// Spaces inside the number are allowed because PDFs print 「第 1 条」; the label drops them.
const ARTICLE_HEAD =
  /^(第[\s\u3000]*[0-9０-９一二三四五六七八九十百千]+[\s\u3000]*条(?:の[0-9０-９一二三四五六七八九十]+|[\s\u3000]*の[\s\u3000]*[0-9０-９一二三四五六七八九十]+(?=[\s\u3000]|$))?)[\s\u3000]*(.*)$/;

const LINE_LABEL = /^[0-9]+行目$/;
// A number is a heading only in these plain forms: alone, before a short title, or before a space
// and a body that opens with a kanji, katakana, a letter or 「. A body opening with kana or a word
// that links numbers (から・乃至・及び・以下…) runs on from the number, so the number is compared.
// This deliberately reads some real headings (「第1条 この規程は」) as text: they are only re-read.
const SHORT_TITLE = /^[（(][^（）()第。0-9０-９]{1,20}[）)]/;
const PLAIN_START = /^[\p{Script=Han}\p{Script=Katakana}A-Za-zＡ-Ｚａ-ｚ「『]/u;
const LINKING_START = /^[及又並若第乃以等各]/;
const LEADING_SPACE = /^[\s\u3000]+/;

export const startsPlainly = (body: string): boolean =>
  PLAIN_START.test(body) && !LINKING_START.test(body);

const opensPlainly = (rest: string): boolean => {
  const body = rest.replace(LEADING_SPACE, "");
  return body === "" || startsPlainly(body);
};

const isHeadingEnd = (rest: string): boolean => {
  const body = rest.replace(LEADING_SPACE, "");
  const title = SHORT_TITLE.exec(body);
  if (title !== null) return opensPlainly(body.slice(title[0].length));
  return body === "" || (body !== rest && opensPlainly(body));
};
// 「1.」「1)」「(1)」「①」; 「1.5倍」 is a number, not an item.
const ITEM_HEAD =
  /^((?:[0-9０-９]+(?:[.．](?![0-9０-９])|[)）])|[(（][0-9０-９]+[)）]|[\u2460-\u2473]))[\s\u3000]*(.+)$/;

const byArticleNumber = (line: string, index: number): Article => {
  const match = ARTICLE_HEAD.exec(line);
  if (!match) return { label: `${index + 1}行目`, text: line };
  const label = match[1].replace(/[\s\u3000]/g, "");
  const headed = isHeadingEnd(line.slice(match[1].length));
  return headed ? { label, text: match[2] } : { label, text: match[2], numberInText: true };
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
  const match = LINE_LABEL.test(article.label) ? ITEM_HEAD.exec(article.text) : null;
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
