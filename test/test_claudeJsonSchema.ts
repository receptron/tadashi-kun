import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import { claudeJsonSchema } from "../src/core/claudeJsonSchema.js";
import { exampleGenerationSchema } from "../src/core/exampleReply.js";
import { permissionReplySchema } from "../src/core/permissionExtraction.js";
import { readBackReplySchema } from "../src/core/readBackPrompt.js";
import { rewriteSchema } from "../src/core/rewrite.js";
import { formalizationReplySchema } from "../src/core/schema.js";
import { questionListSchema } from "../src/core/state.js";

// Every answer shape the app asks the claude command for.
const SENT: [string, z.ZodType][] = [
  ["formalization", formalizationReplySchema],
  ["permissions", permissionReplySchema],
  ["questions", questionListSchema],
  ["examples", exampleGenerationSchema(["e1", "e2"])],
  ["rewrite", rewriteSchema],
  ["read-back", readBackReplySchema],
];

describe("the --json-schema argument for the claude command", () => {
  SENT.forEach(([name, schema]) => {
    it(`declares no $schema and keeps the rest of the ${name} shape`, () => {
      const argument: unknown = JSON.parse(JSON.stringify(claudeJsonSchema(schema)));
      const { $schema: declared, ...rest } = z.toJSONSchema(schema);
      assert.equal(typeof declared, "string");
      assert.ok(typeof argument === "object" && argument !== null && !("$schema" in argument));
      assert.deepEqual(argument, rest);
    });
  });

  it("keeps a property that happens to be named $schema", () => {
    const named = z.object({ $schema: z.string(), inner: z.object({ $schema: z.number() }) });
    const argument = claudeJsonSchema(named);
    assert.ok(!("$schema" in argument));
    assert.deepEqual(argument.properties, z.toJSONSchema(named).properties);
    assert.match(JSON.stringify(argument.properties), /"\$schema":\{"type":"string"\}/);
  });
});
