import { z } from "zod";
import {
  permissionSchema,
  predicateSchema,
  type Formalization,
  type Literal,
  type Permission,
  type Predicate,
} from "./schema.js";
import { shortDigest } from "./sourceChange.js";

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
      .describe("許可にだけ出てくる述語。ふだんの式（Lean・例の確かめ）には入れない"),
    permissions: z.array(permissionSchema).describe("読み取った許可。空なら許可は無かった"),
  })
  .describe("読み取った許可（「してもよい」「しなくてもよい」）。警告にだけ使う");

export type SavedPermissions = z.infer<typeof savedPermissionsSchema>;

// Everything a permission is read from: the text, what the author answered (an answer can make a
// permission an exception) and the formulas it has to fit.
export type PermissionBasis = {
  sourceDigest: string | undefined;
  answers: readonly { questionId: string; question: string; answer: string }[];
  formalization: Formalization;
};

export const permissionBasisDigest = (basis: PermissionBasis): string =>
  `${BASIS_PREFIX}${shortDigest(
    JSON.stringify([
      basis.sourceDigest ?? null,
      basis.answers.map((answer) => [answer.questionId, answer.question, answer.answer]),
      basis.formalization,
    ]),
  )}`;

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

// The search tells properties apart by name, so a permission-only predicate saying the same as
// another under a second name would hide every clash on it.
const sameLabels = (ordinary: Predicate[], own: Predicate[]): string[] =>
  own.flatMap((predicate, index) =>
    [...ordinary, ...own.slice(0, index)]
      .filter((other) => other.id !== predicate.id && other.label.trim() === predicate.label.trim())
      .map((other) => `述語 ${predicate.id} は、述語 ${other.id} と同じ説明です`),
  );

// Problems in the saved permissions themselves; they never fail the ordinary formalization.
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
    ...sameLabels(formalization.predicates, saved.predicates),
    ...duplicates(saved.permissions.map((permission) => permission.id)).map(
      (id) => `許可 ${id} が二つあります`,
    ),
    ...unknownPredicates(saved.permissions, known).map((id) => `述語 ${id} がどこにもありません`),
    ...contradictoryConditions(saved.permissions).map(
      (id) => `許可 ${id} の条件が食い違っています`,
    ),
  ];
};

export const UNREADABLE_PERMISSIONS = "保存した許可の形が読めません";

// Saved permissions are used only with exactly what they were read from, so nothing has to clear
// them when the text, the answers or the formulas change. They are parsed here rather than with
// the answer file, so a broken one never stops an ordinary run.
export const savedPermissions = (saved: unknown, basis: PermissionBasis): PermissionsFound => {
  if (saved === undefined) return { kind: "absent" };
  const parsed = savedPermissionsSchema.safeParse(saved);
  if (!parsed.success) return { kind: "invalid", problems: [UNREADABLE_PERMISSIONS] };
  if (parsed.data.basisDigest !== permissionBasisDigest(basis)) return { kind: "stale" };
  const problems = permissionProblems(basis.formalization, parsed.data);
  if (problems.length > 0) return { kind: "invalid", problems };
  return {
    kind: "usable",
    predicates: [...basis.formalization.predicates, ...parsed.data.predicates],
    permissions: parsed.data.permissions,
  };
};
