// A command started in another folder looks a relative PATH entry up from there, not from where the
// user stood when it was found. Only relative entries (and an empty one, meaning that folder) are
// made absolute; an absolute or quoted entry is passed on exactly as the check saw it.
const isRelativeEntry = (entry: string, isAbsolute: (entry: string) => boolean): boolean =>
  !entry.startsWith('"') && !isAbsolute(entry);

export const withAbsoluteSearchPath = (
  env: Record<string, string | undefined>,
  delimiter: string,
  isAbsolute: (entry: string) => boolean,
  resolve: (entry: string) => string,
): Record<string, string | undefined> =>
  Object.fromEntries(
    Object.entries(env).map(([name, value]) => [
      name,
      name.toUpperCase() === "PATH" && value !== undefined
        ? value
            .split(delimiter)
            .map((entry) => (isRelativeEntry(entry, isAbsolute) ? resolve(entry) : entry))
            .join(delimiter)
        : value,
    ]),
  );
