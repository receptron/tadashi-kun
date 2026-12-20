import type { Answer } from "./state.js";

// A new answer can only be about the lines that were asked about. A label outside them is a
// misnumbering, so it is replaced by every asked line, and a change to any of them drops the answer.
export const anchoredToAsked = <T extends Pick<Answer, "articles">>(
  fresh: readonly T[],
  asked: readonly string[],
): T[] =>
  fresh.map((answer) => {
    if (answer.articles.length === 0) return answer;
    const inside = answer.articles.filter((label) => asked.includes(label));
    return inside.length === answer.articles.length ? answer : { ...answer, articles: [...asked] };
  });
