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

// What decides the part one kind names: its links, where mammoth looks when none exists, and the
// names in the package.
export type PartChoice = { kind: string; links: PartLink[]; fallback: string; names: string[] };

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

// Word matches part names whatever their case, mammoth only as written.
const foldedCount = (names: string[], path: string): number =>
  names.filter((name) => name.toLowerCase() === path.toLowerCase()).length;

// Word opens a part only through a plain internal link of the transitional type; mammoth also
// opens a fixed path when no link reaches an existing part, so that path must then be absent.
export const partChoiceUnclear = ({ kind, links, fallback, names }: PartChoice): boolean => {
  if (links.some((link) => link.type === `${STRICT_TYPES}${kind}`)) return true;
  const own = links.filter((link) => link.type === `${TRANSITIONAL_TYPES}${kind}`);
  if (!own.every(plainLink)) return true;
  const exact = new Set(names);
  const paths = own.map((link) => link.joined);
  if (paths.some((path) => foldedCount(names, path) !== (exact.has(path) ? 1 : 0))) return true;
  if (paths.some((path) => exact.has(path))) return false;
  return foldedCount(names, fallback) > 0;
};
