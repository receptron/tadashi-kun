import { readFile } from "node:fs/promises";
import type { Command } from "../core/plan.js";
import { createLlm, type Llm, type LlmOptions } from "./llmChoice.js";
import type { Io } from "./pipeline.js";
import { savePermissionsToFile } from "./permissionsSave.js";
import {
  permissionsStep,
  type PermissionsCommand,
  type PermissionsRun,
} from "./permissionsStep.js";

const PERMISSIONS_COMMANDS: readonly string[] = ["check", "formalize", "verify"];

const PERMISSIONS_ONLY_THERE =
  "--permissions は check・formalize・verify でだけ使えます（例: tadashi-kun check --permissions 出張規程.txt）";

// Asked before any command runs, so no other command reads, sends or saves anything first.
export const permissionsOptionProblem = (
  command: string | undefined,
  permissions: boolean | undefined,
): string | null =>
  permissions === true && !PERMISSIONS_COMMANDS.includes(command ?? "")
    ? PERMISSIONS_ONLY_THERE
    : null;

export type PermissionsRunOptions = LlmOptions & {
  permissions?: boolean | undefined;
  chosenLlm: Llm | null;
  command: Command;
};

// What this run last wrote to the answer file, or what it found there when it wrote nothing.
export type WrittenState = { text: string | null; before: string | null };

const isMissing = (error: unknown): boolean =>
  error instanceof Error && "code" in error && error.code === "ENOENT";

// A file that is gone is simply not the one this run wrote; any other failure to read it is
// thrown, so it is never mistaken for someone having rewritten it.
export const readIfPresent = async (file: string): Promise<string | null> => {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if (isMissing(error)) return null;
    throw new Error(`答えのファイルを読めませんでした（${file}）`, { cause: error });
  }
};

export type Permissions = (run: PermissionsRun) => Promise<void>;

const isPermissionsCommand = (command: Command): command is PermissionsCommand =>
  PERMISSIONS_COMMANDS.includes(command);

// Nothing is added unless asked for, so an ordinary run reads, sends and saves exactly as before.
// The model is chosen only when something is to be sent.
export const permissionsFor = (
  values: PermissionsRunOptions,
  io: Io,
  stateFile: string,
  written: WrittenState,
): { permissions?: Permissions } => {
  const { command } = values;
  if (values.permissions !== true || !isPermissionsCommand(command)) return {};
  return {
    permissions: (run) =>
      permissionsStep(run, {
        io,
        command,
        offline: values["no-llm"] === true,
        chooseLlm: () => values.chosenLlm ?? createLlm(values),
        savedText: () => written.text ?? written.before,
        save: (expected, block) =>
          savePermissionsToFile(stateFile, expected, block, () => readIfPresent(stateFile)),
      }),
  };
};
