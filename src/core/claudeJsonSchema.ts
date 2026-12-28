import { z } from "zod";

// Claude Code reads a declared "$schema" as a meta-schema to load and refuses the draft zod
// declares, so the argument leaves out that one root key; the shape itself is unchanged.
export const claudeJsonSchema = (schema: z.ZodType): Record<string, unknown> => {
  const { $schema: __declared, ...shape } = z.toJSONSchema(schema);
  return shape;
};
