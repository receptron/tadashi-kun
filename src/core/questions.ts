import type { Candidate } from "./detect.js";
import type { Answer, Question } from "./state.js";

const candidateKey = (candidate: Candidate): string =>
  `${candidate.articles.join(",")}|${candidate.question}`;

export const candidatesToQuestions = (candidates: Candidate[]): Question[] => {
  const unique = candidates.filter(
    (candidate, index) =>
      candidates.findIndex((other) => candidateKey(other) === candidateKey(candidate)) === index,
  );
  return unique.map((candidate, index) => ({
    id: `q${index + 1}`,
    articles: candidate.articles,
    kind: candidate.kind,
    question: candidate.question,
    options: candidate.options,
    reason: candidate.reason,
  }));
};

export const toAnswer = (question: Question, answer: string): Answer => ({
  questionId: question.id,
  articles: question.articles,
  question: question.question,
  answer,
});
