import { zodTextFormat } from "openai/helpers/zod";
import type { z } from "zod";
import {
  formalizationReplySchema,
  formalizationSchema,
  type Formalization,
  type FormalizationReply,
} from "../src/core/schema.js";

// The reply shape a saved formalization was made from: every field present, none left out.
export const replyOf = (formalization: Formalization): FormalizationReply => ({
  entity: formalization.entity,
  quantities: formalization.quantities ?? [],
  predicates: formalization.predicates.map(({ id, label, comparison }) => ({
    id,
    label,
    comparison: comparison ?? null,
  })),
  rules: formalization.rules,
  assumptions: formalization.assumptions,
  limitations: formalization.limitations,
});

// Fakes are written in the saved shape; a value that is not one is passed on to fail as it would.
export const asReply = (value: unknown): unknown => {
  const saved = formalizationSchema.safeParse(value);
  return saved.success ? replyOf(saved.data) : value;
};

// What a real backend does first: a shape OpenAI cannot take as strict output fails every call.
export const strictReply = <Schema extends z.ZodType>(
  schema: Schema,
  value: unknown,
): z.infer<Schema> => {
  zodTextFormat(schema, "answer");
  return schema.parse(Object.is(schema, formalizationReplySchema) ? asReply(value) : value);
};
