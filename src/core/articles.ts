export type Article = { label: string; text: string };

const ARTICLE_HEAD =
  /^(第[0-9０-９一二三四五六七八九十百千]+条(?:の[0-9０-９一二三四五六七八九十]+)?)[\s\u3000]*(.*)$/;

export const splitArticles = (text: string): Article[] =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line, index) => {
      const match = ARTICLE_HEAD.exec(line);
      return match
        ? { label: match[1], text: match[2] }
        : { label: `${index + 1}行目`, text: line };
    });

export const splitSentences = (text: string): string[] =>
  text
    .split(/(?<=。)/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
