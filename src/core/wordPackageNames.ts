// Word compares part names whatever their case, and a ZIP keeps each name twice (in the central
// directory and before the data) plus optionally a Unicode copy; readers differ in which they take.
// Only a package whose every name is the same plain ASCII in both places, with no Unicode copy,
// stored once, whole and in one case, and read back unchanged, is one both open alike.
export type ZipName = { central: string; local: string | undefined; unicodeCopy: boolean };

const END_OF_DIRECTORY = 0x06054b50;
const CENTRAL_HEADER = 0x02014b50;
const LOCAL_HEADER = 0x04034b50;
const END_RECORD_BYTES = 22;
const MAX_COMMENT_BYTES = 0xffff;
const COUNT_OFFSET = 10;
const DIRECTORY_OFFSET = 16;
// Past these the real values sit in the ZIP64 record, which this does not read.
const ZIP64_COUNT = 0xffff;
const ZIP64_OFFSET = 0xffffffff;
const UNICODE_PATH_FIELD = 0x7075;
const CENTRAL_FIXED_BYTES = 46;
const LOCAL_FIXED_BYTES = 30;
const PIECE = /\[\d+\](\.last)?\.piece$/i;
const PLAIN_NAME = /^[\x21-\x7e]+$/;

const readUint16 = (bytes: Uint8Array, at: number): number =>
  (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8);
const readUint32 = (bytes: Uint8Array, at: number): number =>
  readUint16(bytes, at) + readUint16(bytes, at + 2) * 0x10000;
const asciiOf = (bytes: Uint8Array, at: number, length: number): string =>
  String.fromCharCode(...bytes.subarray(at, at + length));

const endRecordAt = (bytes: Uint8Array): number | undefined => {
  const lowest = Math.max(0, bytes.length - END_RECORD_BYTES - MAX_COMMENT_BYTES);
  const starts = Array.from(
    { length: Math.max(0, bytes.length - END_RECORD_BYTES - lowest + 1) },
    (_, index) => bytes.length - END_RECORD_BYTES - index,
  );
  return starts.find((start) => readUint32(bytes, start) === END_OF_DIRECTORY);
};

// Whether an extra field block holds a Unicode path, which some readers take over the name.
const hasUnicodeCopy = (bytes: Uint8Array, at: number, length: number): boolean => {
  const ids: number[] = [];
  const cursor = { at };
  while (cursor.at + 4 <= at + length) {
    ids.push(readUint16(bytes, cursor.at));
    cursor.at += 4 + readUint16(bytes, cursor.at + 2);
  }
  return ids.includes(UNICODE_PATH_FIELD);
};

const localName = (
  bytes: Uint8Array,
  at: number,
): { name: string; unicodeCopy: boolean } | undefined => {
  if (at === ZIP64_OFFSET || readUint32(bytes, at) !== LOCAL_HEADER) return undefined;
  const nameLength = readUint16(bytes, at + 26);
  const extraLength = readUint16(bytes, at + 28);
  const nameAt = at + LOCAL_FIXED_BYTES;
  return {
    name: asciiOf(bytes, nameAt, nameLength),
    unicodeCopy: hasUnicodeCopy(bytes, nameAt + nameLength, extraLength),
  };
};

const centralNameAt = (bytes: Uint8Array, at: number): [ZipName, number] | undefined => {
  if (readUint32(bytes, at) !== CENTRAL_HEADER) return undefined;
  const nameLength = readUint16(bytes, at + 28);
  const extraLength = readUint16(bytes, at + 30);
  const commentLength = readUint16(bytes, at + 32);
  const nameAt = at + CENTRAL_FIXED_BYTES;
  const local = localName(bytes, readUint32(bytes, at + 42));
  const name: ZipName = {
    central: asciiOf(bytes, nameAt, nameLength),
    local: local?.name,
    unicodeCopy:
      hasUnicodeCopy(bytes, nameAt + nameLength, extraLength) || local?.unicodeCopy !== false,
  };
  return [name, nameAt + nameLength + extraLength + commentLength];
};

// Every name the ZIP stores, from the last end record as a ZIP reader finds it; undefined when the
// directory cannot be walked plainly.
export const zipNames = (bytes: Uint8Array): ZipName[] | undefined => {
  const end = endRecordAt(bytes);
  if (end === undefined) return undefined;
  const count = readUint16(bytes, end + COUNT_OFFSET);
  const start = readUint32(bytes, end + DIRECTORY_OFFSET);
  if (count === ZIP64_COUNT || start === ZIP64_OFFSET) return undefined;
  const names: ZipName[] = [];
  const cursor = { at: start };
  while (names.length < count) {
    const read = centralNameAt(bytes, cursor.at);
    if (read === undefined) return undefined;
    names.push(read[0]);
    cursor.at = read[1];
  }
  return names;
};

const folded = (name: string): string => name.toLowerCase();

const plainName = (name: ZipName): boolean =>
  name.local === name.central &&
  !name.unicodeCopy &&
  PLAIN_NAME.test(name.central) &&
  !PIECE.test(name.central);

// Whether the names read back (the reader's keys) are exactly the stored names, each plain.
export const packageNamesPlain = (keys: string[], stored: ZipName[] | undefined): boolean => {
  if (stored === undefined || !stored.every(plainName)) return false;
  const centrals = stored.map((name) => name.central);
  const sameSet =
    keys.length === centrals.length &&
    new Set(keys).size === keys.length &&
    keys.every((key) => centrals.includes(key));
  return sameSet && new Set(centrals.map(folded)).size === centrals.length;
};
