import { z } from "zod";
import { gatedAnswer } from "./answerText.js";
import { COMPARISON_OPERATORS, isComparableValue } from "./quantityIntervals.js";

const IDENTIFIER_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/;

export const identifierSchema = z
  .string()
  .regex(IDENTIFIER_PATTERN, "英字で始まる英数字と _ だけの名前にしてください");

export const literalSchema = z.object({
  predicate: identifierSchema.describe("predicates[].id のどれか"),
  negated: z.boolean().describe("true なら「〜でない」"),
});

// The shape a reply may take: language models are asked for this, and permissions keep to it.
export const plainPredicateSchema = z.object({
  id: identifierSchema.describe("Lean の識別子として使う英語の名前（例: DayTrip）"),
  label: z.string().min(1).describe("対象一つについての日本語の性質（例: 日帰りである）"),
});

export const quantitySchema = z.object({
  id: identifierSchema.describe("Lean の識別子として使う英語の名前（例: Fare）"),
  label: z.string().min(1).describe("量の日本語の名前（例: 交通費）"),
  unit: z.string().describe("単位（例: 円・日・回）。説明に出すだけ"),
});

export const comparisonSchema = z.object({
  quantity: identifierSchema.describe("quantities[].id のどれか"),
  operator: z.enum(COMPARISON_OPERATORS),
  value: z
    .number()
    .int()
    .refine(isComparableValue, "比べる値は、正確に扱える範囲の整数にしてください"),
});

export const predicateSchema = plainPredicateSchema.extend({
  comparison: comparisonSchema
    .optional()
    .describe("あれば、この性質は量と整数の比較（例: 交通費が 30000 を超える）"),
});

export const conclusionSchema = z.object({
  kind: z.enum(["all", "any"]).describe("all: 全部満たす / any: 一つ以上満たす"),
  literals: z.array(literalSchema),
});

export const ruleSchema = z.object({
  id: identifierSchema.describe("rule1, rule3a など"),
  article: z.string().describe("もとの条文の番号（例: 第3条）"),
  source: z.string().describe("もとの条文の文章"),
  when: z.array(literalSchema).describe("全部満たすときにこの条文が効く条件。空なら常に効く"),
  then: conclusionSchema,
});

// A permission says what may be done, never what must: it has no conclusion, so it cannot be
// mistaken for a rule.
export const permissionSchema = z.object({
  id: identifierSchema.describe("permission1 など"),
  article: z.string().describe("もとの条文の番号（例: 第3条）"),
  source: z.string().describe("もとの条文の文章"),
  when: z.array(literalSchema).describe("全部満たすときにこの許可が効く条件。空なら常に効く"),
  permits: literalSchema.describe("してもよい行い。「しなくてもよい」なら negated: true"),
});

// A permission the reading found but could not write with the properties it had.
export const unrepresentedSchema = z.object({
  article: z.string().describe("もとの条文の番号（例: 第3条）"),
  source: z.string().describe("もとの条文の文章"),
  reason: z.string().describe("式に表せなかった理由"),
});

export const assumptionSchema = z.object({
  id: identifierSchema,
  description: z.string().describe("前提の日本語（例: 日帰りの出張が少なくとも一件ある）"),
  literals: z.array(literalSchema).describe("その対象が満たす性質。空なら「対象が一つはある」"),
});

const formalizationFields = {
  entity: z.string().min(1).describe("条文が語っている対象（例: 出張）"),
  rules: z.array(ruleSchema),
  assumptions: z.array(assumptionSchema),
  limitations: z
    .array(z.string())
    .describe(
      "論理式に表せなかったこと（量どうしの比較や合計、日付の計算、時間の前後、対象どうしの関係など）。なければ空",
    ),
};

// Every object in a reply refuses keys it does not know (a comparison written beside a rule's
// condition, say) rather than dropping them; each generated request form already closes its objects.
export const replyObject = <Shape extends z.ZodRawShape>(shape: Shape) => z.strictObject(shape);

const describedAs = <Schema extends z.ZodType>(schema: Schema, description?: string): Schema =>
  description === undefined ? schema : schema.describe(description);

const replyLiteralSchema = replyObject(literalSchema.shape);

const replyLiterals = (field: z.ZodArray<typeof literalSchema>) =>
  describedAs(z.array(replyLiteralSchema), field.description);

// The value is checked after the reply arrives, so one out of range is sent back to be fixed
// rather than failing the whole reply.
const replyComparisonSchema = replyObject({
  quantity: comparisonSchema.shape.quantity,
  operator: comparisonSchema.shape.operator,
  value: z.number().int(),
});

export const replyPlainPredicateSchema = replyObject(plainPredicateSchema.shape);

const replyPredicateSchema = replyObject({
  ...plainPredicateSchema.shape,
  comparison: replyComparisonSchema
    .nullable()
    .describe(
      "この性質が一つの量と整数の比較（例: 交通費が 30000 を超える）なら書く。そうでなければ null",
    ),
});

const replyConclusionSchema = replyObject({
  ...conclusionSchema.shape,
  literals: replyLiterals(conclusionSchema.shape.literals),
});

const replyRuleSchema = replyObject({
  ...ruleSchema.shape,
  when: replyLiterals(ruleSchema.shape.when),
  then: describedAs(replyConclusionSchema, ruleSchema.shape.then.description),
});

const replyAssumptionSchema = replyObject({
  ...assumptionSchema.shape,
  literals: replyLiterals(assumptionSchema.shape.literals),
});

export const replyUnrepresentedSchema = replyObject(unrepresentedSchema.shape);

export const replyPermissionSchema = replyObject({
  ...permissionSchema.shape,
  when: replyLiterals(permissionSchema.shape.when),
  permits: describedAs(replyLiteralSchema, permissionSchema.shape.permits.description),
});

// What a language model is asked to return: every field required, as strict structured output
// needs, so no quantity is an empty list and no comparison is null.
export const formalizationReplySchema = gatedAnswer(
  replyObject({
    entity: formalizationFields.entity,
    quantities: z
      .array(replyObject(quantitySchema.shape))
      .describe("比較に使う量。比較がなければ空"),
    predicates: z.array(replyPredicateSchema),
    rules: z.array(replyRuleSchema),
    assumptions: z.array(replyAssumptionSchema),
    limitations: formalizationFields.limitations,
  }),
);

// What is saved; a formalization with no quantities has neither field, as before they existed.
export const formalizationSchema = z.object({
  entity: formalizationFields.entity,
  predicates: z.array(predicateSchema),
  quantities: z.array(quantitySchema).optional(),
  rules: formalizationFields.rules,
  assumptions: formalizationFields.assumptions,
  limitations: formalizationFields.limitations,
});

export type Literal = z.infer<typeof literalSchema>;
export type Predicate = z.infer<typeof predicateSchema>;
export type Quantity = z.infer<typeof quantitySchema>;
export type Comparison = z.infer<typeof comparisonSchema>;
export type Conclusion = z.infer<typeof conclusionSchema>;
export type Rule = z.infer<typeof ruleSchema>;
export type Assumption = z.infer<typeof assumptionSchema>;
export type Permission = z.infer<typeof permissionSchema>;
export type Unrepresented = z.infer<typeof unrepresentedSchema>;
export type Formalization = z.infer<typeof formalizationSchema>;
export type FormalizationReply = z.infer<typeof formalizationReplySchema>;
