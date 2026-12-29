import { z } from "zod";
import {
  permissionSchema,
  predicateSchema,
  quantitySchema,
  unrepresentedSchema,
  type Formalization,
  type Literal,
  type Permission,
  type Predicate,
  type Quantity,
  type Unrepresented,
} from "./schema.js";
import {
  declaredComparisonProblems,
  permissionVocabulary,
  withDeclaredQuantities,
} from "./permissionVocabulary.js";
import { comparisonsOf, quantitiesOf } from "./quantities.js";
import { roleProblemsOf, sentDescriptionCollisions } from "./sentDescriptions.js";
import { shortDigest } from "./sourceChange.js";
import type { Answer } from "./state.js";
import { findDuplicates, sameDescriptions } from "./validate.js";

const BASIS_PREFIX = "permissions-basis-v1:";

export const savedPermissionsSchema = z
  .object({
    version: z.literal(1),
    basisDigest: z
      .string()
      .describe(
        "許可を読み取ったときの、条文の指紋・質問への答え・論理式をまとめた指紋。一つでも変わったら使わない",
      ),
    predicates: z
      .array(predicateSchema)
      .describe(
        "許可にだけ出てくる述語。量と整数の比較でもよい。ふだんの式（Lean・例の確かめ）には入れない",
      ),
    quantities: z
      .array(quantitySchema)
      .optional()
      .describe("許可の比較にだけ出てくる量。式の量にあるものは書かない。無ければ書かない"),
    permissions: z
      .array(permissionSchema)
      .describe(
        "読み取った許可のうち、式に表せた許可。これと unrepresented の両方が空なら、許可は無かった",
      ),
    unrepresented: z
      .array(unrepresentedSchema)
      .optional()
      .describe("条文にあったが式に表せなかった許可。ぶつかりは調べていない。無ければ書かない"),
  })
  .describe("読み取った許可（「してもよい」「しなくてもよい」）。警告にだけ使う");

export type SavedPermissions = z.infer<typeof savedPermissionsSchema>;

// Everything a permission is read from, whole: the text, what the author answered and where (an
// answer can make a permission an exception) and the formulas it has to fit.
export type PermissionBasis = {
  sourceDigest: string;
  answers: readonly Answer[];
  formalization: Formalization;
};

export const permissionBasisDigest = (basis: PermissionBasis): string =>
  `${BASIS_PREFIX}${shortDigest(
    JSON.stringify([basis.sourceDigest, basis.answers, basis.formalization]),
  )}`;

// What the answer file holds now; a save made before texts were fingerprinted has no digest.
export type CurrentWork = Omit<PermissionBasis, "sourceDigest"> & {
  sourceDigest: string | undefined;
};

export type PermissionsFound =
  | { kind: "absent" }
  | { kind: "stale" }
  | { kind: "invalid"; problems: string[] }
  | {
      kind: "usable";
      predicates: Predicate[];
      quantities: Quantity[];
      permissions: Permission[];
      unrepresented: Unrepresented[];
    };

const literalsOf = (permission: Permission): Literal[] => [...permission.when, permission.permits];

const unknownPredicates = (permissions: Permission[], known: Set<string>): string[] => [
  ...new Set(
    permissions
      .flatMap(literalsOf)
      .flatMap((literal) => (known.has(literal.predicate) ? [] : [literal.predicate])),
  ),
];

const conditionKey = (predicate: string, negated: boolean): string =>
  JSON.stringify([predicate, negated]);

const contradictoryConditions = (permissions: Permission[]): string[] =>
  permissions
    .filter((permission) => {
      const keys = new Set(
        permission.when.map((literal) => conditionKey(literal.predicate, literal.negated)),
      );
      return permission.when.some((literal) =>
        keys.has(conditionKey(literal.predicate, !literal.negated)),
      );
    })
    .map((permission) => permission.id);

// A comparison states a quantity, not something one does, so it is never what a permission allows.
const comparedActs = (formalization: Formalization, permissions: Permission[]): string[] => {
  const compared = new Set(comparisonsOf(formalization).map((comparison) => comparison.predicate));
  return permissions
    .filter((permission) => compared.has(permission.permits.predicate))
    .map((permission) => permission.id);
};

type PermissionWords = Pick<SavedPermissions, "predicates" | "permissions" | "quantities">;

