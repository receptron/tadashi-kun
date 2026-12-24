import path from "node:path";
import { visibleText } from "../core/articleList.js";
import type { AgentGate } from "../core/agentGate.js";
import { exampleText } from "../core/exampleReadback.js";
import type { ExampleSource } from "../core/examples.js";
import { stateWithReadings } from "../core/exampleSave.js";
import type { State } from "../core/state.js";
import { withSentNotice } from "./articleShow.js";
import { readExampleFile, type ExampleRequest } from "./exampleCheck.js";
import type { GenerateJson } from "./llm.js";
import { createLlm, type Llm, type LlmOptions } from "./llmChoice.js";
import type { Io, VerifyResult } from "./pipeline.js";

export const EXAMPLES_SEND_QUESTION = "この例を言語モデルに送って式に直しますか？";

export type ExampleLlm = { generate: GenerateJson; exampleGate: AgentGate };

// Asked on its own: agreeing to send the articles is not agreeing to send the examples.
const confirmSend =
  (io: Io, getLlm: () => ExampleLlm) =>
  async (missing: ExampleSource[]): Promise<boolean> => {
    const { exampleGate } = getLlm();
    if (exampleGate.kind === "refuse") throw new Error(exampleGate.message);
    if (exampleGate.kind === "notice") io.print(exampleGate.line);
    withSentNotice([
      "次の例を、対象と述語の名前・説明といっしょに言語モデルに送り、式に直します（規則と条文は送りません）。",
      ...missing.map((source) => `  ${source.line}行目: ${exampleText(source)}`),
    ]).forEach((line) => io.print(visibleText(line)));
    return io.confirm(EXAMPLES_SEND_QUESTION);
  };

// The model is chosen only when an example has to be sent, so saved readings need none.
const chosenOnce = (make: () => ExampleLlm): (() => ExampleLlm) => {
  const chosen: { llm: ExampleLlm | null } = { llm: null };
  return () => (chosen.llm ??= make());
};

const NEEDS_MODEL_FOR_EXAMPLES = "例を式に直すには言語モデルが要ります";

export type ExampleOptions = {
  io: Io;
  offline: boolean;
  file: string;
  chooseLlm: () => ExampleLlm | null;
};

export const exampleRequest = (
  sources: ExampleSource[],
  options: ExampleOptions,
): ExampleRequest => {
  const getLlm = chosenOnce(() => {
    const llm = options.chooseLlm();
    if (llm === null) throw new Error(NEEDS_MODEL_FOR_EXAMPLES);
    return llm;
  });
  return {
    sources,
    deps: {
      io: options.io,
      offline: options.offline,
      getGenerator: () => getLlm().generate,
      confirmSend: confirmSend(options.io, getLlm),
      fileLabel: path.basename(options.file),
    },
  };
};

const EXAMPLES_ONLY_IN_CHECK =
  "--examples は check でだけ使えます（例: tadashi-kun check --examples 出張規程.例.txt 出張規程.txt）";

// Asked before any command runs, so no other command reads, sends or saves anything first.
export const examplesOptionProblem = (
  command: string | undefined,
  file: string | undefined,
): string | null => (file !== undefined && command !== "check" ? EXAMPLES_ONLY_IN_CHECK : null);

// Read before anything is asked or sent, so a mistake in the file costs nothing.
export const examplesToCheck = async (file: string | undefined): Promise<ExampleSource[] | null> =>
  file === undefined ? null : readExampleFile(file);

// A check that could not finish (exit 2) keeps no new reading.
export const withReadings = (state: State, result: VerifyResult, code: number): State | null =>
  result.examples?.kind === "completed"
    ? stateWithReadings(state, result.examples.fresh, code !== 2)
    : null;

export type ExampleRunOptions = LlmOptions & {
  examples?: string | undefined;
  exampleSources: ExampleSource[] | null;
  chosenLlm: Llm | null;
};

export const examplesFor = (values: ExampleRunOptions, io: Io): { examples?: ExampleRequest } =>
  values.exampleSources === null
    ? {}
    : {
        examples: exampleRequest(values.exampleSources, {
          io,
          offline: values["no-llm"] === true,
          file: values.examples ?? "",
          chooseLlm: () => values.chosenLlm ?? createLlm(values),
        }),
      };
