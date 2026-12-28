import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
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
  predicates: [{ id: "Small", label: "交通費が少ない", comparison: null, ...small }],
  quantities: [],
  permissions: [
    {
      id: "permission1",
      article: "第3条",
      source: "交通費が少ない出張は、申請しなくてよい。",
      when: [],
      permits: { predicate: "Small", negated: false },
    },
  ],
  unrepresented: [],
});

const wireForms = (schema: z.ZodType): string =>
  JSON.stringify([
    zodTextFormat(schema, "answer").schema,
    betaZodOutputFormat(schema).schema,
    z.toJSONSchema(schema),
  ]);

describe("a permission reply's own predicates", () => {
  it("are read with a comparison of one quantity, kept as written", () => {
    const comparison = { quantity: "Fare", operator: "<", value: 10 };
    const read = parseClaudeOutput(
      permissionReplySchema,
      textEnvelope(permissionReply({ comparison })),
    );
    assert.ok(read.ok, JSON.stringify(read));
    assert.deepEqual(read.value.predicates[0], {
      id: "Small",
      label: "交通費が少ない",
      comparison: { quantity: "Fare", operator: "<", value: 10 },
    });
  });

  it("are read with a null comparison, and refused without the field", () => {
    const read = parseClaudeOutput(permissionReplySchema, textEnvelope(permissionReply({})));
    assert.equal(read.ok, true);
    const without = {
      ...permissionReply({}),
      predicates: [{ id: "Small", label: "交通費が少ない" }],
    };
    assert.equal(parseClaudeOutput(permissionReplySchema, textEnvelope(without)).ok, false);
  });

  it("are refused with a comparison that is not of one quantity and an integer", () => {
    [
      { quantity: "Fare", operator: "<", value: 1.5 },
      { quantity: "Fare", operator: "≤", value: 1 },
      { quantity: "Fare", operator: "<", value: 1, unit: "円" },
    ].forEach((comparison) => {
      const read = parseClaudeOutput(
        permissionReplySchema,
        textEnvelope(permissionReply({ comparison })),
      );
      assert.equal(read.ok, false, JSON.stringify(comparison));
    });
  });

  it("are refused when they carry any other extra key, such as a description", () => {
    const read = parseClaudeOutput(
      permissionReplySchema,
      textEnvelope(permissionReply({ description: "少額の出張" })),
    );
    assert.equal(read.ok, false);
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
  quantities: [],
  permissions: [
    {
      id: "permission1",
      article: "第3条",
      source: "Pの出張は、Qしてよい。",
      when: [lit("P")],
      permits: lit("Q"),
    },
  ],
  unrepresented: [],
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

const LEAF_KINDS = [z.ZodString, z.ZodNumber, z.ZodBoolean, z.ZodEnum];

// Every object a reply may contain, however reached; an unknown kind of schema counts as loose, so a
// container added later is checked rather than skipped.
const looseObjects = (schema: z.core.$ZodType, at: string): string[] => {
  if (schema instanceof z.ZodObject) {
    const own = schema.def.catchall instanceof z.ZodNever ? [] : [at];
    const fields = Object.entries<unknown>(schema.shape).flatMap(([key, field]) =>
      field instanceof z.core.$ZodType
        ? looseObjects(field, `${at}.${key}`)
        : [`${at}.${key} (not a schema)`],
    );
    return [...own, ...fields];
  }
  if (schema instanceof z.ZodArray) return looseObjects(schema.element, `${at}[]`);
  if (schema instanceof z.ZodNullable || schema instanceof z.ZodOptional)
    return looseObjects(schema.unwrap(), at);
  if (schema instanceof z.ZodUnion)
    return schema.options.flatMap((option, index) => looseObjects(option, `${at}|${index}`));
  return LEAF_KINDS.some((kind) => schema instanceof kind) ? [] : [`${at} (unknown kind)`];
};

describe("every object in a reply", () => {
  it("refuses keys it does not know, in the formula reply", () => {
    assert.deepEqual(looseObjects(formalizationReplySchema, "formula"), []);
  });

  it("refuses keys it does not know, in the permission reply", () => {
    assert.deepEqual(looseObjects(permissionReplySchema, "permission"), []);
  });

  it("is found by the walk when it is loose", () => {
    const loose = z.object({ items: z.array(z.strictObject({ inner: z.object({}).nullable() })) });
    assert.deepEqual(looseObjects(loose, "x"), ["x", "x.items[].inner"]);
  });
});

const GUARD = '"comparison":{"quantity":"Fare","operator":">","value":30000}';

const rawFormula = (beside: string): string =>
  `{"entity":"出張","quantities":[{"id":"Fare","label":"交通費","unit":"円"}],"predicates":[{"id":"Apply","label":"申請する","comparison":null}],"rules":[{"id":"rule1","article":"第1条","source":"申請する。","when":[]${beside},"then":{"kind":"all","literals":[{"predicate":"Apply","negated":false}]}}],"assumptions":[],"limitations":[]}`;

const rawPermissions = (beside: string): string =>
  `{"predicates":[],"quantities":[],"permissions":[{"id":"permission1","article":"第3条","source":"申請しなくてよい。","when":[]${beside},"permits":{"predicate":"Apply","negated":true}}],"unrepresented":[]}`;

const resultEnvelope = (raw: string): string => `{"result":${JSON.stringify(raw)}}`;

describe("a comparison written beside a condition in a raw reply", () => {
  it("is refused beside a rule's condition", () => {
    assert.ok(parseClaudeOutput(formalizationReplySchema, resultEnvelope(rawFormula(""))).ok);
    const read = parseClaudeOutput(
      formalizationReplySchema,
      resultEnvelope(rawFormula(`,${GUARD}`)),
    );
    assert.equal(read.ok, false);
  });

  it("is refused beside a permission's condition", () => {
    assert.ok(parseClaudeOutput(permissionReplySchema, resultEnvelope(rawPermissions(""))).ok);
    const read = parseClaudeOutput(
      permissionReplySchema,
      resultEnvelope(rawPermissions(`,${GUARD}`)),
    );
    assert.equal(read.ok, false);
  });
});

// Recorded from the request forms as sent; a change to what is asked has to update these on purpose.
const FORMULA_WIRE_SHA256 = "6ce4733957cf4370cfc75763b5ec813c7a22a778b3b3c98f2276a38be00d0f98";
const PERMISSION_WIRE_SHA256 = "68049a4c858519da256f61e5aa83fc7c5ebf264f1e903cb69ee8bfc9e5b6cc96";

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

describe("the reply schemas as sent", () => {
  it("keep the formula request forms byte for byte", () => {
    assert.equal(sha256(wireForms(formalizationReplySchema)), FORMULA_WIRE_SHA256);
  });

  it("keep the permission request forms byte for byte", () => {
    assert.equal(sha256(wireForms(permissionReplySchema)), PERMISSION_WIRE_SHA256);
  });
});

type Path = (string | number)[];

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const objectPaths = (value: unknown, at: Path = []): Path[] => {
  if (Array.isArray(value))
    return value.flatMap((item, index) => objectPaths(item, [...at, index]));
  if (!isPlainObject(value)) return [];
  return [at, ...Object.entries(value).flatMap(([key, field]) => objectPaths(field, [...at, key]))];
};

const withExtraAt = (value: unknown, path: Path): unknown => {
  if (path.length === 0) return isPlainObject(value) ? { ...value, extra: 1 } : value;
  const [head, ...rest] = path;
  if (Array.isArray(value))
    return value.map((item: unknown, index) => (index === head ? withExtraAt(item, rest) : item));
  return isPlainObject(value) && typeof head === "string"
    ? { ...value, [head]: withExtraAt(value[head], rest) }
    : value;
};

const FULL_FORMULA = replyOf(
  comparedFormalization(
    ["Apply", "Day"],
    [compared("Over", ">", 30000)],
    [rule("rule1", [lit("Over"), lit("Day", true)], "any", [lit("Apply")])],
    [[lit("Over")]],
  ),
);

const FULL_PERMISSIONS = {
  predicates: [
    {
      id: "Small",
      label: "少額である",
      comparison: { quantity: "Fare", operator: "<=", value: 3 },
    },
  ],
  quantities: [{ id: "Fare", label: "交通費", unit: "円" }],
  permissions: [{ ...PLAIN_PERMISSIONS.permissions[0], when: [lit("Small")] }],
  unrepresented: [
    { article: "第4条", source: "3万円以下なら申請してよい。", reason: "比較がない" },
  ],
};

describe("an unknown key on any object of a raw reply", () => {
  (
    [
      ["formula", formalizationReplySchema, FULL_FORMULA],
      ["permission", permissionReplySchema, FULL_PERMISSIONS],
    ] as const
  ).forEach(([name, schema, reply]) => {
    it(`is refused wherever it is put in a ${name} reply`, () => {
      assert.ok(parseClaudeOutput(schema, textEnvelope(reply)).ok);
      const accepted = objectPaths(reply).filter(
        (path) => parseClaudeOutput(schema, textEnvelope(withExtraAt(reply, path))).ok,
      );
      assert.deepEqual(accepted, []);
    });
  });
});