// Two names with one description are checked over both vocabularies together, because the search
// tells properties apart by name and an alias would hide every clash on it.
const vocabularyProblems = (formalization: Formalization, words: PermissionWords): string[] => {
  const ordinary = new Set(formalization.predicates.map((predicate) => predicate.id));
  const declared = words.predicates;
  const own = declared.map((predicate) => predicate.id);
  return [
    ...own.filter((id) => ordinary.has(id)).map((id) => `述語 ${id} は、ふだんの式にもあります`),
    ...findDuplicates(own).map((id) => `述語 ${id} が二つあります`),
    ...sameDescriptions(permissionVocabulary(formalization, words)),
    ...sentDescriptionCollisions(withDeclaredQuantities(formalization, words.quantities), declared),
    ...declaredComparisonProblems(formalization, words),
  ];
};

const listProblems = (formalization: Formalization, words: PermissionWords): string[] => {
  const known = new Set(
    [...formalization.predicates, ...words.predicates].map((predicate) => predicate.id),
  );
  return [
    ...findDuplicates(words.permissions.map((permission) => permission.id)).map(
      (id) => `許可 ${id} が二つあります`,
    ),
    ...unknownPredicates(words.permissions, known).map((id) => `述語 ${id} がどこにもありません`),
    ...contradictoryConditions(words.permissions).map(
      (id) => `許可 ${id} の条件が食い違っています`,
    ),
    ...comparedActs(permissionVocabulary(formalization, words), words.permissions).map(
      (id) => `許可 ${id} の行いが量の比較になっています。してよい行いは比較にできません`,
    ),
  ];
};

// What makes a reading unusable as a whole: its words are ambiguous or its list is malformed.
// A permission that only breaks a by-role rule is not among these; it can be set aside alone.
export const wholeReadingProblems = (
  formalization: Formalization,
  words: PermissionWords,
): string[] => [...vocabularyProblems(formalization, words), ...listProblems(formalization, words)];

// Problems in the saved permissions themselves; they never fail the ordinary formalization.
export const permissionProblems = (
  formalization: Formalization,
  saved: PermissionWords,
): string[] => [
  ...vocabularyProblems(formalization, saved),
  ...roleProblemsOf(
    withDeclaredQuantities(formalization, saved.quantities),
    saved.predicates,
    saved.permissions,
    formalization,
  ),
  ...listProblems(formalization, saved),
];

// Far deeper than any saved permissions can be; a deeper value is replaced before it is kept,
// because the answer file is written whole and an absurdly deep value would make that fail.
const MAX_SAVED_DEPTH = 32;

const deeperThan = (value: unknown, limit: number): boolean => {
  if (typeof value !== "object" || value === null) return false;
  if (limit === 0) return true;
  const children: unknown[] = Array.isArray(value) ? value : Object.values(value);
  return children.some((child) => deeperThan(child, limit - 1));
};

export const keptPermissions = (raw: unknown): unknown =>
  deeperThan(raw, MAX_SAVED_DEPTH) ? null : raw;

export const UNREADABLE_PERMISSIONS = "保存した許可の形が読めません";

// Saved permissions are used only with exactly what they were read from, so nothing has to clear
// them when the text, the answers or the formulas change; without a text to compare, never. They
// are parsed here rather than with the answer file, so a broken one never stops an ordinary run.
export const savedPermissions = (saved: unknown, basis: CurrentWork): PermissionsFound => {
  if (saved === undefined) return { kind: "absent" };
  const parsed = savedPermissionsSchema.safeParse(saved);
  if (!parsed.success) return { kind: "invalid", problems: [UNREADABLE_PERMISSIONS] };
  const { sourceDigest } = basis;
  if (sourceDigest === undefined) return { kind: "stale" };
  if (parsed.data.basisDigest !== permissionBasisDigest({ ...basis, sourceDigest }))
    return { kind: "stale" };
  const problems = permissionProblems(basis.formalization, parsed.data);
  if (problems.length > 0) return { kind: "invalid", problems };
  return {
    kind: "usable",
    predicates: [...basis.formalization.predicates, ...parsed.data.predicates],
    quantities: quantitiesOf(permissionVocabulary(basis.formalization, parsed.data)),
    permissions: parsed.data.permissions,
    unrepresented: parsed.data.unrepresented ?? [],
  };
};
