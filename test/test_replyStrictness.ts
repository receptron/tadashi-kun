import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { describe, it } from "node:test";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { zodTextFormat } from "openai/helpers/zod";
import { z } from "zod";
import { parseClaudeOutput, parseClaudeStructuredOutput } from "../src/core/claudeOutput.js";
import { permissionReplySchema, type PermissionReply } from "../src/core/permissionExtraction.js";
import {
  assumptionSchema,
  formalizationReplySchema,
  formalizationSchema,
  permissionSchema,
  plainPredicateSchema,
  ruleSchema,
  type FormalizationReply,
  type Literal,
} from "../src/core/schema.js";
import { claudeReplyLine } from "./cliFakes.js";
import { compared, comparedFormalization } from "./quantityHelpers.js";
import { formalizationOf, lit, rule } from "./helpers.js";
import { replyOf } from "./strictReply.js";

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

  it("are refused when they carry any other extra key, such as a description", () => {
    const read = parseClaudeOutput(
      permissionReplySchema,
      textEnvelope(permissionReply({ description: "少額の出張" })),
    );
    assert.equal(read.ok, false);
  });

  it("are asked for in the same plain form as before", () => {
    assert.equal(wireForms(permissionReplySchema), wireForms(PLAIN_PERMISSION_REPLY));
  });
});

const INLINE = { quantity: "Fare", operator: ">", value: 6 };
const inline = (literal: Literal) => ({ ...literal, comparison: INLINE });
const PLAIN = formalizationOf(
  ["P", "Q"],
  [rule("rule1", [lit("P")], "all", [lit("Q")])],
  [[lit("P")]],
);

type ReplyEdit = (reply: FormalizationReply) => FormalizationReply;

const FORMULA_SITES: [string, ReplyEdit][] = [
  [
    "a rule's condition",
    (reply) => ({
      ...reply,
      rules: reply.rules.map((item) => ({ ...item, when: item.when.map(inline) })),
    }),
  ],
  [
    "a rule's conclusion",
    (reply) => ({
      ...reply,
      rules: reply.rules.map((item) => ({
        ...item,
        then: { ...item.then, literals: item.then.literals.map(inline) },
      })),
    }),
  ],
  [
    "an assumption",
    (reply) => ({
      ...reply,
      assumptions: reply.assumptions.map((item) => ({
        ...item,
        literals: item.literals.map(inline),
      })),
    }),
  ],
];

const PERMISSION_SITES: [string, (reply: PermissionReply) => unknown][] = [
  [
    "a permission's condition",
    (reply) => ({
      ...reply,
      permissions: reply.permissions.map((item) => ({ ...item, when: [inline(lit("P"))] })),
    }),
  ],
  [
    "what a permission permits",
    (reply) => ({
      ...reply,
      permissions: reply.permissions.map((item) => ({ ...item, permits: inline(item.permits) })),
    }),
  ],
];

const PLAIN_PERMISSIONS: PermissionReply = {
  predicates: [],
  permissions: [
    {
      id: "permission1",
      article: "第3条",
      source: "Pの出張は、Qしてよい。",
      when: [lit("P")],
      permits: lit("Q"),
    },
  ],
};

const LOOSE_FORMULA_REPLY = formalizationReplySchema.extend({
  rules: z.array(ruleSchema),
  assumptions: z.array(assumptionSchema),
});

describe("a comparison written inline on a reply's literal", () => {
  FORMULA_SITES.forEach(([site, edit]) => {
    it(`is refused in ${site} of a formula reply`, () => {
      const reply = replyOf(PLAIN);
      assert.ok(parseClaudeOutput(formalizationReplySchema, textEnvelope(reply)).ok);
      const read = parseClaudeOutput(formalizationReplySchema, textEnvelope(edit(reply)));
      assert.equal(read.ok, false);
    });
  });

  PERMISSION_SITES.forEach(([site, edit]) => {
    it(`is refused in ${site}`, () => {
      assert.ok(parseClaudeOutput(permissionReplySchema, textEnvelope(PLAIN_PERMISSIONS)).ok);
      const read = parseClaudeOutput(permissionReplySchema, textEnvelope(edit(PLAIN_PERMISSIONS)));
      assert.equal(read.ok, false);
    });
  });

  it("is asked for in the same form as before", () => {
    assert.equal(wireForms(formalizationReplySchema), wireForms(LOOSE_FORMULA_REPLY));
  });

  it("is still read from a saved file, as before", () => {
    const saved = {
      ...PLAIN,
      rules: PLAIN.rules.map((item) => ({ ...item, when: item.when.map(inline) })),
    };
    assert.ok(formalizationSchema.safeParse(saved).success);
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
