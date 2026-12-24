import { z } from "zod";
import { extractJsonText } from "./backend.js";
import { jsonObjectCandidates } from "./jsonText.js";

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

const claudeEnvelopeSchema = z.object({ result: z.string() });

const parseJson = (text: string): ParseResult<unknown> => {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    return {
      ok: false,
      error: `JSON として読めません: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
};

const NO_JSON = "答えに JSON が見つかりません";

const parsedAs = <Schema extends z.ZodType>(
  schema: Schema,
  jsonText: string,
): ParseResult<z.infer<Schema>> => {
  const value = parseJson(jsonText);
  if (!value.ok) return value;
  const parsed = schema.safeParse(value.value);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, error: z.prettifyError(parsed.error) };
};

const firstAccepted = <Schema extends z.ZodType>(
  schema: Schema,
  text: string,
): ParseResult<z.infer<Schema>> | null =>
  jsonObjectCandidates(text).reduce<ParseResult<z.infer<Schema>> | null>((found, candidate) => {
    if (found !== null) return found;
    const result = schema.safeParse(candidate.value);
    return result.success ? { ok: true, value: result.data } : null;
  }, null);

// The first fenced block (or the outermost braces) is read first, as it always was. Only when that
// fails are the other objects in the answer tried, so backticks or a stray brace quoted in the
// answer do not throw away an answer that is there.
export const parseAnswerText = <Schema extends z.ZodType>(
  schema: Schema,
  text: string,
): ParseResult<z.infer<Schema>> => {
  const jsonText = extractJsonText(text);
  const first = jsonText === null ? null : parsedAs(schema, jsonText);
  if (first?.ok) return first;
  return firstAccepted(schema, text) ?? first ?? { ok: false, error: NO_JSON };
};

// For answers given in a declared format: the whole text is the JSON, nothing is cut out of it.
export const parseWholeAnswer = <Schema extends z.ZodType>(
  schema: Schema,
  text: string,
): ParseResult<z.infer<Schema>> =>
  text.trim().length === 0 ? { ok: false, error: NO_JSON } : parsedAs(schema, text);

export const parseClaudeOutput = <Schema extends z.ZodType>(
  schema: Schema,
  stdout: string,
): ParseResult<z.infer<Schema>> => {
  const outer = parseJson(stdout);
  if (!outer.ok) return outer;
  const envelope = claudeEnvelopeSchema.safeParse(outer.value);
  if (!envelope.success) return { ok: false, error: "claude コマンドの出力に result がありません" };
  return parseAnswerText(schema, envelope.data.result);
};
