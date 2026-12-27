import { textWithPermissions, type PermissionBlock } from "../core/permissionExtraction.js";
import { replaceFileBySwap } from "./stateFile.js";

export type PermissionsSaved = "saved" | "changed" | "unready" | "refused";

export type PermissionsSaveDeps = {
  readText: () => Promise<string | null>;
  swap: (file: string, text: string, stillWanted: () => Promise<boolean>) => Promise<boolean>;
};

// Added to the save this run just wrote, and only while the file still holds exactly that save:
// checked before writing and again just before the swap. The ordinary save is never put at risk
// for the sake of the permissions.
export const savePermissions = async (
  file: string,
  expected: string,
  block: PermissionBlock,
  deps: PermissionsSaveDeps,
): Promise<PermissionsSaved> => {
  const text = textWithPermissions(expected, block);
  if (text === null) return "unready";
  const unchanged = async (): Promise<boolean> => (await deps.readText()) === expected;
  if (!(await unchanged())) return "changed";
  if (await deps.swap(file, text, unchanged)) return "saved";
  return (await unchanged()) ? "refused" : "changed";
};

export const savePermissionsToFile = (
  file: string,
  expected: string,
  block: PermissionBlock,
  readText: () => Promise<string | null>,
): Promise<PermissionsSaved> =>
  savePermissions(file, expected, block, {
    readText,
    swap: (target, text, stillWanted) => replaceFileBySwap(target, text, stillWanted),
  });
