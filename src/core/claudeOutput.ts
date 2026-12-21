import { z } from "zod";
import { extractJsonText } from "./backend.js";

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

export const parseAnswerText = <Schema extends z.ZodType>(
  schema: Schema,
  text: string,
): ParseResult<z.infer<Schema>> => {
  const jsonText = extractJsonText(text);
  if (jsonText === null) return { ok: false, error: "答えに JSON が見つかりません" };
  const inner = parseJson(jsonText);
  if (!inner.ok) return inner;
  const parsed = schema.safeParse(inner.value);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, error: z.prettifyError(parsed.error) };
};

// For answers given in a declared format: the whole text is the JSON, nothing is cut out of it.
export const parseWholeAnswer = <Schema extends z.ZodType>(
  schema: Schema,
  text: string,
): ParseResult<z.infer<Schema>> => {
  if (text.trim().length === 0) return { ok: false, error: "答えに JSON が見つかりません" };
  const value = parseJson(text);
  if (!value.ok) return value;
  const parsed = schema.safeParse(value.value);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, error: z.prettifyError(parsed.error) };
};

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
