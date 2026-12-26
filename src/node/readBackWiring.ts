import type { Article } from "../core/articles.js";
import type { Formalization } from "../core/schema.js";
import { createLlm, type Llm, type LlmOptions } from "./llmChoice.js";
import type { Io } from "./pipeline.js";
import { readBackStep } from "./readBackStep.js";

const READ_BACK_ONLY_IN_CHECK =
  "--read-back は check でだけ使えます（例: tadashi-kun check --read-back 出張規程.txt）";

// Asked before any command runs, so no other command reads, sends or saves anything first.
export const readBackOptionProblem = (
  command: string | undefined,
  readBack: boolean | undefined,
): string | null => (readBack === true && command !== "check" ? READ_BACK_ONLY_IN_CHECK : null);

export type ReadBackRunOptions = LlmOptions & {
  "read-back"?: boolean | undefined;
  chosenLlm: Llm | null;
};

export type ReadBack = (
  formalization: Formalization,
  articles: readonly Article[],
) => Promise<void>;

// The model is chosen only when something is to be sent, so a run that sends nothing needs none.
export const readBackFor = (values: ReadBackRunOptions, io: Io): { readBack?: ReadBack } =>
  values["read-back"] === true
    ? {
        readBack: (formalization, articles) =>
          readBackStep(formalization, articles, {
            io,
            offline: values["no-llm"] === true,
            chooseLlm: () => values.chosenLlm ?? createLlm(values),
          }),
      }
    : {};
