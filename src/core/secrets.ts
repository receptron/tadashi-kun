const CREDENTIAL_VARIABLES = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "OPENAI_API_KEY",
];
const URL_VARIABLES = ["ANTHROPIC_BASE_URL", "OPENAI_BASE_URL"];
// A lone query value or password shorter than this ("2", "v1") would hide ordinary words too; the
// "name=value" pair and the "user:password@" part around it are hidden whatever their length.
const MIN_LONE_PART_LENGTH = 4;

// Real keys and tokens are far longer; a shorter value would hide ordinary text ("x" in a path)
// and protects nothing, since it cannot be a working credential.
const MIN_CREDENTIAL_LENGTH = 8;

export const SECRET_MARK = "（伏せました）";

const decoded = (part: string): string => {
  try {
    return decodeURIComponent(part.replaceAll("+", " "));
  } catch {
    return part;
  }
};

// Each form a part may be printed in: as written, decoded, and encoded again.
const forms = (part: string): string[] => [part, decoded(part), encodeURIComponent(decoded(part))];

const queryParts = (query: string): string[] =>
  query
    .split("&")
    .filter((pair) => pair.length > 0)
    .flatMap((pair) => {
      const value = pair.split("=").slice(1).join("=");
      return [
        ...forms(pair),
        ...forms(value).filter((form) => form.length >= MIN_LONE_PART_LENGTH),
      ];
    });

const writtenQuery = (value: string): string => value.split("#")[0].split("?").slice(1).join("?");

const writtenUserInfo = (value: string): string => {
  const afterScheme = value.split("//").slice(1).join("//");
  const authority = afterScheme.split(/[/?#]/)[0];
  return authority.includes("@") ? authority.slice(0, authority.lastIndexOf("@") + 1) : "";
};

const urlSecrets = (value: string): string[] => {
  if (!URL.canParse(value)) return [];
  const url = new URL(value);
  const query = writtenQuery(value);
  return [
    writtenUserInfo(value),
    ...forms(url.username).filter((form) => form.length >= MIN_LONE_PART_LENGTH),
    ...forms(url.password).filter((form) => form.length >= MIN_LONE_PART_LENGTH),
    ...forms(query),
    ...forms(url.search.slice(1)),
    ...queryParts(query),
  ];
};

export const secretsIn = (env: Record<string, string | undefined>): string[] => [
  ...new Set(
    [
      ...CREDENTIAL_VARIABLES.map((name) => (env[name] ?? "").trim()).filter(
        (value) => value.length >= MIN_CREDENTIAL_LENGTH,
      ),
      ...URL_VARIABLES.flatMap((name) => urlSecrets((env[name] ?? "").trim())),
    ].filter((secret) => secret.length > 0),
  ),
];

// Longest first, so a key that contains another secret is hidden whole.
export const hideSecrets = (text: string, secrets: string[]): string =>
  [...secrets]
    .sort((left, right) => right.length - left.length)
    .reduce((hidden, secret) => hidden.split(secret).join(SECRET_MARK), text);
