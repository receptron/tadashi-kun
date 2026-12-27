import { textWithPermissions, type PermissionBlock } from "../core/permissionExtraction.js";
import { replaceFileBySwap } from "./stateFile.js";

export type PermissionsSaved = "saved" | "changed" | "unready" | "refused";

export type PermissionsSaveDeps = {
  readText: () => Promise<string | null>;
  swap: (file: string, text: string) => Promise<boolean>;
};

const nodeDeps = (readText: () => Promise<string | null>): PermissionsSaveDeps => ({
  readText,
  swap: (file, text) => replaceFileBySwap(file, text),
});

// Added to the save this run just wrote, and only if nobody has written the file since; the
// ordinary save is never put at risk for the sake of the permissions.
export const savePermissions = async (
  file: string,
  expected: string,
  block: PermissionBlock,
  deps: PermissionsSaveDeps,
): Promise<PermissionsSaved> => {
  const text = textWithPermissions(expected, block);
  if (text === null) return "unready";
  if ((await deps.readText()) !== expected) return "changed";
  return (await deps.swap(file, text)) ? "saved" : "refused";
};

export const savePermissionsToFile = (
  file: string,
  expected: string,
  block: PermissionBlock,
  readText: () => Promise<string | null>,
): Promise<PermissionsSaved> => savePermissions(file, expected, block, nodeDeps(readText));
