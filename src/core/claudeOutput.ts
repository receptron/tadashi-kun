import { z } from "zod";
import { extractJsonText } from "./backend.js";
import { comparesIn, inexactComparisonValue } from "./savedJson.js";

// error is shown to the person; retryHint is sent back to the model, so it never quotes the answer.
export type ParseFailure = { ok: false; error: string; retryHint: string };

export type ParseResult<T> = { ok: true; value: T } | ParseFailure;

const NOT_JSON_HINT = "答えを JSON として読めませんでした。";
const NO_JSON_HINT = "答えに JSON が見つかりませんでした。";
const SCHEMA_MISMATCH_HINT = "答えが JSON スキーマに合いませんでした。";
const OUTPUT_SHAPE_HINT = "コマンドの出力が決まった形ではありませんでした。";
const INEXACT_HINT = "比較の value は、小数点や指数を使わない整数で書いてください。";

const failure = (error: string, retryHint: string): ParseFailure => ({
  ok: false,
  error,
  retryHint,
});

const claudeEnvelopeSchema = z.object({ result: z.string() });

const parseJson = (text: string): ParseResult<unknown> => {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    return failure(
      `JSON として読めません: ${error instanceof Error ? error.message : String(error)}`,
      NOT_JSON_HINT,
    );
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
    : failure(z.prettifyError(parsed.error), SCHEMA_MISMATCH_HINT);
};

// A formula's compared values are judged by the text, before JSON.parse has rounded them; `at` is
// where the answer sits in `json`.
export const inexactAnswerValue = (
  value: unknown,
  json: string,
  at: readonly string[] = [],
): string | undefined => (comparesIn(value) ? inexactComparisonValue(json, [at]) : undefined);

const exactValue = <Schema extends z.ZodType>(
  schema: Schema,
  value: unknown,
  raw: { json: string; at: readonly string[] },
): ParseResult<z.infer<Schema>> => {
  const inexact = inexactAnswerValue(value, raw.json, raw.at);
  return inexact === undefined
    ? checkedValue(schema, value)
    : failure(`比較の値「${inexact}」が整数ではありません`, INEXACT_HINT);
};

const parsedAs = <Schema extends z.ZodType>(
  schema: Schema,
  jsonText: string,
): ParseResult<z.infer<Schema>> => {
  const value = parseJson(jsonText);
  return value.ok ? exactValue(schema, value.value, { json: jsonText, at: [] }) : value;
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
  return jsonText === null ? failure(NO_JSON, NO_JSON_HINT) : parsedAs(schema, jsonText);
};

// For answers given in a declared format: the whole text is the JSON, nothing is cut out of it.
export const parseWholeAnswer = <Schema extends z.ZodType>(
  schema: Schema,
  text: string,
): ParseResult<z.infer<Schema>> =>
  text.trim().length === 0 ? failure(NO_JSON, NO_JSON_HINT) : parsedAs(schema, text);

export const parseClaudeOutput = <Schema extends z.ZodType>(
  schema: Schema,
  stdout: string,
): ParseResult<z.infer<Schema>> => {
  const outer = parseJson(stdout);
  if (!outer.ok) return outer;
  const envelope = claudeEnvelopeSchema.safeParse(outer.value);
  if (!envelope.success)
    return failure("claude コマンドの出力に result がありません", OUTPUT_SHAPE_HINT);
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
  if (!envelope.success) return failure(NO_STRUCTURED_OUTPUT, OUTPUT_SHAPE_HINT);
  const {
    is_error: isError,
    stop_reason: stopReason,
    result,
    structured_output: answer,
  } = envelope.data;
  if (isError === true || stopReason === "refusal")
    return { ok: false, refused: typeof result === "string" ? result.trim() : "" };
  return answer === undefined
    ? failure(NO_STRUCTURED_OUTPUT, OUTPUT_SHAPE_HINT)
    : exactValue(schema, answer, { json: stdout, at: ["structured_output"] });
};
