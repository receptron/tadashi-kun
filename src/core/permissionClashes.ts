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
import { comparisonsOf } from "./quantities.js";
import type { Assumption, Formalization, Literal, Permission, Rule } from "./schema.js";
import type { Analysis } from "./solve.js";

// A scene costs one search, and one more per rule when it fails; past `scenes`, scenes are counted
// instead. Past `visits` candidate scenes, the rest are counted without being built, so many
// permissions times many assumptions cannot fill memory.
export const PERMISSION_LIMITS = { scenes: 400, visits: 200_000 };
export type PermissionLimits = typeof PERMISSION_LIMITS;

export type PermissionClash = { permission: Permission; assumption: Assumption; ruleIds: string[] };
export type PermissionClashes = {
  clashes: PermissionClash[];
  unsearched: number;
  tooLarge: number;
  unvisited: number;
  // Permissions with no scene the rules allow, so nothing could be searched for them.
  unexamined: Permission[];
  examinedCount: number;
};

type Search = {
  numbering: Numbering;
  scenes: SceneCache;
  clashes: PermissionClash[];
  // The rule sets already reported for each permission, so a new hit is compared within its own.
  reported: Map<Permission, string[][]>;
  examined: Set<Permission>;
  visits: { made: number; limit: number };
};

const actKey = (literal: Literal): string => JSON.stringify([literal.predicate, literal.negated]);

// The acts each rule could deny: the opposite of what it concludes, and what its condition needs
// (「在宅で研修を受けてはならない」 denies working remotely while training). Built once from the rules,
// so a permission finds its rules by one lookup and nothing grows with permissions times rules.
const denyingRules = (rules: Rule[]): Map<string, Rule[]> =>
  rules.reduce((index, rule) => {
    const opposite = rule.then.literals.map((literal) => ({
      ...literal,
      negated: !literal.negated,
    }));
    new Set([...opposite, ...rule.when].map(actKey)).forEach((key) => {
      const bucket = index.get(key);
      if (bucket === undefined) index.set(key, [rule]);
      else bucket.push(rule);
    });
    return index;
  }, new Map<string, Rule[]>());

// The permission's own scene (no rule), or that scene narrowed by a rule that could deny the act:
// a broad permission meets a narrow prohibition only where it applies. The act is always taken out
// of the rule's condition, so 「T ∧ L → ¬L」 narrows to T and not to T ∧ L.
const sceneOf = (base: Assumption, permission: Permission, rule: Rule | null): Literal[] => [
  ...base.literals,
  ...permission.when,
  ...(rule === null ? [] : rule.when.filter((l) => actKey(l) !== actKey(permission.permits))),
];

// A clash needs a scene the rules allow, where taking the permitted act is not ruled out by the
// scene itself, but is by the rules.
const examine = (search: Search, base: Assumption, permission: Permission, scene: Literal[]) => {
  const literals = together(search.numbering, scene);
  const acting = together(search.numbering, [...scene, permission.permits]);
  if (literals === null || acting === null) return;
  const allowed = searchLiterals(search.scenes, search.numbering, base, literals);
  // A scene past a limit is counted as unsearched, so only a failing one leaves it unexamined.
  if (allowed?.kind !== "fails") search.examined.add(permission);
  if (allowed?.kind !== "holds") return;
  const result = searchLiterals(search.scenes, search.numbering, base, acting);
  if (result?.kind !== "fails") return;
  const reported = search.reported.get(permission) ?? [];
  if (reported.some((ruleIds) => sameRules(ruleIds, result.ruleIds))) return;
  search.reported.set(permission, [...reported, result.ruleIds]);
  search.clashes.push({ permission, assumption: { ...base, literals }, ruleIds: result.ruleIds });
};

// The budget is checked before a scene is built, and `some` ends the walk there, so candidates
// past the limit are only counted.
const visit = (search: Search, base: Assumption, permission: Permission, rule: Rule | null) => {
  if (search.visits.made >= search.visits.limit) return true;
  search.visits.made += 1;
  examine(search, base, permission, sceneOf(base, permission, rule));
  return false;
};

const rulesAgainst = (index: Map<string, Rule[]>, permission: Permission): Rule[] =>
  index.get(actKey(permission.permits)) ?? [];

const visitAll = (
  search: Search,
  bases: Assumption[],
  permissions: Permission[],
  index: Map<string, Rule[]>,
) => {
  permissions.some((permission) =>
    bases.some(
      (base) =>
        visit(search, base, permission, null) ||
        rulesAgainst(index, permission).some((rule) => visit(search, base, permission, rule)),
    ),
  );
};

export const permissionClashes = (
  formalization: Formalization,
  analysis: Analysis,
  permissions: Permission[],
  limits: PermissionLimits = PERMISSION_LIMITS,
): PermissionClashes => {
  const literals = [
    ...analysis.assumptions.flatMap((assumption) => assumption.literals),
    ...permissions.flatMap((permission) => [...permission.when, permission.permits]),
  ];
  const search: Search = {
    numbering: numberingOf(formalization.rules, literals),
    scenes: sceneCache(formalization.rules, limits.scenes, comparisonsOf(formalization)),
    clashes: [],
    reported: new Map(),
    examined: new Set(),
    visits: { made: 0, limit: limits.visits },
  };
  const bases = quietAssumptions(analysis);
  const index = denyingRules(formalization.rules);
  visitAll(search, bases, permissions, index);
  const candidates = permissions.reduce(
    (sum, permission) => sum + bases.length * (1 + rulesAgainst(index, permission).length),
    0,
  );
  return {
    clashes: search.clashes,
    unsearched: search.scenes.unsearched.size,
    tooLarge: tooLargeCount(search.scenes),
    unvisited: candidates - search.visits.made,
    unexamined: permissions.filter((permission) => !search.examined.has(permission)),
    examinedCount: search.examined.size,
  };
};
