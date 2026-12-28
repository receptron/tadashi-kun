import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { zodTextFormat } from "openai/helpers/zod";
import type { z } from "zod";
import { rewriteSchema } from "../src/core/rewrite.js";
import { permissionReplySchema } from "../src/core/permissionExtraction.js";
import { formalizationReplySchema, formalizationSchema } from "../src/core/schema.js";
import { questionListSchema } from "../src/core/state.js";

const SCHEMAS: [string, z.ZodType][] = [
  ["questionListSchema", questionListSchema],
  ["formalizationReplySchema", formalizationReplySchema],
  ["permissionReplySchema", permissionReplySchema],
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

const propertiesOf = (schema: unknown, path: string[]): string[] => {
  const found = path.reduce<unknown>(
    (node, key) =>
      typeof node === "object" && node !== null && key in node
        ? Object.getOwnPropertyDescriptor(node, key)?.value
        : undefined,
    schema,
  );
  return typeof found === "object" && found !== null ? Object.keys(found) : [];
};

// A formula reply always carries quantities and a comparison per predicate, as strict output
// needs; permissions keep plain predicates.
describe("the reply shapes stay apart from the saved shape", () => {
  it("formalizationReplySchema asks for quantities and a comparison on every predicate", () => {
    const { schema } = zodTextFormat(formalizationReplySchema, "answer");
    assert.deepEqual(propertiesOf(schema, ["properties"]).sort(), [
      "assumptions",
      "entity",
      "limitations",
      "predicates",
      "quantities",
      "rules",
    ]);
    assert.deepEqual(propertiesOf(schema, ["properties", "predicates", "items", "properties"]), [
      "id",
      "label",
      "comparison",
    ]);
    assert.deepEqual(propertiesOf(schema, ["properties", "quantities", "items", "properties"]), [
      "id",
      "label",
      "unit",
    ]);
  });

  it("permissionReplySchema declares predicates and quantities as a formalization reply does", () => {
    const { schema } = zodTextFormat(permissionReplySchema, "answer");
    assert.deepEqual(propertiesOf(schema, ["properties", "predicates", "items", "properties"]), [
      "id",
      "label",
      "comparison",
    ]);
    assert.deepEqual(propertiesOf(schema, ["properties", "quantities", "items", "properties"]), [
      "id",
      "label",
      "unit",
    ]);
  });

  it("the saved formalizationSchema has no strict form, which is why replies do not use it", () => {
    assert.throws(() => zodTextFormat(formalizationSchema, "answer"), /optional/);
  });
});
