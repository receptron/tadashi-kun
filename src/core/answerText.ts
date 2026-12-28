import { z } from "zod";

// Replies whose raw text is judged before parsing (formula and permission replies). Others are read
// as they always were: an example reply keeps a refusal beside a malformed sibling, for instance.
const answerTextGated = z.registry<{ gated: true }>();

export const gatedAnswer = <Schema extends z.ZodType>(schema: Schema): Schema => {
  answerTextGated.add(schema, { gated: true });
  return schema;
};

export const isGatedAnswer = (schema: z.ZodType): boolean => answerTextGated.has(schema);

const LINE_FENCE_OPEN = /^```(?:json)?$/;
const LINE_FENCE_CLOSE = "```";
const OPENERS = /[[{]/;

const isJson = (text: string): boolean => {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
};

const fencedInner = (trimmed: string): string => {
  const lines = trimmed.split("\n");
  const fenced =
    lines.length >= 2 &&
    LINE_FENCE_OPEN.test(lines[0].trim()) &&
    lines[lines.length - 1].trim() === LINE_FENCE_CLOSE;
  return fenced ? lines.slice(1, -1).join("\n").trim() : "";
};

// From the first bracket of either kind to the last, so nothing written beside the answer in the
// same JSON is cut away unseen.
const proseSpan = (trimmed: string): string => {
  const start = trimmed.search(OPENERS);
  const end = Math.max(trimmed.lastIndexOf("}"), trimmed.lastIndexOf("]"));
  return start >= 0 && end > start ? trimmed.slice(start, end + 1) : "";
};

// The one JSON value an answer gives, picked once: the whole text, one fenced block that is the
// whole text, or the span inside prose. What is picked is both judged and parsed.
export const selectedAnswerJson = (text: string): string | null => {
  const trimmed = text.trim();
  return (
    [trimmed, fencedInner(trimmed), proseSpan(trimmed)].find(
      (candidate) => candidate.length > 0 && isJson(candidate),
    ) ?? null
  );
};

// The answer itself, once its text has passed: the object, or the one object of an array.
export const answerObject = (value: unknown): unknown =>
  Array.isArray(value) && value.length === 1 ? value[0] : value;
