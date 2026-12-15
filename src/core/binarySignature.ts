const PDF_SIGNATURE = [0x25, 0x50, 0x44, 0x46, 0x2d];
const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04];
const OLE_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0];
const NUL = 0;

const startsWith = (bytes: Uint8Array, signature: readonly number[]): boolean =>
  signature.every((byte, index) => bytes[index] === byte);

// A PDF or Word file given a .txt name still decodes as Shift_JIS; its first bytes say what it is.
export const binaryKind = (bytes: Uint8Array): string | null => {
  if (startsWith(bytes, PDF_SIGNATURE)) return "PDF";
  if (startsWith(bytes, ZIP_SIGNATURE)) return "Word や Excel など、圧縮された形式";
  if (startsWith(bytes, OLE_SIGNATURE)) return "古い形式の Word や Excel";
  return bytes.includes(NUL) ? "文字ではないデータ" : null;
};

export const binaryKindMessage = (file: string, kind: string): string =>
  `文字のファイルとして読めません: ${file}（中身は ${kind} のファイルのようです。拡張子を中身に合わせて付け直してください）`;
