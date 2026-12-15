export type Article = { label: string; text: string };

// Spaces inside the number are allowed because PDFs print 「第 1 条」; the label drops them.
const ARTICLE_HEAD =
  /^(第[\s\u3000]*[0-9０-９一二三四五六七八九十百千]+[\s\u3000]*条(?:の[0-9０-９一二三四五六七八九十]+|[\s\u3000]*の[\s\u3000]*[0-9０-９一二三四五六七八九十]+(?=[\s\u3000]|$))?)[\s\u3000]*(.*)$/;

export const splitArticles = (text: string): Article[] =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line, index) => {
      const match = ARTICLE_HEAD.exec(line);
      return match
        ? { label: match[1].replace(/[\s\u3000]/g, ""), text: match[2] }
        : { label: `${index + 1}行目`, text: line };
    });

export const splitSentences = (text: string): string[] =>
  text
    .split(/(?<=。)/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
