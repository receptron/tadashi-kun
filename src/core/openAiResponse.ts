import { z } from "zod";

// Only the parts read here, checked at run time: a compatible server may send anything.
const partSchema = z.object({
  type: z.string(),
  text: z.string().optional(),
  refusal: z.string().optional(),
});

const itemSchema = z.object({
  type: z.string(),
  status: z.string().nullish(),
  phase: z.string().nullish(),
  content: z.array(partSchema).nullish(),
});

const responseSchema = z.object({
  status: z.string().nullish(),
  error: z.object({ code: z.string().nullish(), message: z.string().nullish() }).nullish(),
  incomplete_details: z.object({ reason: z.string().nullish() }).nullish(),
  output: z.array(itemSchema),
});

type Item = z.infer<typeof itemSchema>;
type ResponseShape = z.infer<typeof responseSchema>;

export type OpenAiReading =
  | { kind: "answer"; text: string }
  | { kind: "refused"; refusal: string }
  | { kind: "failed"; reason: string }
  | { kind: "unfinished"; reason: string }
  | { kind: "unreadable" };

const messagesOf = (response: ResponseShape): Item[] =>
  response.output.filter((item) => item.type === "message");

const partsOf = (messages: Item[], type: string): z.infer<typeof partSchema>[] =>
  messages.flatMap((message) => message.content ?? []).filter((part) => part.type === type);

const refusalOf = (messages: Item[]): string | null => {
  const refusals = partsOf(messages, "refusal").map((part) => part.refusal ?? "");
  return refusals.length > 0 ? refusals.join(" ") : null;
};

// The response and each message carry their own status, and a server may leave the overall one
// out yet still say why it stopped; an answer is whole only when none of them says otherwise.
const unfinishedReason = (response: ResponseShape, messages: Item[]): string | null => {
  if (response.status && response.status !== "completed")
    return response.incomplete_details?.reason ?? response.status;
  if (response.incomplete_details) return response.incomplete_details.reason ?? "incomplete";
  const unfinished = messages.find((message) => message.status && message.status !== "completed");
  return unfinished?.status ?? null;
};

// A model may send commentary before its final answer; once any message is marked, only the
// final answer is read. Messages from servers that mark no phase are all read.
const answerMessages = (messages: Item[]): Item[] =>
  messages.some((message) => message.phase)
    ? messages.filter((message) => message.phase === "final_answer")
    : messages;

// Every piece of every message taken must be text: an empty message, a piece with no text or a
// piece of another kind is a broken answer, and reading the rest would answer something else.
const answerOf = (answers: Item[]): OpenAiReading => {
  const pieces = answers.map((message) => message.content ?? []);
  const texts = pieces.flat().map((part) => (part.type === "output_text" ? part.text : undefined));
  const broken =
    pieces.some((content) => content.length === 0) || texts.some((text) => text === undefined);
  return broken ? { kind: "unreadable" } : { kind: "answer", text: texts.join("") };
};

export const readOpenAiResponse = (raw: unknown): OpenAiReading => {
  const parsed = responseSchema.safeParse(raw);
  if (!parsed.success) return { kind: "unreadable" };
  const { error } = parsed.data;
  if (error) return { kind: "failed", reason: error.code ?? error.message ?? "error" };
  const messages = messagesOf(parsed.data);
  const refusal = refusalOf(messages);
  if (refusal !== null) return { kind: "refused", refusal };
  const unfinished = unfinishedReason(parsed.data, messages);
  if (unfinished !== null) return { kind: "unfinished", reason: unfinished };
  return answerOf(answerMessages(messages));
};
