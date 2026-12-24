import { z } from "zod";
import { exampleReplyEntrySchema, exampleReplySchema } from "./exampleTranslation.js";

const looseReplySchema = z.object({ examples: z.array(z.unknown()) });
const entryIdSchema = z.object({ id: z.string() });
const refusalSchema = z.object({ unsupported: z.array(z.unknown()) });

type ReplyEntry = z.infer<typeof exampleReplyEntrySchema>;

const idOf = (entry: unknown): string | null => {
  const parsed = entryIdSchema.safeParse(entry);
  return parsed.success ? parsed.data.id : null;
};

const refusedPhrases = (entries: unknown[]): string[] => [
  ...new Set(
    entries.flatMap((entry) => {
      const parsed = refusalSchema.safeParse(entry);
      return parsed.success
        ? parsed.data.unsupported.filter((phrase): phrase is string => typeof phrase === "string")
        : [];
    }),
  ),
];

// One answer per requested id: a refusal wins over anything else given for it; otherwise exactly
// one well-formed answer is kept, and an id with none, several or a malformed one is left out.
const settledEntry = (id: string, entries: unknown[]): ReplyEntry | null => {
  const phrases = refusedPhrases(entries);
  if (phrases.length > 0) return { id, premise: [], expected: [], unsupported: phrases };
  if (entries.length !== 1) return null;
  const parsed = exampleReplyEntrySchema.safeParse(entries[0]);
  return parsed.success ? parsed.data : null;
};

// Read before the strict schema, so a refusal survives a malformed sibling that would otherwise
// fail the whole answer and have it asked again.
export const normalizeExampleReply = (raw: unknown, requestedIds: string[]): unknown => {
  const loose = looseReplySchema.safeParse(raw);
  if (!loose.success) return raw;
  const byId = new Map(requestedIds.map((id): [string, unknown[]] => [id, []]));
  loose.data.examples.forEach((entry) => byId.get(idOf(entry) ?? "")?.push(entry));
  const examples = [...byId].flatMap(([id, entries]) => {
    const settled = settledEntry(id, entries);
    return settled === null ? [] : [settled];
  });
  return { examples };
};

export const exampleGenerationSchema = (requestedIds: string[]) =>
  z.preprocess((raw) => normalizeExampleReply(raw, requestedIds), exampleReplySchema);
