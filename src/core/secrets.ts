import { mergedSpans, replaceSpans, type TextSpan } from "./textSpans.js";

const CREDENTIAL_VARIABLES = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "OPENAI_API_KEY",
  "CODEX_API_KEY",
  // Never sent with a request, but read by the SDKs, so a server or a log could still echo them.
  "OPENAI_ADMIN_KEY",
  "OPENAI_WEBHOOK_SECRET",
  "ANTHROPIC_WEBHOOK_SIGNING_KEY",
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

// A bare name (no "=") stands alone; a pair is hidden whole, and its value alone if long enough.
// A pair with neither a name nor a value is "=" alone, which would hide every equals sign.
const decodedPairSecrets = (name: string, value: string | null): string[] => {
  if (value === null) return name.length >= MIN_LONE_PART_LENGTH ? [name] : [];
  const pair = name.length > 0 || value.length > 0 ? [`${name}=${value}`] : [];
  return [...pair, ...(value.length >= MIN_LONE_PART_LENGTH ? [value] : [])];
};

const queryPairSecrets = (pair: string): string[] => {
  const [name = "", ...rest] = pair.split("=");
  return decodedPairSecrets(
    decodedWith(name, true),
    rest.length === 0 ? null : decodedWith(rest.join("="), true),
  );
};

// One broken escape makes decodeURIComponent give up on the whole value; URLSearchParams reads the
// good escapes around it, as a server would, so that reading is taken too. It reads "k" and "k="
// alike, so each part is read on its own and only one with "=" counts as a pair. The added "?" is
// the one the constructor strips, so a name starting with "?" keeps it.
const searchParamSecrets = (url: URL): string[] =>
  url.search
    .slice(1)
    .split("&")
    .filter((pair) => pair.length > 0)
    .flatMap((pair) =>
      [...new URLSearchParams(`?${pair}`)].flatMap(([name, value]) =>
        decodedPairSecrets(name, pair.includes("=") ? value : null),
      ),
    );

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
    ...searchParamSecrets(url),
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

// Sticky, so it is tried at one position at a time and copies overlapping each other are each found.
const secretPattern = (secret: string): RegExp =>
  new RegExp([...secret].map((character) => `(?:${characterPattern(character)})`).join(""), "y");

// Only the furthest end from each start is kept, and no match outlives its position, so what is
// held stays within the text's length however many copies match.
const furthestEnds = (text: string, secrets: readonly string[]): number[] => {
  const ends = Array.from({ length: text.length }, () => 0);
  secrets.forEach((secret) => {
    const pattern = secretPattern(secret);
    ends.forEach((end, start) => {
      pattern.lastIndex = start;
      const match = pattern.exec(text);
      if (match !== null) ends[start] = Math.max(end, start + match[0].length);
    });
  });
  return ends;
};

const coveredSpans = (text: string, secrets: readonly string[]): TextSpan[] =>
  furthestEnds(text, secrets).flatMap((end, start) => (end > start ? [{ start, end }] : []));

// Every stretch any secret covers is hidden as one, so overlapping secrets leave nothing between.
// A pattern too large to build (a very long secret) must not print the text, or the pattern, instead.
export const hideSecrets = (text: string, secrets: string[]): string => {
  const candidates = secrets.filter((secret) => secret.length > 0);
  if (candidates.length === 0) return text;
  try {
    return replaceSpans(text, mergedSpans(coveredSpans(text, candidates)), SECRET_MARK);
  } catch {
    return SECRET_MARK;
  }
};

export const SENT_UNHIDDEN_NOTICE = `${SECRET_MARK}の部分は画面に出さないために伏せただけです。言語モデルに送るときは、原文のまま送ります`;

// What is shown before sending is hidden on the way out; the reader must know what is sent differs.
export const sentUnhiddenNotice = (lines: string[], secrets: string[]): string[] =>
  lines.some((line) => hideSecrets(line, secrets) !== line) ? [SENT_UNHIDDEN_NOTICE] : [];
