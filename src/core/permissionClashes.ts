import {
  numberingOf,
  quietAssumptions,
  sameRules,
  sceneCache,
  searchLiterals,
  together,
  tooLargeCount,
  type Numbering,
  type SceneCache,
} from "./scenes.js";
import type { Assumption, Formalization, Literal, Permission, Rule } from "./schema.js";
import type { Analysis } from "./solve.js";

// A scene costs one search, and one more per rule when it fails; past this, scenes are counted.
export const PERMISSION_SCENE_LIMIT = 400;

export type PermissionClash = { permission: Permission; assumption: Assumption; ruleIds: string[] };
export type PermissionClashes = {
  clashes: PermissionClash[];
  unsearched: number;
  tooLarge: number;
};

type Search = { numbering: Numbering; scenes: SceneCache; clashes: PermissionClash[] };

const sameLiteral = (left: Literal, right: Literal): boolean =>
  left.predicate === right.predicate && left.negated === right.negated;

const opposes = (rule: Rule, permitted: Literal): boolean =>
  rule.then.literals.some(
    (literal) => literal.predicate === permitted.predicate && literal.negated !== permitted.negated,
  );

// Where a rule could deny the act: its condition when it concludes the opposite, or its condition
// without the act itself when the act is part of the condition (「在宅で研修を受けてはならない」).
// The act is always taken out, so a rule like 「T ∧ L → ¬L」 narrows to T and not to T ∧ L.
const denyingCondition = (rule: Rule, permitted: Literal): Literal[] | null => {
  const actInCondition = rule.when.some((literal) => sameLiteral(literal, permitted));
  if (!actInCondition && !opposes(rule, permitted)) return null;
  return rule.when.filter((literal) => !sameLiteral(literal, permitted));
};

// The permission's own scene, and that scene narrowed by each rule that could deny the permitted
// act: a broad permission can meet a narrow prohibition only where the prohibition applies.
const scenesFor = (rules: Rule[], base: Assumption, permission: Permission): Literal[][] => [
  [...base.literals, ...permission.when],
  ...rules.flatMap((rule) => {
    const condition = denyingCondition(rule, permission.permits);
    return condition === null ? [] : [[...base.literals, ...permission.when, ...condition]];
  }),
];

// A clash needs a scene the rules allow, where taking the permitted act is not ruled out by the
// scene itself, but is by the rules.
const examine = (search: Search, base: Assumption, permission: Permission, scene: Literal[]) => {
  const literals = together(search.numbering, scene);
  const acting = together(search.numbering, [...scene, permission.permits]);
  if (literals === null || acting === null) return;
  const allowed = searchLiterals(search.scenes, search.numbering, base, literals);
  if (allowed?.kind !== "holds") return;
  const result = searchLiterals(search.scenes, search.numbering, base, acting);
  if (result?.kind !== "fails") return;
  const known = search.clashes.some(
    (clash) => clash.permission === permission && sameRules(clash.ruleIds, result.ruleIds),
  );
  if (!known)
    search.clashes.push({ permission, assumption: { ...base, literals }, ruleIds: result.ruleIds });
};

export const permissionClashes = (
  formalization: Formalization,
  analysis: Analysis,
  permissions: Permission[],
  sceneLimit: number = PERMISSION_SCENE_LIMIT,
): PermissionClashes => {
  const literals = [
    ...analysis.assumptions.flatMap((assumption) => assumption.literals),
    ...permissions.flatMap((permission) => [...permission.when, permission.permits]),
  ];
  const search: Search = {
    numbering: numberingOf(formalization.rules, literals),
    scenes: sceneCache(formalization.rules, sceneLimit),
    clashes: [],
  };
  const bases = quietAssumptions(analysis);
  permissions.forEach((permission) =>
    bases.forEach((base) =>
      scenesFor(formalization.rules, base, permission).forEach((scene) =>
        examine(search, base, permission, scene),
      ),
    ),
  );
  return {
    clashes: search.clashes,
    unsearched: search.scenes.unsearched.size,
    tooLarge: tooLargeCount(search.scenes),
  };
};
