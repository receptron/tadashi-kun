import { _findPartPaths } from "mammoth/lib/docx/docx-reader.js";
import { readString } from "mammoth/lib/xml/reader.js";
import { openArrayBuffer } from "mammoth/lib/zipfile.js";
import type JSZip from "jszip";
import { z } from "zod";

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

export const readWordPart = (entry: JSZip.JSZipObject): Promise<string> => entry.async("string");

// mammoth's own reader, with no names mapped: the checks see the same elements, attributes and
// text mammoth converts (CDATA dropped, entities resolved), named {namespace}local.
export const readWordTree = async (xml: string): Promise<unknown> => {
  const tree = await readString(xml.replace(/^\uFEFF/, ""), {});
  if (tree instanceof Error) throw tree;
  return tree;
};
