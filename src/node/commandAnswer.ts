import { z } from "zod";
import type { ParseResult } from "../core/claudeOutput.js";
import type { Prompt } from "../core/prompts.js";

export const commandPrompt = (
  schema: z.ZodType,
  prompt: Prompt,
  previousError: string | null,
): string =>
  [
    prompt.system,
    "",
    prompt.user,
    "",
    "## 返し方",
    "次の JSON スキーマに合う JSON だけを返してください。説明の文やコードの囲みは要りません。",
    JSON.stringify(z.toJSONSchema(schema)),
    ...(previousError
      ? [
          "",
          `前回の答えは次の理由で受け付けられませんでした。直して返してください: ${previousError}`,
        ]
      : []),
  ].join("\n");

const MAX_ATTEMPTS = 2;

// A command-line model has no structured-output guarantee, so a malformed answer is asked again once.
export const answerWithRetry = async <Value>(
  ask: (previousError: string | null) => Promise<ParseResult<Value>>,
  giveUp: (error: string) => Error,
): Promise<Value> => {
  const attempt = async (remaining: number, previousError: string | null): Promise<Value> => {
    const result = await ask(previousError);
    if (result.ok) return result.value;
    if (remaining <= 1) throw giveUp(result.error);
    return attempt(remaining - 1, result.error);
  };
  return attempt(MAX_ATTEMPTS, null);
};
