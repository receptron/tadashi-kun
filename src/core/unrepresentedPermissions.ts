import { roleProblemsOf } from "./sentDescriptions.js";
import type { Formalization, Permission, Predicate, Unrepresented } from "./schema.js";

export type SetAside = { kept: Permission[]; unrepresented: Unrepresented[] };

// A permission whose words break a by-role rule would be searched as something it does not say,
// but it says nothing about the others: it alone is set aside, with the rule it broke.
export const setAsideByRole = (
  formalization: Formalization,
  declared: readonly Predicate[],
  permissions: readonly Permission[],
): SetAside =>
  permissions.reduce<SetAside>(
    (aside, permission) => {
      const problems = roleProblemsOf(formalization, declared, [permission]);
      if (problems.length === 0) return { ...aside, kept: [...aside.kept, permission] };
      const marked = {
        article: permission.article,
        source: permission.source,
        reason: problems.join("。"),
      };
      return { ...aside, unrepresented: [...aside.unrepresented, marked] };
    },
    { kept: [], unrepresented: [] },
  );
