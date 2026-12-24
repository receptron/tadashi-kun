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

const NO_JSON = "答えに JSON が見つかりません";

const checkedValue = <Schema extends z.ZodType>(
  schema: Schema,
  value: unknown,
): ParseResult<z.infer<Schema>> => {
  const parsed = schema.safeParse(value);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, error: z.prettifyError(parsed.error) };
};

const parsedAs = <Schema extends z.ZodType>(
  schema: Schema,
  jsonText: string,
): ParseResult<z.infer<Schema>> => {
  const value = parseJson(jsonText);
  return value.ok ? checkedValue(schema, value.value) : value;
};

const LINE_FENCE_OPEN = /^```(?:json)?$/;
const LINE_FENCE_CLOSE = "```";

const isJsonObject = (text: string): boolean => text.startsWith("{") && parseJson(text).ok;

// An answer that is a JSON object as a whole, bare or in one fenced block, is read whole: backticks or
// braces quoted inside its strings must not be mistaken for a fence or a smaller object.
export const wholeJsonText = (text: string): string | null => {
  const trimmed = text.trim();
  if (isJsonObject(trimmed)) return trimmed;
  const lines = trimmed.split("\n");
  const fenced =
    lines.length >= 2 &&
    LINE_FENCE_OPEN.test(lines[0].trim()) &&
    lines[lines.length - 1].trim() === LINE_FENCE_CLOSE;
  const inner = fenced ? lines.slice(1, -1).join("\n").trim() : "";
  return fenced && isJsonObject(inner) ? inner : null;
};

export const parseAnswerText = <Schema extends z.ZodType>(
  schema: Schema,
  text: string,
): ParseResult<z.infer<Schema>> => {
  const jsonText = wholeJsonText(text) ?? extractJsonText(text);
  return jsonText === null ? { ok: false, error: NO_JSON } : parsedAs(schema, jsonText);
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

// Every field is read on its own, so a malformed neighbour cannot turn a stop into a re-ask.
const structuredEnvelopeSchema = z.object({
  is_error: z.unknown().optional(),
  stop_reason: z.unknown().optional(),
  result: z.unknown().optional(),
  structured_output: z.unknown().optional(),
});

export type StructuredClaudeReading<Value> = ParseResult<Value> | { ok: false; refused: string };

const NO_STRUCTURED_OUTPUT = "claude コマンドの出力に structured_output がありません";

// For a claude run given --json-schema: only structured_output is the answer. A refusal or an error
// the command reports is not asked again; the text in result is never searched for JSON.
export const parseClaudeStructuredOutput = <Schema extends z.ZodType>(
  schema: Schema,
  stdout: string,
): StructuredClaudeReading<z.infer<Schema>> => {
  const outer = parseJson(stdout);
  if (!outer.ok) return outer;
  const envelope = structuredEnvelopeSchema.safeParse(outer.value);
  if (!envelope.success) return { ok: false, error: NO_STRUCTURED_OUTPUT };
  const {
    is_error: isError,
    stop_reason: stopReason,
    result,
    structured_output: answer,
  } = envelope.data;
  if (isError === true || stopReason === "refusal")
    return { ok: false, refused: typeof result === "string" ? result.trim() : "" };
  return answer === undefined
    ? { ok: false, error: NO_STRUCTURED_OUTPUT }
    : checkedValue(schema, answer);
};
