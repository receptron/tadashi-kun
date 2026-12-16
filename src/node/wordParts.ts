import { _findPartPaths } from "mammoth/lib/docx/docx-reader.js";
import { readString } from "mammoth/lib/xml/reader.js";
import { openArrayBuffer } from "mammoth/lib/zipfile.js";
import type JSZip from "jszip";
import { z } from "zod";
import { hasLongNamespace } from "../core/xmlNamespaces.js";

const partPathsSchema = z.object({
  mainDocument: z.string(),
  comments: z.string(),
  endnotes: z.string(),
  footnotes: z.string(),
  styles: z.string(),
});

export type WordPartPaths = z.infer<typeof partPathsSchema>;

// The body, notes, comments and styles can live anywhere the relationships point; asking
// mammoth where it will read them keeps every check on the parts it actually converts.
export const wordPartPaths = async (bytes: Uint8Array): Promise<WordPartPaths> =>
  partPathsSchema.parse(await _findPartPaths(await openArrayBuffer(bytes)));

// Each part, text or media, is held whole by mammoth; one that unpacks past this is refused.
export const MAX_PART_MEBIBYTES = 64;
const MAX_PART_BYTES = MAX_PART_MEBIBYTES * 1024 * 1024;

export const PART_TOO_LARGE_MESSAGE = `Word ファイルの中に、展開すると ${MAX_PART_MEBIBYTES} MiB を超えるデータ（文章・画像・添付ファイルなど）があり、読めません。画像や添付ファイルを小さくするか、必要な文章だけを別のファイルに保存してください`;

// Read in pieces so an oversized part is refused before it is held whole.
const readCapped = (entry: JSZip.JSZipObject, maxBytes: number, keep: boolean): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const read = { bytes: 0 };
    const stream = entry.nodeStream("nodebuffer");
    stream.on("data", (chunk: Buffer | string) => {
      const piece = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      read.bytes += piece.length;
      if (read.bytes > maxBytes) {
        stream.pause();
        reject(new Error(PART_TOO_LARGE_MESSAGE));
      } else if (keep) chunks.push(piece);
    });
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
  });

export const readWordPart = async (
  entry: JSZip.JSZipObject,
  maxBytes = MAX_PART_BYTES,
): Promise<string> => (await readCapped(entry, maxBytes, true)).toString("utf8");

export const LONG_NAMESPACE_MESSAGE =
  "Word ファイルの中に、長すぎる名前空間の宣言があって読めません。Word で開いて保存し直してから使ってください";

// mammoth unpacks every part it opens whole, relationships and numbering included, and expands
// every name in an XML part with its namespace; both are checked before mammoth opens any. A part
// reached through a relationship can have any name, so every part is checked, not only *.xml.
const refuseHeavyPart = async (entry: JSZip.JSZipObject, maxBytes: number): Promise<void> => {
  const bytes = await readCapped(entry, maxBytes, true);
  if (hasLongNamespace(bytes.toString("utf8"))) throw new Error(LONG_NAMESPACE_MESSAGE);
};

export const refuseHeavyParts = (zip: JSZip, maxBytes = MAX_PART_BYTES): Promise<void> =>
  Object.values(zip.files)
    .filter((entry) => !entry.dir)
    .reduce<Promise<void>>(async (earlier, entry) => {
      await earlier;
      await refuseHeavyPart(entry, maxBytes);
    }, Promise.resolve());

// mammoth's own reader, with no names mapped: the checks see the same elements, attributes and
// text mammoth converts (CDATA dropped, entities resolved), named {namespace}local.
export const readWordTree = async (xml: string): Promise<unknown> => {
  const tree = await readString(xml.replace(/^\uFEFF/, ""), {});
  if (tree instanceof Error) throw tree;
  return tree;
};
