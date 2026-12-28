import type { z } from "zod";
import type { Prompt } from "../src/core/prompts.js";
import { SECTION_CHARS } from "../src/core/sections.js";
import type { Formalization } from "../src/core/schema.js";
import { questionListSchema, type QuestionList, type State } from "../src/core/state.js";
import type { GenerateJson } from "../src/node/llm.js";
import type { Deps, Io } from "../src/node/pipeline.js";
import { strictReply } from "./strictReply.js";

export type Script = { confirms: boolean[]; inputs: string[] };

export const fakeIo = (
  script: Script = { confirms: [], inputs: [] },
): Io & { lines: string[]; confirmed: string[]; asked: string[] } => {
  const lines: string[] = [];
  const confirmed: string[] = [];
  const asked: string[] = [];
  return {
    lines,
    confirmed,
    asked,
    print: (line) => lines.push(line),
    choose: async (question, options) => {
      asked.push(question);
      return options[options.length - 1];
    },
    confirm: async (message) => {
      confirmed.push(message);
      return script.confirms.shift() ?? true;
    },
    input: async () => script.inputs.shift() ?? "",
  };
};

export const tokenize = () => [];

// questionLists answers one request each, in order; questions answers every request after them.
export const fakeGenerate = (
  answers: {
    questions?: QuestionList;
    questionLists?: QuestionList[];
    formalizations?: Formalization[];
  },
  prompts: Prompt[] = [],
): GenerateJson =>
  (async <Schema extends z.ZodType>(schema: Schema, prompt: Prompt): Promise<z.infer<Schema>> => {
    prompts.push(prompt);
    const value = Object.is(schema, questionListSchema)
      ? (answers.questionLists?.shift() ?? answers.questions)
      : answers.formalizations?.shift();
    if (value === undefined) throw new Error("偽の言語モデルに答えが用意されていません");
    return strictReply(schema, value);
  }) satisfies GenerateJson;

export const deps = (overrides: Partial<Deps>): Deps => ({
  io: fakeIo(),
  save: async () => undefined,
  tokenize,
  generate: null,
  runLean: null,
  ...overrides,
});

export const longText = [1, 2, 3]
  .map((n) => `第${n}条 ${"あ".repeat(SECTION_CHARS - 10)}。`)
  .join("\n");

export const questionFor = (article: string): QuestionList => ({
  questions: [
    {
      id: "x",
      articles: [article],
      kind: "k",
      question: `${article}？`,
      options: ["a", "b"],
      reason: "r",
    },
  ],
});

// Answers each section's request with one question about that section's first article.
export const sectionGenerate = (prompts: Prompt[]): GenerateJson =>
  (async <Schema extends z.ZodType>(schema: Schema, prompt: Prompt): Promise<z.infer<Schema>> => {
    prompts.push(prompt);
    const article = /^(第[0-9]+条) /m.exec(prompt.user)?.[1] ?? "";
    return schema.parse(questionFor(article));
  }) satisfies GenerateJson;

export const recorder = () => {
  const saved: State[] = [];
  return { saved, save: async (state: State) => void saved.push(state) };
};
