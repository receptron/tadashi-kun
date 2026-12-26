import { z } from "zod";
import { vocabularyDigest } from "./exampleCache.js";
import {
  permissionSchema,
  predicateSchema,
  type Formalization,
  type Literal,
  type Permission,
  type Predicate,
} from "./schema.js";

export const savedPermissionsSchema = z
  .object({
    version: z.literal(1),
    sourceDigest: z
      .string()
      .describe("許可を読み取ったときの条文の指紋。答えのファイルの sourceDigest と違えば使わない"),
    vocabularyDigest: z
      .string()
      .describe("許可を読み取ったときの対象と述語の一覧の指紋。一覧が変わったら使わない"),
    predicates: z
      .array(predicateSchema)
      .describe("許可にだけ出てくる述語。ふだんの式（Lean・例の確かめ）には入れない"),
    permissions: z.array(permissionSchema).describe("読み取った許可。空なら許可は無かった"),
  })
  .describe("--permissions で読み取った許可（「してもよい」「しなくてもよい」）。警告にだけ使う");

export type SavedPermissions = z.infer<typeof savedPermissionsSchema>;

export type PermissionsFound =
  | { kind: "absent" }
  | { kind: "stale" }
  | { kind: "invalid"; problems: string[] }
  | { kind: "usable"; predicates: Predicate[]; permissions: Permission[] };

const duplicates = (ids: string[]): string[] => [
  ...new Set(ids.filter((id, index) => ids.indexOf(id) !== index)),
];

const literalsOf = (permission: Permission): Literal[] => [...permission.when, permission.permits];

const unknownPredicates = (permissions: Permission[], known: Set<string>): string[] => [
  ...new Set(
    permissions
      .flatMap(literalsOf)
      .flatMap((literal) => (known.has(literal.predicate) ? [] : [literal.predicate])),
  ),
];

const contradictoryConditions = (permissions: Permission[]): string[] =>
  permissions
    .filter((permission) =>
      permission.when.some((literal) =>
        permission.when.some(
          (other) => other.predicate === literal.predicate && other.negated !== literal.negated,
        ),
      ),
    )
    .map((permission) => permission.id);

// Problems in the saved permissions themselves; the ordinary formalization is checked elsewhere
// and is never failed by these.
export const permissionProblems = (
  formalization: Formalization,
  saved: SavedPermissions,
): string[] => {
  const ordinary = formalization.predicates.map((predicate) => predicate.id);
  const own = saved.predicates.map((predicate) => predicate.id);
  const known = new Set([...ordinary, ...own]);
  return [
    ...own
      .filter((id) => ordinary.includes(id))
      .map((id) => `述語 ${id} は、ふだんの式にもあります`),
    ...duplicates(own).map((id) => `述語 ${id} が二つあります`),
    ...duplicates(saved.permissions.map((permission) => permission.id)).map(
      (id) => `許可 ${id} が二つあります`,
    ),
    ...unknownPredicates(saved.permissions, known).map((id) => `述語 ${id} がどこにもありません`),
    ...contradictoryConditions(saved.permissions).map(
      (id) => `許可 ${id} の条件が食い違っています`,
    ),
  ];
};

// Saved permissions are used only with the formulas and text they were read against; anything
// else is reported as stale rather than carried over, so a stale permission can never be used.
export const savedPermissions = (
  saved: SavedPermissions | undefined,
  formalization: Formalization,
  stateDigest: string | undefined,
): PermissionsFound => {
  if (saved === undefined) return { kind: "absent" };
  const fresh =
    saved.sourceDigest === stateDigest &&
    saved.vocabularyDigest === vocabularyDigest(formalization);
  if (!fresh) return { kind: "stale" };
  const problems = permissionProblems(formalization, saved);
  if (problems.length > 0) return { kind: "invalid", problems };
  return {
    kind: "usable",
    predicates: [...formalization.predicates, ...saved.predicates],
    permissions: saved.permissions,
  };
};
