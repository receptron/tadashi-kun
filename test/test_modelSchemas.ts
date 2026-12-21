import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { zodTextFormat } from "openai/helpers/zod";
import type { z } from "zod";
import { rewriteSchema } from "../src/core/rewrite.js";
import { formalizationSchema } from "../src/core/schema.js";
import { questionListSchema } from "../src/core/state.js";

const SCHEMAS: [string, z.ZodType][] = [
  ["questionListSchema", questionListSchema],
  ["formalizationSchema", formalizationSchema],
  ["rewriteSchema", rewriteSchema],
];

// OpenAI's strict form refuses optional fields, so a schema it cannot take fails every call.
describe("the answer shapes asked of a model", () => {
  SCHEMAS.forEach(([name, schema]) => {
    it(`${name} has a strict OpenAI form`, () => {
      const format = zodTextFormat(schema, "answer");
      assert.equal(format.strict, true);
      assert.equal(format.schema.type, "object");
      assert.equal(format.schema.additionalProperties, false);
    });
  });
});
