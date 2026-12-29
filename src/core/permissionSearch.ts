import type { PermissionsFound } from "./savedPermissions.js";
import type { Formalization } from "./schema.js";

export type UsablePermissions = Extract<PermissionsFound, { kind: "usable" }>;

// Comparisons the reading declared are searched with the formulas' own, on the same quantities.
export const permissionSearchVocabulary = (
  formalization: Formalization,
  found: UsablePermissions,
): Formalization => ({
  ...formalization,
  predicates: found.predicates,
  ...(found.quantities.length > 0 ? { quantities: found.quantities } : {}),
});
