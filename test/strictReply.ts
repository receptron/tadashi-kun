import { zodTextFormat } from "openai/helpers/zod";
import type { z } from "zod";

// What a real backend does first: a shape OpenAI cannot take as strict output fails every call.
export const strictReply = <Schema extends z.ZodType>(
  schema: Schema,
  value: unknown,
): z.infer<Schema> => {
  zodTextFormat(schema, "answer");
  return schema.parse(value);
};
