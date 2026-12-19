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
const UNICODE_PATH_FIELD = 0x7075;
const EXTRA_HEADER_BYTES = 4;
const CENTRAL_FIXED_BYTES = 46;
const LOCAL_FIXED_BYTES = 30;
// This count sends a reader to a ZIP64 record, which this does not read; a size or offset that
// does the same cannot add up to where the end record sits.
const MAX_16 = 0xffff;
const PIECE = /\[\d+\](\.last)?\.piece$/i;
const PLAIN_NAME = /^[\x21-\x7e]+$/;

type Region = { start: number; end: number };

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

// The extra field ids in a block, or undefined when the block does not divide into whole fields.
const extraIds = (bytes: Uint8Array, region: Region): number[] | undefined => {
  const ids: number[] = [];
  const cursor = { at: region.start };
  while (cursor.at + EXTRA_HEADER_BYTES <= region.end) {
    ids.push(readUint16(bytes, cursor.at));
    cursor.at += EXTRA_HEADER_BYTES + readUint16(bytes, cursor.at + 2);
  }
  return cursor.at === region.end ? ids : undefined;
};

// A name and whether its extra fields are whole and hold no Unicode copy of it.
type HeaderName = { name: string; plainExtras: boolean; end: number };

const headerName = (
  bytes: Uint8Array,
  at: number,
  lengthsAt: number,
  fixed: number,
): HeaderName => {
  const nameLength = readUint16(bytes, at + lengthsAt);
  const extraLength = readUint16(bytes, at + lengthsAt + 2);
  const nameAt = at + fixed;
  const extras = { start: nameAt + nameLength, end: nameAt + nameLength + extraLength };
  const ids = extraIds(bytes, extras);
  return {
    name: asciiOf(bytes, nameAt, nameLength),
    plainExtras: ids !== undefined && !ids.includes(UNICODE_PATH_FIELD),
    end: extras.end,
  };
};

const localName = (bytes: Uint8Array, at: number, region: Region): HeaderName | undefined => {
  if (at + LOCAL_FIXED_BYTES > region.end || readUint32(bytes, at) !== LOCAL_HEADER)
    return undefined;
  const read = headerName(bytes, at, 26, LOCAL_FIXED_BYTES);
  return read.end <= region.end ? read : undefined;
};

const centralNameAt = (
  bytes: Uint8Array,
  at: number,
  directory: Region,
): [ZipName, number] | undefined => {
  if (at + CENTRAL_FIXED_BYTES > directory.end || readUint32(bytes, at) !== CENTRAL_HEADER)
    return undefined;
  // Every file must start on the one disk, or its local offset means something else.
  if (readUint16(bytes, at + 34) !== 0) return undefined;
  const central = headerName(bytes, at, 28, CENTRAL_FIXED_BYTES);
  const next = central.end + readUint16(bytes, at + 32);
  const local = localName(bytes, readUint32(bytes, at + 42), { start: 0, end: directory.start });
  const name: ZipName = {
    central: central.name,
    local: local?.name,
    unicodeCopy: !central.plainExtras || local?.plainExtras !== true,
  };
  return [name, next];
};

// The directory a ZIP reader walks when the end record is the plain one-disk form, the directory
// ends exactly where the end record starts and the comment runs exactly to the end of the file.
const plainDirectory = (bytes: Uint8Array, end: number): [Region, number] | undefined => {
  const disks = [readUint16(bytes, end + 4), readUint16(bytes, end + 6)];
  const counts = [readUint16(bytes, end + 8), readUint16(bytes, end + 10)];
  const size = readUint32(bytes, end + 12);
  const start = readUint32(bytes, end + 16);
  const commentEnd = end + END_RECORD_BYTES + readUint16(bytes, end + 20);
  const plain =
    disks.every((disk) => disk === 0) &&
    counts[0] === counts[1] &&
    counts[1] !== MAX_16 &&
    start + size === end &&
    commentEnd === bytes.length;
  return plain ? [{ start, end }, counts[1] ?? 0] : undefined;
};

// Every name the ZIP stores, walking the directory exactly to its end so no reader can find a
// header this did not; undefined for any layout outside that one plain form.
export const zipNames = (bytes: Uint8Array): ZipName[] | undefined => {
  const end = endRecordAt(bytes);
  const found = end === undefined ? undefined : plainDirectory(bytes, end);
  if (found === undefined) return undefined;
  const [directory, count] = found;
  const names: ZipName[] = [];
  const cursor = { at: directory.start };
  while (names.length < count) {
    const read = centralNameAt(bytes, cursor.at, directory);
    if (read === undefined) return undefined;
    names.push(read[0]);
    cursor.at = read[1];
  }
  return cursor.at === directory.end ? names : undefined;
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
  const storedSet = new Set(centrals);
  const sameSet =
    keys.length === centrals.length &&
    new Set(keys).size === keys.length &&
    keys.every((key) => storedSet.has(key));
  return sameSet && new Set(centrals.map(folded)).size === centrals.length;
};
