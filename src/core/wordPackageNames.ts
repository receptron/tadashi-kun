// Word compares part names whatever their case and may read a name a ZIP reader rewrote, split into
// pieces or stored twice differently from mammoth; only a package free of all of these is plain.
export type PackageEntry = { name: string; originalName: string | undefined };

const PIECE = /\[\d+\](\.last)?\.piece$/i;
const END_OF_DIRECTORY = 0x06054b50;
const END_RECORD_BYTES = 22;
const MAX_COMMENT_BYTES = 0xffff;
const COUNT_OFFSET = 10;
// A count this large means the real one is kept in the ZIP64 record, which this does not read.
const ZIP64_COUNT = 0xffff;

const readUint32 = (bytes: Uint8Array, at: number): number =>
  ((bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) | ((bytes[at + 2] ?? 0) << 16)) +
  (bytes[at + 3] ?? 0) * 0x1000000;
const readUint16 = (bytes: Uint8Array, at: number): number =>
  (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8);

// The entry count in the last end-of-directory record, the one a ZIP reader takes.
export const storedEntryCount = (bytes: Uint8Array): number | undefined => {
  const lowest = Math.max(0, bytes.length - END_RECORD_BYTES - MAX_COMMENT_BYTES);
  const starts = Array.from(
    { length: Math.max(0, bytes.length - END_RECORD_BYTES - lowest + 1) },
    (_, index) => bytes.length - END_RECORD_BYTES - index,
  );
  const at = starts.find((start) => readUint32(bytes, start) === END_OF_DIRECTORY);
  if (at === undefined) return undefined;
  const count = readUint16(bytes, at + COUNT_OFFSET);
  return count === ZIP64_COUNT ? undefined : count;
};

const folded = (name: string): string => name.toLowerCase();

// Whether every entry keeps the name it was stored under, once, in one piece and in one case.
export const packageNamesPlain = (
  entries: PackageEntry[],
  storedCount: number | undefined,
): boolean => {
  const kept = entries.every(
    (entry) => entry.originalName === undefined || entry.originalName === entry.name,
  );
  const whole = entries.every((entry) => !PIECE.test(entry.name));
  const cases = new Set(entries.map((entry) => folded(entry.name))).size === entries.length;
  return kept && whole && cases && storedCount === entries.length;
};
