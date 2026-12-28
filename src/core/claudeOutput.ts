import { z } from "zod";
import { extractJsonText } from "./backend.js";
import { answerTextProblem } from "./savedJson.js";

// error is shown to the person; retryHint is sent back to the model, so it never quotes the answer.
export type ParseFailure = { ok: false; error: string; retryHint: string };

export type ParseResult<T> = { ok: true; value: T } | ParseFailure;

const NOT_JSON_HINT = "答えを JSON として読めませんでした。";
const NO_JSON_HINT = "答えに JSON が見つかりませんでした。";
const SCHEMA_MISMATCH_HINT = "答えが JSON スキーマに合いませんでした。";
const OUTPUT_SHAPE_HINT = "コマンドの出力が決まった形ではありませんでした。";
const ANSWER_TEXT_HINT =
  "答えは JSON の要素一つにし、一つの要素に同じ名前を二度書かず、比較の value は小数点や指数を使わない整数で書いてください。";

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

// The answer's text is judged before its parsed value, which has lost repeated names and fractions.
const exactValue = <Schema extends z.ZodType>(
  schema: Schema,
  value: unknown,
  raw: { json: string; at: readonly string[] },
): ParseResult<z.infer<Schema>> => {
  const problem = answerTextProblem(raw.json, raw.at);
  return problem === undefined ? checkedValue(schema, value) : failure(problem, ANSWER_TEXT_HINT);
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

const isJsonOpenedBy =
  (opener: string) =>
  (text: string): boolean =>
    text.startsWith(opener) && parseJson(text).ok;

const isJsonObject = isJsonOpenedBy("{");

const wholeJsonWhere = (text: string, isWanted: (json: string) => boolean): string | null => {
  const trimmed = text.trim();
  if (isWanted(trimmed)) return trimmed;
  const lines = trimmed.split("\n");
  const fenced =
    lines.length >= 2 &&
    LINE_FENCE_OPEN.test(lines[0].trim()) &&
    lines[lines.length - 1].trim() === LINE_FENCE_CLOSE;
  const inner = fenced ? lines.slice(1, -1).join("\n").trim() : "";
  return fenced && isWanted(inner) ? inner : null;
};

// An answer that is a JSON object as a whole, bare or in one fenced block, is read whole: backticks or
// braces quoted inside its strings must not be mistaken for a fence or a smaller object.
export const wholeJsonText = (text: string): string | null => wholeJsonWhere(text, isJsonObject);

// A whole answer that is an array is read for its one object, so nothing beside it is dropped unseen.
const arrayProblem = (text: string): string | undefined => {
  const array = wholeJsonWhere(text, isJsonOpenedBy("["));
  return array === null ? undefined : answerTextProblem(array);
};

export const parseAnswerText = <Schema extends z.ZodType>(
  schema: Schema,
  text: string,
): ParseResult<z.infer<Schema>> => {
  const problem = arrayProblem(text);
  if (problem !== undefined) return failure(problem, ANSWER_TEXT_HINT);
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
