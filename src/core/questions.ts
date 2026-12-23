import type { Candidate } from "./detect.js";
import type { Answer, Question } from "./state.js";

const candidateKey = (candidate: Candidate): string =>
  `${candidate.articles.join(",")}|${candidate.question}`;

export const candidatesToQuestions = (candidates: Candidate[]): Question[] => {
  const seen = new Set<string>();
  const unique = candidates.filter((candidate) => {
    const key = candidateKey(candidate);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return unique.map((candidate, index) => ({
    id: `q${index + 1}`,
    articles: candidate.articles,
    kind: candidate.kind,
    question: candidate.question,
    options: candidate.options,
    reason: candidate.reason,
  }));
};

// Questions come from several requests, so they are numbered again across the whole document.
export const renumberQuestions = (questions: readonly Question[], offset: number): Question[] =>
  questions.map((question, index) => ({ ...question, id: `q${offset + index + 1}` }));

export const toAnswer = (question: Question, answer: string): Answer => ({
  questionId: question.id,
  articles: question.articles,
  question: question.question,
  answer,
});
