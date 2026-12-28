import type { AgentGate } from "../src/core/agentGate.js";
import { splitArticles } from "../src/core/articles.js";
import { permissionsToSave, type PermissionBlock } from "../src/core/permissionExtraction.js";
import { PERMISSION_NOTICES } from "../src/core/permissionReport.js";
import type { Formalization, Permission } from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import { sourceDigest } from "../src/core/sourceChange.js";
import { emptyState, stateSchema, type State } from "../src/core/state.js";
import type { GenerateJson } from "../src/node/llm.js";
import type { Io } from "../src/node/pipeline.js";
import type { PermissionsSaved } from "../src/node/permissionsSave.js";
import {
  permissionsStep,
  type PermissionsCommand,
  type PermissionsRun,
} from "../src/node/permissionsStep.js";
import { formalizationOf, lit, rule } from "./helpers.js";
import { fullReply, type WrittenReply } from "./permissionReplies.js";
import { strictReply } from "./strictReply.js";

export const formalization: Formalization = formalizationOf(
  ["Remote", "Training"],
  [rule("rule1", [lit("Training")], "all", [lit("Remote", true)])],
);
export const TEXT = "第1条 研修中は在宅勤務をしてはならない。\n第2条 在宅勤務をしてもよい。";
export const mayWorkRemotely: Permission = {
  id: "permission1",
  article: "第2条",
  source: "在宅勤務をしてもよい。",
  when: [],
  permits: lit("Remote"),
};

export const stateOf = (overrides: Partial<State> = {}): State =>
  stateSchema.parse({
    ...emptyState("規程.txt"),
    formalization,
    sourceDigest: sourceDigest(TEXT),
    ...overrides,
  });
export const textOf = (state: State): string => `${JSON.stringify(state, null, 2)}\n`;
export const withBlock = (state: State, block: PermissionBlock): State => ({
  ...state,
  permissions: permissionsToSave(state, block) ?? undefined,
});

export type Fake = {
  replies?: (WrittenReply | Error)[];
  gate?: AgentGate;
  agrees?: boolean;
  noModel?: boolean;
  saved?: PermissionsSaved | Error;
  // The print call (counted from 1) that throws.
  printFailsAt?: number;
  // The answer file as written, when it is not simply the state.
  text?: string;
};

// Everything shown, asked and sent, in the order it happened.
export type Recorded = {
  lines: string[];
  asked: string[];
  sent: string[];
  events: string[];
  // How many times a model was chosen.
  selections: number;
};

const fakeGenerate = (replies: (WrittenReply | Error)[], recorded: Recorded): GenerateJson => {
  const queue = [...replies];
  return async (schema, prompt) => {
    recorded.sent.push(prompt.user);
    recorded.events.push(`send:${prompt.user}`);
    const next = queue.shift() ?? new Error("答えがありません");
    if (next instanceof Error) throw next;
    return strictReply(schema, fullReply(next));
  };
};

const io = (recorded: Recorded, fake: Fake): Io => ({
  print: (line) => {
    recorded.events.push(`print:${line}`);
    if (recorded.events.filter((event) => event.startsWith("print:")).length === fake.printFailsAt)
      throw new Error("書けません");
    recorded.lines.push(line);
  },
  confirm: async (question) => {
    recorded.asked.push(question);
    recorded.events.push(`confirm:${question}`);
    return fake.agrees ?? true;
  },
  choose: async () => {
    throw new Error("選ばせない");
  },
  input: async () => {
    throw new Error("入力させない");
  },
});

export const run = async (
  command: PermissionsCommand,
  state: State | null,
  overrides: Partial<PermissionsRun> & { offline?: boolean } = {},
  fake: Fake = {},
) => {
  const recorded: Recorded = { lines: [], asked: [], sent: [], events: [], selections: 0 };
  const saves: { expected: string; block: PermissionBlock }[] = [];
  const generate = fakeGenerate(
    fake.replies ?? [{ predicates: [], permissions: [mayWorkRemotely] }],
    recorded,
  );
  const runState: PermissionsRun = {
    articles: splitArticles(TEXT),
    analysis: command === "formalize" ? null : analyze(formalization),
    exitCode: 0,
    ...overrides,
  };
  await permissionsStep(runState, {
    io: io(recorded, fake),
    command,
    offline: overrides.offline ?? false,
    chooseLlm: () => {
      recorded.selections += 1;
      return fake.noModel === true
        ? null
        : { generate, permissionsGate: fake.gate ?? { kind: "none" } };
    },
    savedText: () => fake.text ?? (state === null ? null : textOf(state)),
    save: async (expected, block) => {
      saves.push({ expected, block });
      if (fake.saved instanceof Error) throw fake.saved;
      return fake.saved ?? "saved";
    },
  });
  return { ...recorded, saves, output: recorded.lines.join("\n") };
};

export const notice = (key: keyof typeof PERMISSION_NOTICES): string => PERMISSION_NOTICES[key];
