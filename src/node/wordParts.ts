import { _findPartPaths } from "mammoth/lib/docx/docx-reader.js";
import { openArrayBuffer } from "mammoth/lib/zipfile.js";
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
