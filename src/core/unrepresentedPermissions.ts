import { roleCheckOf } from "./sentDescriptions.js";
import type { Formalization, Permission, Predicate, Unrepresented } from "./schema.js";

export type SetAside = { kept: Permission[]; unrepresented: Unrepresented[] };

// A permission whose words break a by-role rule would be searched as something it does not say,
// but it says nothing about the others: it alone is set aside, with the rule it broke.
export const setAsideByRole = (
  formalization: Formalization,
  declared: readonly Predicate[],
  permissions: readonly Permission[],
  formulas: Formalization,
): SetAside => {
  const roleProblems = roleCheckOf(formalization, declared, formulas);
  const kept: Permission[] = [];
  const unrepresented: Unrepresented[] = [];
  permissions.forEach((permission) => {
    const problems = roleProblems([permission]);
    if (problems.length === 0) kept.push(permission);
    else
      unrepresented.push({
        article: permission.article,
        source: permission.source,
        reason: problems.join("。"),
      });
  });
  return { kept, unrepresented };
};
