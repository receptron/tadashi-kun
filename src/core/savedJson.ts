export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const INTEGER_SOURCE = /^-?(0|[1-9][0-9]*)$/;
const NUMBER_START = /^[-0-9]/;
const TOKENS = /"(?:[^"\\]|\\.)*"|[{}[\]:,]|[^\s{}[\]:,"]+/g;
const OPENERS = new Set(["{", "["]);
const CLOSERS = new Set(["}", "]"]);

// The tokens of valid JSON with each one's nesting depth and, for an opener, where it closes; built
// in one pass with an explicit stack, so a file nested thousands deep costs no call depth.
type Tokens = { text: string[]; depth: number[]; closeAt: Map<number, number> };

const tokensOf = (json: string): Tokens => {
  const text = Array.from(json.matchAll(TOKENS), (match) => match[0]);
  const depth: number[] = [];
  const closeAt = new Map<number, number>();
  text.reduce<number[]>((open, token, index) => {
    if (CLOSERS.has(token)) {
      const opener = open.pop() ?? 0;
      closeAt.set(opener, index);
      depth.push(open.length);
      return open;
    }
    depth.push(open.length);
    if (OPENERS.has(token)) open.push(index);
    return open;
  }, []);
  return { text, depth, closeAt };
};

const childIndices = (tokens: Tokens, opener: number): number[] => {
  const close = tokens.closeAt.get(opener) ?? opener;
  const inner = tokens.depth[opener] + 1;
  return Array.from({ length: close - opener - 1 }, (__, offset) => opener + 1 + offset).filter(
    (index) => tokens.depth[index] === inner,
  );
};

const decodedKey = (token: string): string => {
  const key: unknown = JSON.parse(token);
  return typeof key === "string" ? key : "";
};

// Where each member's value starts; a repeated key keeps its last value, as JSON.parse does.
const membersOf = (tokens: Tokens, opener: number | undefined): Map<string, number> =>
  opener === undefined || tokens.text[opener] !== "{"
    ? new Map<string, number>()
    : childIndices(tokens, opener)
        .filter((index) => tokens.text[index + 1] === ":" && tokens.text[index].startsWith('"'))
        .reduce(
          (members, index) => members.set(decodedKey(tokens.text[index]), index + 2),
          new Map<string, number>(),
        );

const elementsOf = (tokens: Tokens, opener: number | undefined): number[] =>
  opener === undefined || tokens.text[opener] !== "["
    ? []
    : childIndices(tokens, opener).filter(
        (index) => tokens.text[index] !== "," && !CLOSERS.has(tokens.text[index]),
      );

const comparisonValueSources = (tokens: Tokens, formalization: number | undefined): string[] =>
  elementsOf(tokens, membersOf(tokens, formalization).get("predicates")).flatMap((predicate) => {
    const comparison = membersOf(tokens, predicate).get("comparison");
    const value = membersOf(tokens, comparison).get("value");
    return value === undefined ? [] : [tokens.text[value]];
  });

export const comparesIn = (formalization: unknown): boolean =>
  isRecord(formalization) &&
  Array.isArray(formalization.predicates) &&
  formalization.predicates.some(
    (predicate: unknown) => isRecord(predicate) && predicate.comparison !== undefined,
  );

const hasComparison = (state: Record<string, unknown>): boolean =>
  comparesIn(state.formalization) ||
  (isRecord(state.formalizing) && comparesIn(state.formalizing.formalization));

const isInexactSource = (source: string): boolean =>
  NUMBER_START.test(source) && !INTEGER_SOURCE.test(source);

const memberAt = (tokens: Tokens, path: readonly string[]): number | undefined =>
  path.reduce<number | undefined>(
    (at, key) => (at === undefined ? undefined : membersOf(tokens, at).get(key)),
    0,
  );

// JSON.parse rounds 5.9999999999999999 to 6 before any schema sees it, so the compared values of a
// formula are judged by the text written. `formalizations` are member paths from the outer object.
export const inexactComparisonValue = (
  json: string,
  formalizations: readonly (readonly string[])[],
): string | undefined => {
  const tokens = tokensOf(json);
  return formalizations
    .flatMap((path) => comparisonValueSources(tokens, memberAt(tokens, path)))
    .find(isInexactSource);
};

const repeatedName = (tokens: Tokens, opener: number): string | undefined => {
  const names = childIndices(tokens, opener)
    .filter((index) => tokens.text[index + 1] === ":" && tokens.text[index].startsWith('"'))
    .map((index) => decodedKey(tokens.text[index]));
  return names.find((name, index) => names.indexOf(name) !== index);
};

// Every object from `opener` to where it closes, the opener included.
const objectsWithin = (tokens: Tokens, opener: number): number[] => {
  const close = tokens.closeAt.get(opener) ?? opener;
  return Array.from({ length: close - opener + 1 }, (__, offset) => opener + offset).filter(
    (index) => tokens.text[index] === "{",
  );
};

const NOT_ONE_OBJECT = "答えの JSON が、オブジェクト一つ（か、それだけを入れた配列）ではありません";

const answerRoot = (tokens: Tokens, at: number): number | string => {
  const elements = tokens.text[at] === "[" ? elementsOf(tokens, at) : [at];
  const [root] = elements;
  return elements.length === 1 && root !== undefined && tokens.text[root] === "{"
    ? root
    : NOT_ONE_OBJECT;
};

// What a formula or permission reply may be, judged on its text before JSON.parse keeps the last of
// repeated names and rounds fractions: one object (or an array holding just that object), no name
// twice in any object (after escapes are decoded), compared values written as integers. `at` is
// where the answer sits in `json`.
export const answerTextProblem = (json: string, at: readonly string[] = []): string | undefined => {
  const tokens = tokensOf(json);
  const start = memberAt(tokens, at);
  if (start === undefined) return undefined;
  const root = answerRoot(tokens, start);
  if (typeof root === "string") return root;
  const repeated = objectsWithin(tokens, root)
    .map((opener) => repeatedName(tokens, opener))
    .find((name) => name !== undefined);
  if (repeated !== undefined) return `一つの要素に「${repeated}」が二度あります`;
  const inexact = comparisonValueSources(tokens, root).find(isInexactSource);
  return inexact === undefined ? undefined : `比較の値「${inexact}」が整数ではありません`;
};

const SAVED_FORMALIZATIONS = [["formalization"], ["formalizing", "formalization"]] as const;
const SAVED_PERMISSIONS = [["permissions"]] as const;

// Saved permissions are optional: one whose threshold was rounded on reading is set aside as
// unreadable, as a broken block is, and the rest of the file is read as usual.
const withExactPermissions = (text: string, parsed: Record<string, unknown>): unknown =>
  comparesIn(parsed.permissions) && inexactComparisonValue(text, SAVED_PERMISSIONS) !== undefined
    ? { ...parsed, permissions: null }
    : parsed;

export const parseSavedJson = (text: string): unknown => {
  const parsed: unknown = JSON.parse(text);
  if (!isRecord(parsed)) return parsed;
  const inexact = hasComparison(parsed)
    ? inexactComparisonValue(text, SAVED_FORMALIZATIONS)
    : undefined;
  if (inexact !== undefined) throw new Error(`保存した比較の値「${inexact}」は整数ではありません`);
  return withExactPermissions(text, parsed);
};
