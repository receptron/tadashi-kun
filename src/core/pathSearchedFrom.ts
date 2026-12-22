// A relative PATH entry is searched from the folder a command starts in, so a command started in
// another folder would find another program, or none, than the one checked from here. POSIX only:
// Windows starts commands through cmd, which searches differently.
const entryFrom = (entry: string, folder: string): string => {
  if (entry.startsWith("/")) return entry;
  // Joined, not resolved: resolving reads "link/.." as the folder itself, where the system follows
  // the link first. An empty entry means the folder.
  return entry.length === 0 ? folder : `${folder}/${entry}`;
};

export const posixPathSearchedFrom = (pathValue: string, folder: string): string =>
  pathValue
    .split(":")
    .map((entry) => entryFrom(entry, folder))
    .join(":");
