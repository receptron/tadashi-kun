// A command started in another folder looks a relative PATH entry up from there, not from where the
// user stood when it was found. Entries are made absolute against the folder it was found from
// (an empty entry means that folder).
export const withAbsoluteSearchPath = (
  env: Record<string, string | undefined>,
  delimiter: string,
  resolve: (entry: string) => string,
): Record<string, string | undefined> =>
  Object.fromEntries(
    Object.entries(env).map(([name, value]) => [
      name,
      name.toUpperCase() === "PATH" && value !== undefined
        ? value.split(delimiter).map(resolve).join(delimiter)
        : value,
    ]),
  );
