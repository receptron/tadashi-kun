import { savedPredicate } from "../src/core/permissionDeclarations.js";
import type { PermissionBlock, PermissionReply } from "../src/core/permissionExtraction.js";

type ReplyPredicate = PermissionReply["predicates"][number];

// A fake reply as a test writes it: what it leaves out is what a reply declaring nothing says.
export type WrittenReply = {
  predicates: (Omit<ReplyPredicate, "comparison"> & Partial<Pick<ReplyPredicate, "comparison">>)[];
  quantities?: PermissionReply["quantities"];
  permissions: PermissionReply["permissions"];
  unrepresented?: PermissionReply["unrepresented"];
};

export const fullReply = ({
  predicates,
  quantities = [],
  permissions,
  unrepresented = [],
}: WrittenReply): PermissionReply => ({
  predicates: predicates.map(({ id, label, comparison = null }) => ({ id, label, comparison })),
  quantities,
  permissions,
  unrepresented,
});

// The block a reply would be saved as when nothing in it is set aside.
export const writtenBlock = (reply: WrittenReply): PermissionBlock => {
  const { predicates, quantities, permissions } = fullReply(reply);
  return {
    predicates: predicates.map(savedPredicate),
    ...(quantities.length > 0 ? { quantities } : {}),
    permissions,
  };
};
