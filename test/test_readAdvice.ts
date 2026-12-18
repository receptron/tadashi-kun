import assert from "node:assert/strict";
import { mkdtemp, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { MAX_DOCUMENT_BYTES, readDocumentText } from "../src/node/readDocument.js";
import { fixturePath } from "./helpers.js";

const LIBRARY_ADVICE =
  "。ファイル名の末尾（.pdf・.docx）が中身の形式と合っているかを確かめてください。合っているときは、元のアプリで開いて保存し直すと読めることがあります";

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
          new RegExp(`PDF のファイルとして読めません: .+${LIBRARY_ADVICE}$`),
        ],
        [
          "broken.docx",
          "これは Word ではない",
          new RegExp(`Word のファイルとして読めません: .+${LIBRARY_ADVICE}$`),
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

describe("a document whose problem is already explained", () => {
  it("keeps only the reader's own advice", async () => {
    const cases: [string, RegExp][] = [
      [
        "入力欄.pdf",
        /入力欄を確定した（平らにした）PDF にするか、テキストで保存し直してください）$/,
      ],
      ["隠し文字.docx", /隠し文字を消すか、PDF かテキストで保存し直してください）$/],
    ];
    for (const [name, expected] of cases) {
      const reading = readDocumentText(fixturePath(name));
      await assert.rejects(reading, expected, name);
    }
  });
});
