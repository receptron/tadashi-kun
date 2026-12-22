// A relative PATH entry is searched from the folder a command starts in, so a command started in
// another folder would find another program, or none, than the one checked from here. POSIX only:
// Windows starts commands through cmd, which searches differently.
const isRelative = (entry: string): boolean => !entry.startsWith("/");

// Prefixed literally: path.join and path.resolve both read "link/.." as the folder itself, where
// the system follows the link first. An empty entry means the folder.
const entryFrom = (entry: string, folder: string): string => {
  if (!isRelative(entry)) return entry;
  if (entry.length === 0) return folder;
  return folder.endsWith("/") ? `${folder}${entry}` : `${folder}/${entry}`;
};

// Null when a folder holding ":" would have to be written into PATH, where ":" splits entries.
export const posixPathSearchedFrom = (pathValue: string, folder: string): string | null => {
  const entries = pathValue.split(":");
  if (folder.includes(":") && entries.some(isRelative)) return null;
  return entries.map((entry) => entryFrom(entry, folder)).join(":");
};
