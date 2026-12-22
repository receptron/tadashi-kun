import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { zodTextFormat } from "openai/helpers/zod";
import type { z } from "zod";
import { RETRY_ADVICE } from "../core/apiFailure.js";
import { commandFailureText } from "../core/commandFailure.js";
import { parseWholeAnswer, type ParseResult } from "../core/claudeOutput.js";
import type { Prompt } from "../core/prompts.js";
import { sentences } from "../core/sentences.js";
import { answerWithRetry, commandPrompt } from "./commandAnswer.js";
import { runCommand } from "./commandRun.js";
import { removeOnExit } from "./exitCleanup.js";
import type { GenerateJson } from "./llm.js";

export const CODEX_ADVICE =
  "Codex が使える状態か（codex login でログインしているかなど）を確かめてから、もう一度実行してください";

const CODEX_TIMEOUT_MS = 10 * 60 * 1000;
const IS_WINDOWS = process.platform === "win32";
// Relative names: the command runs inside the work folder, and with a shell on Windows a path
// holding a space would split into two arguments.
const SCHEMA_FILE = "schema.json";
const ANSWER_FILE = "answer.json";

const codexFailure = (what: string): Error =>
  new Error(sentences(`codex コマンド${what}`, CODEX_ADVICE));

// An empty folder and a read-only sandbox: the agent starts with none of the user's files and
// cannot change any, though the sandbox still lets it read elsewhere on the computer.
// On POSIX the folder is given with --cd rather than as the working folder, so codex is found from
// here, where doctor and --llm auto looked for it: a relative PATH entry would find another from
// that folder. Windows runs it through cmd, which does not quote arguments, so the folder there
// stays the working folder and the paths stay short and relative.
type CodexPlace = { cwd: string | undefined; root: string };

const placeFor = (folder: string): CodexPlace =>
  IS_WINDOWS ? { cwd: folder, root: "." } : { cwd: undefined, root: folder };

const codexArgs = ({ root }: CodexPlace, model: string | null): string[] => [
  "exec",
  "--sandbox",
  "read-only",
  "--ephemeral",
  "--skip-git-repo-check",
  "--color",
  "never",
  "--cd",
  root,
  "--output-schema",
  path.join(root, SCHEMA_FILE),
  "--output-last-message",
  path.join(root, ANSWER_FILE),
  ...(model ? ["--model", model] : []),
  "-",
];

const runCodex = async (folder: string, input: string, model: string | null): Promise<void> => {
  const place = placeFor(folder);
  const outcome = await runCommand({
    command: "codex",
    args: codexArgs(place, model),
    input,
    shell: IS_WINDOWS,
    timeout_ms: CODEX_TIMEOUT_MS,
    ...(place.cwd === undefined ? {} : { cwd: place.cwd }),
  });
  if (!outcome.ok) throw codexFailure(commandFailureText(outcome.failure));
};

const readAnswer = async (folder: string): Promise<string> => {
  try {
    return await readFile(path.join(folder, ANSWER_FILE), "utf8");
  } catch {
    return "";
  }
};

const askOnce = async <Schema extends z.ZodType>(
  folder: string,
  schema: Schema,
  prompt: Prompt,
  model: string | null,
  previousError: string | null,
): Promise<ParseResult<z.infer<Schema>>> => {
  await rm(path.join(folder, ANSWER_FILE), { force: true });
  await runCodex(folder, commandPrompt(schema, prompt, previousError), model);
  return parseWholeAnswer(schema, await readAnswer(folder));
};

const unreadable = (error: string): Error =>
  new Error(
    sentences(`codex コマンドの答えを決まった形として読めませんでした: ${error}`, RETRY_ADVICE),
  );

export const createCodexGenerator =
  (model: string | null): GenerateJson =>
  async (schema, prompt) => {
    const folder = await mkdtemp(path.join(tmpdir(), "tadashi-codex-"));
    const release = removeOnExit(folder);
    try {
      // OpenAI's strict form of the schema, which is what --output-schema expects.
      const strict = zodTextFormat(schema, "answer").schema;
      await writeFile(path.join(folder, SCHEMA_FILE), JSON.stringify(strict));
      return await answerWithRetry(
        (previousError) => askOnce(folder, schema, prompt, model, previousError),
        unreadable,
      );
    } finally {
      // A failed removal must not replace the answer or the error that came before it.
      await rm(folder, { recursive: true, force: true }).catch(() => undefined);
      release();
    }
  };
