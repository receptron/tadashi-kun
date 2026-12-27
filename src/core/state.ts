import { z } from "zod";
import { exampleCacheSchema } from "./exampleCache.js";
import { keptPermissions } from "./savedPermissions.js";
import { formalizationSchema } from "./schema.js";

export const STATE_VERSION = 1;

export const questionSchema = z.object({
  id: z.string().describe("q1, q2 のような質問の番号"),
  articles: z.array(z.string()).describe("質問に関わる条文の番号（例: 第1条）"),
  kind: z.string().describe("曖昧さの種類（missing_subject, permission, exception など）"),
  question: z.string().describe("書いた人に聞く日本語の質問"),
  options: z
    .array(z.string())
    .describe("答えの候補。2〜4 個。文面から読みが決まる場合、一つ目は書いてあるとおりに読む答え"),
  reason: z.string().describe("なぜ二通りに読めるのか、一文で"),
});

export const questionListSchema = z.object({ questions: z.array(questionSchema) });

export const answerSchema = z.object({
  questionId: z.string(),
  articles: z.array(z.string()),
  question: z.string(),
  answer: z.string(),
});

export const progressSchema = z
  .object({
    questions: z.array(questionSchema).describe("これまでに作った質問（文章全体で通し番号）"),
    sectionsRead: z.number().int().min(0).describe("質問を作り終えた区切りの数"),
    sectionCount: z.number().int().min(1).describe("区切りの数"),
    byModel: z.boolean().describe("言語モデルで質問を作ったか（--no-llm なら false）"),
  })
  .describe("たずね終わるまでだけある。途中で止めたとき、続きから始めるためのもの");

export const formalizingSchema = z
  .object({
    formalization: formalizationSchema.describe("式に直し終えた区切りの論理式をまとめたもの"),
    sectionsDone: z.number().int().min(1).describe("式に直し終えた区切りの数"),
    sectionCount: z.number().int().min(2).describe("区切りの数"),
  })
  .refine((formalizing) => formalizing.sectionsDone <= formalizing.sectionCount, {
    message: "式に直し終えた区切りの数が、区切りの数より多くなっています",
  })
  .describe("長い文章を式に直し終えるまでだけある。途中で止めたとき、続きから始めるためのもの");

export const lineMarkSchema = z.object({
  label: z.string().describe("条文の番号（例: 第3条、5行目）"),
  digest: z.string().describe("その行の文の指紋（比べるためのもの。文章の写しではない）"),
  defines: z
    .literal(true)
    .optional()
    .describe("言葉を定めたり範囲を決めたりする言い方（とは・いう・以下 など）を含む行なら true"),
  continues: z.literal(true).optional().describe("文が「。」で終わらず、次の行へ続くなら true"),
  leansOn: z
    .array(
      z.array(
        z.object({
          from: z.number().int().nonnegative(),
          to: z.number().int().nonnegative(),
        }),
      ),
    )
    .optional()
    .describe(
      "この行がほかの行を指す枠ごとの、指しうる行の範囲の一覧（行の一覧での 0 から数えた位置、両端を含む。指す行がなければ空）。枠は、使っている指し方の種類ごと、書かれた第N条ごと、などに一つ（並びは src/core/lineDependencies.ts の lineReferences）。指す先が変わったり、指していた言葉や行が消えたりしたとき、確かめ直す行を決めるために使う",
    ),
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
  lines: z
    .array(lineMarkSchema)
    .optional()
    .describe("答えと論理式を作ったときの行ごとの指紋。変わった行だけを確かめ直すために使う"),
  answers: z.array(answerSchema),
  progress: progressSchema.optional(),
  formalization: formalizationSchema.nullable(),
  formalizing: formalizingSchema.optional(),
  exampleCache: exampleCacheSchema
    .optional()
    .describe(
      "check --examples で、利用者の例を今の述語の式に直したもの。言語モデルなしで確かめ直すために使う",
    ),
  // Read with savedPermissions, so a broken one is reported there and never stops loading the rest.
  permissions: z
    .unknown()
    .transform(keptPermissions)
    .optional()
    .describe("読み取った許可（形は savedPermissionsSchema）。ふだんの検査には使わない"),
});

export type Question = z.infer<typeof questionSchema>;
export type QuestionList = z.infer<typeof questionListSchema>;
export type Answer = z.infer<typeof answerSchema>;
export type Progress = z.infer<typeof progressSchema>;
export type Formalizing = z.infer<typeof formalizingSchema>;
export type State = z.infer<typeof stateSchema>;
export type LineMark = z.infer<typeof lineMarkSchema>;

export const emptyState = (sourceFile: string): State => ({
  version: STATE_VERSION,
  sourceFile,
  answers: [],
  formalization: null,
});
