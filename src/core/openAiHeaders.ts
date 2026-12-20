// Read as the OpenAI SDK reads OPENAI_CUSTOM_HEADERS: one "Name: value" per line.
const headerPairs = (lines: string): [string, string][] =>
  lines
    .split("\n")
    .filter((line) => line.includes(":"))
    .map((line): [string, string] => [
      line.slice(0, line.indexOf(":")).trim(),
      line.slice(line.indexOf(":") + 1).trim(),
    ])
    .filter(([name]) => name.length > 0);

// The SDK adds the headers in process.env to every request, whatever env the caller gave.
// Those it added are removed (null), and the caller's are sent instead; the key always wins.
export const openAiHeaders = (
  fromProcess: string | undefined,
  given: string | undefined,
  apiKey: string,
): Record<string, string | null> => ({
  ...Object.fromEntries(headerPairs(fromProcess ?? "").map(([name]) => [name, null])),
  ...Object.fromEntries(headerPairs(given ?? "")),
  Authorization: `Bearer ${apiKey}`,
});

// A value the caller left empty must not fall back to the one in process.env.
export const givenOrNone = (value: string | undefined): string | null => {
  const trimmed = (value ?? "").trim();
  return trimmed.length > 0 ? trimmed : null;
};
