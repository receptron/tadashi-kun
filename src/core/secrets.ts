const CREDENTIAL_VARIABLES = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "OPENAI_API_KEY",
  "CODEX_API_KEY",
];
const URL_VARIABLES = ["ANTHROPIC_BASE_URL", "OPENAI_BASE_URL"];
// The SDKs add these "Name: value" lines to every request, so any of them may be a credential.
const HEADER_VARIABLES = ["ANTHROPIC_CUSTOM_HEADERS", "OPENAI_CUSTOM_HEADERS"];
// A lone query value, password or bare query name shorter than this ("2", "v1", "a") would hide
// ordinary words too; the "name=value" pair and "user:password@" are hidden whatever their length.
const MIN_LONE_PART_LENGTH = 4;

// Real keys and tokens are far longer; a shorter value would hide ordinary text ("x" in a path)
// and protects nothing, since it cannot be a working credential.
const MIN_CREDENTIAL_LENGTH = 8;

export const SECRET_MARK = "（伏せました）";

const decodedWith = (part: string, plusIsSpace: boolean): string => {
  try {
    return decodeURIComponent(plusIsSpace ? part.replaceAll("+", " ") : part);
  } catch {
    return part;
  }
};

const queryPairSecrets = (pair: string): string[] => {
  const [name = "", ...rest] = pair.split("=");
  const value = decodedWith(rest.join("="), true);
  if (rest.length === 0) {
    const bare = decodedWith(name, true);
    return bare.length >= MIN_LONE_PART_LENGTH ? [bare] : [];
  }
  return [
    `${decodedWith(name, true)}=${value}`,
    ...(value.length >= MIN_LONE_PART_LENGTH ? [value] : []),
  ];
};

const writtenQuery = (value: string): string => value.split("#")[0].split("?").slice(1).join("?");

const userInfoSecrets = (url: URL): string[] => {
  const user = decodedWith(url.username, false);
  const password = decodedWith(url.password, false);
  if (user.length === 0 && password.length === 0) return [];
  const whole = password.length > 0 ? `${user}:${password}@` : `${user}@`;
  return [whole, user, password].filter(
    (part, index) => index === 0 || part.length >= MIN_LONE_PART_LENGTH,
  );
};

// The query as written, and as the URL parser reads it (which drops a pasted line break, say).
const urlSecrets = (value: string): string[] => {
  if (!URL.canParse(value)) return [];
  const url = new URL(value);
  return [
    ...userInfoSecrets(url),
    ...[writtenQuery(value), url.search.slice(1)].flatMap((query) =>
      query
        .split("&")
        .filter((pair) => pair.length > 0)
        .flatMap(queryPairSecrets),
    ),
  ];
};

// The whole value, and what follows a scheme ("Bearer <token>"), which a server may echo alone.
const headerSecrets = (value: string): string[] =>
  value
    .split("\n")
    .filter((line) => line.includes(":"))
    .map((line) => line.slice(line.indexOf(":") + 1).trim())
    .flatMap((header) => [header, header.replace(/^\S+\s+/, "")])
    .filter((header) => header.length >= MIN_CREDENTIAL_LENGTH);

// Each secret as its decoded text; hideSecrets finds it however it was encoded.
export const secretsIn = (env: Record<string, string | undefined>): string[] => [
  ...new Set(
    [
      ...CREDENTIAL_VARIABLES.map((name) => (env[name] ?? "").trim()).filter(
        (value) => value.length >= MIN_CREDENTIAL_LENGTH,
      ),
      ...URL_VARIABLES.flatMap((name) => urlSecrets((env[name] ?? "").trim())),
      ...HEADER_VARIABLES.flatMap((name) => headerSecrets(env[name] ?? "")),
    ].filter((secret) => secret.length > 0),
  ),
];

const UTF8 = new TextEncoder();

const hexByte = (byte: number): string =>
  `%${[...byte.toString(16).padStart(2, "0")]
    .map((digit) => (/[a-f]/.test(digit) ? `[${digit}${digit.toUpperCase()}]` : digit))
    .join("")}`;

// One character, written as itself, percent-encoded in either case, or (a space) as "+".
const characterPattern = (character: string): string =>
  [
    character.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    [...UTF8.encode(character)].map(hexByte).join(""),
    ...(character === " " ? ["\\+"] : []),
  ].join("|");

const secretPattern = (secret: string): RegExp =>
  new RegExp([...secret].map((character) => `(?:${characterPattern(character)})`).join(""), "g");

// Longest first, so a key that contains another secret is hidden whole.
// A pattern too large to build (a very long secret) must not print the text, or the pattern, instead.
export const hideSecrets = (text: string, secrets: string[]): string => {
  try {
    return [...secrets]
      .sort((left, right) => right.length - left.length)
      .reduce((hidden, secret) => hidden.replace(secretPattern(secret), SECRET_MARK), text);
  } catch {
    return SECRET_MARK;
  }
};

export const SENT_UNHIDDEN_NOTICE = `${SECRET_MARK}の部分は画面に出さないために伏せただけです。言語モデルに送るときは、原文のまま送ります`;

// What is shown before sending is hidden on the way out; the reader must know what is sent differs.
export const sentUnhiddenNotice = (lines: string[], secrets: string[]): string[] =>
  lines.some((line) => hideSecrets(line, secrets) !== line) ? [SENT_UNHIDDEN_NOTICE] : [];
