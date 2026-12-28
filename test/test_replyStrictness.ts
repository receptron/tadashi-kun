import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { describe, it } from "node:test";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { zodTextFormat } from "openai/helpers/zod";
import { z } from "zod";
import { parseClaudeOutput, parseClaudeStructuredOutput } from "../src/core/claudeOutput.js";
import { permissionReplySchema } from "../src/core/permissionExtraction.js";
import {
  formalizationReplySchema,
  permissionSchema,
  plainPredicateSchema,
} from "../src/core/schema.js";
import { claudeReplyLine } from "./cliFakes.js";
import { compared, comparedFormalization } from "./quantityHelpers.js";
import { lit, rule } from "./helpers.js";

const textEnvelope = (reply: unknown): string => JSON.stringify({ result: JSON.stringify(reply) });

const permissionReply = (small: Record<string, unknown>) => ({
  predicates: [{ id: "Small", label: "交通費が少ない", ...small }],
  permissions: [
    {
      id: "permission1",
      article: "第3条",
      source: "交通費が少ない出張は、申請しなくてよい。",
      when: [],
      permits: { predicate: "Small", negated: false },
    },
  ],
});

const PLAIN_PERMISSION_REPLY = z.object({
  predicates: z.array(plainPredicateSchema),
  permissions: z.array(permissionSchema),
});

const wireForms = (schema: z.ZodType): string =>
  JSON.stringify([
    zodTextFormat(schema, "answer").schema,
    betaZodOutputFormat(schema).schema,
    z.toJSONSchema(schema),
  ]);

describe("a permission reply's own predicates", () => {
  it("are refused when they carry a comparison, rather than stripped of it", () => {
    const comparison = { quantity: "Fare", operator: "<", value: 10 };
    const read = parseClaudeOutput(
      permissionReplySchema,
      textEnvelope(permissionReply({ comparison })),
    );
    assert.equal(read.ok, false);
  });

  it("are read when they carry only an id and a label", () => {
    const read = parseClaudeOutput(permissionReplySchema, textEnvelope(permissionReply({})));
    assert.equal(read.ok, true);
  });

  it("are asked for in the same plain form as before", () => {
    assert.equal(wireForms(permissionReplySchema), wireForms(PLAIN_PERMISSION_REPLY));
  });
});

const MIXED = comparedFormalization(
  ["Apply"],
  [compared("Over", ">", 30000)],
  [rule("rule1", [lit("Over")], "all", [lit("Apply")])],
);

const fakeStdout = (args: string[]): string =>
  execFileSync(process.execPath, ["-e", claudeReplyLine(JSON.stringify(MIXED)), "--", ...args], {
    encoding: "utf8",
  });

describe("the fake claude answering a formula with comparisons and plain predicates", () => {
  const expected = {
    quantities: MIXED.quantities,
    predicates: [{ id: "Apply", label: "Apply", comparison: null }, { ...MIXED.predicates[1] }],
  };

  it("answers a valid reply in structured output", () => {
    const read = parseClaudeStructuredOutput(
      formalizationReplySchema,
      fakeStdout(["--json-schema"]),
    );
    assert.ok(read.ok);
    assert.deepEqual(
      { quantities: read.value.quantities, predicates: read.value.predicates },
      expected,
    );
  });

  it("answers a valid reply as text", () => {
    const read = parseClaudeOutput(formalizationReplySchema, fakeStdout([]));
    assert.ok(read.ok);
    assert.deepEqual(
      { quantities: read.value.quantities, predicates: read.value.predicates },
      expected,
    );
  });
});
