import assert from "node:assert/strict";
import { mkdtemp, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { MAX_DOCUMENT_BYTES, readDocumentText } from "../src/node/readDocument.js";
import { fixturePath } from "./helpers.js";

const SAVE_AGAIN = "。元のアプリで開いて、同じ形式のまま保存し直してから使ってください";

const inFolder = async (body: (folder: string) => Promise<void>): Promise<void> => {
  const folder = await mkdtemp(path.join(tmpdir(), "tadashi-advice-"));
  try {
    await body(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
};

describe("unreadable documents say what to do next", () => {
  it("names how to save the file again for each kind of problem", () =>
    inFolder(async (folder) => {
      const cases: [string, Uint8Array | string, RegExp][] = [
        [
          "binary.txt",
          Uint8Array.from([0xff, 0xff, 0xff]),
          /（UTF-8 でも Shift_JIS でもありません）。UTF-8 のテキストとして保存し直してから使ってください$/,
        ],
        [
          "broken.pdf",
          "これは PDF ではない",
          new RegExp(`PDF のファイルとして読めません: .+${SAVE_AGAIN}`),
        ],
        [
          "broken.docx",
          "これは Word ではない",
          new RegExp(`Word のファイルとして読めません: .+${SAVE_AGAIN}`),
        ],
      ];
      for (const [name, data, expected] of cases) {
        await writeFile(path.join(folder, name), data);
        await assert.rejects(readDocumentText(path.join(folder, name)), expected, name);
      }
    }));

  it("says to keep only the needed part of a file that is too large", () =>
    inFolder(async (folder) => {
      const oversized = path.join(folder, "big.txt");
      await writeFile(oversized, "");
      await truncate(oversized, MAX_DOCUMENT_BYTES + 1);
      await assert.rejects(
        readDocumentText(oversized),
        /大きすぎます.*。必要な部分だけを別のファイルに保存してから使ってください$/,
      );
    }));

  it("says to save a PDF of pictures in a form whose text can be copied", async () => {
    await assert.rejects(
      readDocumentText(fixturePath("白紙.pdf")),
      /画像だけの PDF かもしれません）。文字を選んで写せる形（テキストなど）で保存し直してから使ってください$/,
    );
  });
});
