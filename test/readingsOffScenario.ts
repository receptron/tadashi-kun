import { createHash } from "node:crypto";
import type { z } from "zod";
import type { Prompt } from "../src/core/prompts.js";
import type { Formalization } from "../src/core/schema.js";
import { sourceDigest } from "../src/core/sourceChange.js";
import { emptyState, type Answer, type State } from "../src/core/state.js";
import type { GenerateJson } from "../src/node/llm.js";
import type { Deps } from "../src/node/pipeline.js";
import { longText } from "./pipelineFakes.js";
import { strictReply } from "./strictReply.js";

// Runs that cover retries, a rejected reading with a correction, checkpoints and a resume, recorded
// in full so a run without --readings can be compared with what main recorded for the same runs.

type Scenario = {
  name: string;
  text: string;
  state: State;
  replies: Formalization[];
  confirms: boolean[];
  inputs: string[];
};

export type Transcript = {
  name: string;
  prompts: string[];
  lines: string[];
  saves: string[];
  result: string;
};

const good = (n: number, article: string): Formalization => ({
  entity: "出張",
  predicates: [{ id: `P${n}`, label: `性質${n}` }],
  rules: [
    {
      id: `r${n}`,
      article,
      source: "s",
      when: [],
      then: { kind: "all", literals: [{ predicate: `P${n}`, negated: false }] },
    },
  ],
  assumptions: [],
  limitations: [],
});

const broken = (n: number): Formalization => ({ ...good(n, "第1条"), predicates: [] });

const ANSWERS: Answer[] = [
  { questionId: "q1", articles: ["第1条"], question: "問1", answer: "答1" },
  { questionId: "q2", articles: ["第3条"], question: "問2", answer: "答2" },
  { questionId: "q3", articles: [], question: "問3", answer: "答3" },
];

const SHORT = "第1条 会社は旅費を支給する。\n第2条 日帰りは支給しない。";

export const SCENARIOS: Scenario[] = [
  {
    name: "short",
    text: SHORT,
    state: { ...emptyState("x"), answers: ANSWERS },
    replies: [broken(1), good(2, "第1条"), good(3, "第2条")],
    confirms: [false, true],
    inputs: ["第2条も式にしてください"],
  },
  {
    name: "sections",
    text: longText,
    state: { ...emptyState("x"), answers: ANSWERS },
    replies: [broken(1), good(2, "第1条"), good(3, "第2条"), good(4, "第2条"), good(5, "第3条")],
    confirms: [true, false, true, true],
    inputs: ["直し"],
  },
  {
    name: "resume",
    text: longText,
    state: {
      ...emptyState("x"),
      answers: ANSWERS,
      sourceDigest: sourceDigest(longText),
      formalizing: { formalization: good(9, "第1条"), sectionsDone: 1, sectionCount: 3 },
    },
    replies: [good(6, "第2条"), good(7, "第3条")],
    confirms: [true, true, true],
    inputs: [],
  },
];

// The long sections are made of one repeated character, kept short in the recording.
const FILLER = /あ{2,}/gu;

const hashed = (text: string): string => createHash("sha256").update(text).digest("hex");

type FormalizeStep = (text: string, state: State, deps: Deps) => Promise<State>;

export const record = async (scenario: Scenario, step: FormalizeStep): Promise<Transcript> => {
  const prompts: string[] = [];
  const lines: string[] = [];
  const saves: string[] = [];
  const replies = [...scenario.replies];
  const confirms = [...scenario.confirms];
  const inputs = [...scenario.inputs];
  const generate = (async <Schema extends z.ZodType>(
    schema: Schema,
    prompt: Prompt,
  ): Promise<z.infer<Schema>> => {
    prompts.push(hashed(`${prompt.system}\n${prompt.user}`));
    return strictReply(schema, replies.shift());
  }) satisfies GenerateJson;
  const deps: Deps = {
    io: {
      print: (line) => void lines.push(line.replace(FILLER, (run) => `あ×${run.length}`)),
      choose: async (__question, options) => options[0] ?? "",
      confirm: async (message) => {
        lines.push(`? ${message}`);
        return confirms.shift() ?? true;
      },
      input: async (message) => {
        lines.push(`> ${message}`);
        return inputs.shift() ?? "";
      },
    },
    save: async (state) => void saves.push(JSON.stringify(state)),
    tokenize: () => [],
    generate,
    runLean: null,
  };
  const result = await step(scenario.text, scenario.state, deps).then(
    (state) => JSON.stringify(state),
    (error: unknown) => `throw ${error instanceof Error ? error.message : String(error)}`,
  );
  return { name: scenario.name, prompts, lines, saves, result };
};
