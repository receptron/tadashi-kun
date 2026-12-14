import { z } from "zod";
import { formalizationSchema } from "./schema.js";

export const STATE_VERSION = 1;

export const questionSchema = z.object({
  id: z.string().describe("q1, q2 のような質問の番号"),
  articles: z.array(z.string()).describe("質問に関わる条文の番号（例: 第1条）"),
  kind: z.string().describe("曖昧さの種類（missing_subject, permission, exception など）"),
  question: z.string().describe("書いた人に聞く日本語の質問"),
  options: z.array(z.string()).describe("答えの候補。2〜4 個"),
  reason: z.string().describe("なぜ二通りに読めるのか、一文で"),
});

export const questionListSchema = z.object({ questions: z.array(questionSchema) });

export const answerSchema = z.object({
  questionId: z.string(),
  articles: z.array(z.string()),
  question: z.string(),
  answer: z.string(),
});

export const stateSchema = z.object({
  version: z.literal(STATE_VERSION),
  sourceFile: z.string(),
  sourceDigest: z
    .string()
    .optional()
    .describe(
      "答えと論理式を作ったときの条文の指紋（比べるためのもの。文章の写しではない）。文章が変わったことに気づくために使う",
    ),
  answers: z.array(answerSchema),
  formalization: formalizationSchema.nullable(),
});

export type Question = z.infer<typeof questionSchema>;
export type QuestionList = z.infer<typeof questionListSchema>;
export type Answer = z.infer<typeof answerSchema>;
export type State = z.infer<typeof stateSchema>;

export const emptyState = (sourceFile: string): State => ({
  version: STATE_VERSION,
  sourceFile,
  answers: [],
  formalization: null,
});
