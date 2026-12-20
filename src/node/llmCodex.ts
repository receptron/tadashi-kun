import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { zodTextFormat } from "openai/helpers/zod";
import type { z } from "zod";
import { RETRY_ADVICE } from "../core/apiFailure.js";
import { parseAnswerText, type ParseResult } from "../core/claudeOutput.js";
import type { Prompt } from "../core/prompts.js";
import { sentences } from "../core/sentences.js";
import { answerWithRetry, commandPrompt } from "./commandAnswer.js";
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

const detailOf = (stderr: string[]): string => {
  const text = stderr.join("").trim();
  return text.length > 0 ? `: ${text}` : "";
};

// An empty folder and a read-only sandbox, so the agent cannot read or change the user's files.
const codexArgs = (model: string | null): string[] => [
  "exec",
  "--sandbox",
  "read-only",
  "--ephemeral",
  "--skip-git-repo-check",
  "--color",
  "never",
  "--cd",
  ".",
  "--output-schema",
  SCHEMA_FILE,
  "--output-last-message",
  ANSWER_FILE,
  ...(model ? ["--model", model] : []),
  "-",
];

const runCodex = (folder: string, input: string, model: string | null): Promise<void> =>
  new Promise((resolve, reject) => {
    const child = spawn("codex", codexArgs(model), {
      cwd: folder,
      shell: IS_WINDOWS,
      signal: AbortSignal.timeout(CODEX_TIMEOUT_MS),
    });
    const stderr: string[] = [];
    child.stdout.resume();
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk.toString("utf8")));
    child.on("error", (error) => reject(codexFailure(`を実行できませんでした: ${error.message}`)));
    child.on("close", (code) =>
      code === 0
        ? resolve()
        : reject(codexFailure(`が終了値 ${code} で終わりました${detailOf(stderr)}`)),
    );
    child.stdin.end(input);
  });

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
  return parseAnswerText(schema, await readAnswer(folder));
};

const unreadable = (error: string): Error =>
  new Error(
    sentences(`codex コマンドの答えを決まった形として読めませんでした: ${error}`, RETRY_ADVICE),
  );

export const createCodexGenerator =
  (model: string | null): GenerateJson =>
  async (schema, prompt) => {
    const folder = await mkdtemp(path.join(tmpdir(), "tadashi-codex-"));
    try {
      // OpenAI's strict form of the schema, which is what --output-schema expects.
      const strict = zodTextFormat(schema, "answer").schema;
      await writeFile(path.join(folder, SCHEMA_FILE), JSON.stringify(strict));
      return await answerWithRetry(
        (previousError) => askOnce(folder, schema, prompt, model, previousError),
        unreadable,
      );
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  };
