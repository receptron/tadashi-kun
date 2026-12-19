// mammoth reads the first target of a relationship type that exists, so two different parts
// that both exist make the part it reads depend on their order alone.
export const hasRivalTargets = (targets: string[], exists: (path: string) => boolean): boolean =>
  new Set(targets.filter(exists)).size > 1;

export const TRANSITIONAL_TYPES =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
export const STRICT_TYPES = "http://purl.oclc.org/ooxml/officeDocument/relationships/";

// One relationship as written, with its target joined to the folder as mammoth joins it.
export type PartLink = {
  type: string | undefined;
  mode: string | undefined;
  target: string | undefined;
  joined: string;
};

// Part names as stored, and as Word compares them, whatever their case.
export type NameIndex = { exact: Set<string>; folded: Set<string> };
const fold = (name: string): string => name.toLowerCase();
export const nameIndex = (names: string[]): NameIndex => ({
  exact: new Set(names),
  folded: new Set(names.map(fold)),
});

// Word finds a part named in another case; mammoth finds only the name as written.
export const foundOnlyFolded = (names: NameIndex, path: string): boolean =>
  !names.exact.has(path) && names.folded.has(fold(path));

// What decides the part one kind names: its links, where mammoth looks when none exists, and the
// names in the package.
export type PartChoice = { kind: string; links: PartLink[]; fallback: string; names: NameIndex };

const INTERNAL = "Internal";
// A segment of letters, digits, "_" and "-", dotted only between them; no "." or ".." to resolve,
// no escapes to decode, no case to fold, so Word's resolution and mammoth's plain join agree.
const PLAIN_SEGMENT = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/;

const isPlainTarget = (target: string | undefined): boolean => {
  if (target === undefined) return false;
  const segments = (target.startsWith("/") ? target.slice(1) : target).split("/");
  return segments.every((segment) => PLAIN_SEGMENT.test(segment));
};

const plainLink = (link: PartLink): boolean =>
  (link.mode === undefined || link.mode === INTERNAL) && isPlainTarget(link.target);

// Word opens a part only through a plain internal link of the transitional type; mammoth also
// opens a fixed path when no link reaches an existing part, so that path must then be absent.
export const partChoiceUnclear = ({ kind, links, fallback, names }: PartChoice): boolean => {
  if (links.some((link) => link.type === `${STRICT_TYPES}${kind}`)) return true;
  const own = links.filter((link) => link.type === `${TRANSITIONAL_TYPES}${kind}`);
  if (!own.every(plainLink)) return true;
  const paths = own.map((link) => link.joined);
  if (paths.some((path) => foundOnlyFolded(names, path))) return true;
  if (paths.some((path) => names.exact.has(path))) return false;
  return names.folded.has(fold(fallback));
};
