import { z } from "zod";

const IDENTIFIER_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/;

export const identifierSchema = z
  .string()
  .regex(IDENTIFIER_PATTERN, "英字で始まる英数字と _ だけの名前にしてください");

export const literalSchema = z.object({
  predicate: identifierSchema.describe("predicates[].id のどれか"),
  negated: z.boolean().describe("true なら「〜でない」"),
});

export const predicateSchema = z.object({
  id: identifierSchema.describe("Lean の識別子として使う英語の名前（例: DayTrip）"),
  label: z.string().min(1).describe("対象一つについての日本語の性質（例: 日帰りである）"),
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

export const assumptionSchema = z.object({
  id: identifierSchema,
  description: z.string().describe("前提の日本語（例: 日帰りの出張が少なくとも一件ある）"),
  literals: z.array(literalSchema).describe("その対象が満たす性質。空なら「対象が一つはある」"),
});

export const formalizationSchema = z.object({
  entity: z.string().min(1).describe("条文が語っている対象（例: 出張）"),
  predicates: z.array(predicateSchema),
  rules: z.array(ruleSchema),
  assumptions: z.array(assumptionSchema),
  limitations: z
    .array(z.string())
    .describe("論理式に表せなかったこと（数の比較、時間の前後、対象どうしの関係など）。なければ空"),
});

export type Literal = z.infer<typeof literalSchema>;
export type Predicate = z.infer<typeof predicateSchema>;
export type Conclusion = z.infer<typeof conclusionSchema>;
export type Rule = z.infer<typeof ruleSchema>;
export type Assumption = z.infer<typeof assumptionSchema>;
export type Permission = z.infer<typeof permissionSchema>;
export type Formalization = z.infer<typeof formalizationSchema>;
