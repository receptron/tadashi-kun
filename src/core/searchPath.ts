// A command started in another folder looks a relative PATH entry up from there, not from where the
// user stood when it was found. Only relative entries (and an empty one, meaning that folder) are
// made absolute. A PATH with a quote is passed on whole: a quoted entry may hold the delimiter.
const isRelativeEntry = (entry: string, isAbsolute: (entry: string) => boolean): boolean =>
  !isAbsolute(entry);

const searchPathFrom = (
  value: string,
  delimiter: string,
  isAbsolute: (entry: string) => boolean,
  resolve: (entry: string) => string,
): string =>
  value.includes('"')
    ? value
    : value
        .split(delimiter)
        .map((entry) => (isRelativeEntry(entry, isAbsolute) ? resolve(entry) : entry))
        .join(delimiter);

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
        ? searchPathFrom(value, delimiter, isAbsolute, resolve)
        : value,
    ]),
  );
