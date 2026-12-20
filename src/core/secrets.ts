const CREDENTIAL_VARIABLES = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "OPENAI_API_KEY",
];
const URL_VARIABLES = ["ANTHROPIC_BASE_URL", "OPENAI_BASE_URL"];
// Shorter values would hide ordinary words in the message as well.
const MIN_SECRET_LENGTH = 4;

export const SECRET_MARK = "（伏せました）";

const decoded = (part: string): string => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

const rawQuery = (value: string): string => value.split("#")[0].split("?").slice(1).join("?");

const urlSecrets = (value: string): string[] => {
  if (!URL.canParse(value)) return [];
  const url = new URL(value);
  return [url.username, url.password, url.search.slice(1)]
    .flatMap((part) => [part, decoded(part)])
    .concat(rawQuery(value));
};

export const secretsIn = (env: Record<string, string | undefined>): string[] =>
  [
    ...CREDENTIAL_VARIABLES.map((name) => (env[name] ?? "").trim()),
    ...URL_VARIABLES.flatMap((name) => urlSecrets((env[name] ?? "").trim())),
  ].filter((secret) => secret.length >= MIN_SECRET_LENGTH);

// Longest first, so a key that contains another secret is hidden whole.
export const hideSecrets = (text: string, secrets: string[]): string =>
  [...secrets]
    .sort((left, right) => right.length - left.length)
    .reduce((hidden, secret) => hidden.split(secret).join(SECRET_MARK), text);
