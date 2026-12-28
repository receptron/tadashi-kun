import type { PermissionReply } from "../src/core/permissionExtraction.js";

// A fake reply as a test writes it: one that sets nothing aside need not say so.
export type WrittenReply = Omit<PermissionReply, "unrepresented"> &
  Partial<Pick<PermissionReply, "unrepresented">>;

export const fullReply = ({ unrepresented = [], ...rest }: WrittenReply): PermissionReply => ({
  ...rest,
  unrepresented,
});
