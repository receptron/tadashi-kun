import type path from "node:path";

type PathApi = typeof path.posix;

// A state file names its source by base name only, so `../` cannot reach another folder.
// POSIX keeps the folder as written: join would collapse `link/..`, which the OS resolves
// through the link. Windows collapses `..` by spelling itself, and resolving first keeps a
// drive-relative `C:r.tadashi.json` in the current folder of that drive.
export const siblingSourcePath = (
  statePath: string,
  sourceFile: string,
  pathApi: PathApi,
  cwd: string,
): string => {
  const name = pathApi.basename(sourceFile);
  if (pathApi.sep === "\\")
    return pathApi.join(pathApi.dirname(pathApi.resolve(cwd, statePath)), name);
  return `${pathApi.dirname(statePath)}${pathApi.sep}${name}`;
};
