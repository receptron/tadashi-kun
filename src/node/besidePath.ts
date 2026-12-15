import path from "node:path";

// Only a bare drive (C:) means "the current folder on that drive"; path.win32.join would turn it
// into the drive's root.
const BARE_DRIVE = /^[A-Za-z]:$/;

const besideOnWindows = (file: string, name: string): string => {
  const directory = path.win32.dirname(file);
  return BARE_DRIVE.test(directory) ? `${directory}${name}` : path.win32.join(directory, name);
};

// A name in the same folder as `file`, keeping the folder exactly as written on POSIX: no
// resolving and no folding of link/.., so the system sends both to the same real folder and the
// path grows only by the name. A colon is an ordinary character there.
export const besidePath = (
  file: string,
  name: string,
  platform: NodeJS.Platform = process.platform,
): string => {
  if (platform === "win32") return besideOnWindows(file, name);
  const directory = path.posix.dirname(file);
  return directory.endsWith("/") ? `${directory}${name}` : `${directory}/${name}`;
};
