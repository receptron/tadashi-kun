import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { scanCheckboxes, type CheckboxScanResult } from "../src/core/wordCheckboxes.js";
import { LONG_FIELD_MESSAGE } from "../src/core/wordMessages.js";
import { readWordTree } from "../src/node/wordParts.js";

const MAIN = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const scanXml = async (xml: string): Promise<CheckboxScanResult> =>
  scanCheckboxes(await readWordTree(xml));
const part = (body: string): string =>
  `<w:document xmlns:w="${MAIN}"><w:body><w:p>${body}</w:p></w:body></w:document>`;
const begin = (): string => '<w:r><w:fldChar w:fldCharType="begin"/></w:r>';
const end = (): string => '<w:r><w:fldChar w:fldCharType="end"/></w:r>';
const instruction = (text: string): string => `<w:r><w:instrText>${text}</w:instrText></w:r>`;

describe("scanCheckboxes on instructions mammoth reads slowly", () => {
  it("refuses an instruction too long, or with too long a run of spaces, however it is split", async () => {
    const withInstruction = (pieces: string[]): string =>
      part([begin(), ...pieces.map(instruction), end()].join(""));
    const spaces = (count: number): string => " ".repeat(count);
    const refused = [
      [` PAGE${spaces(2048)}`],
      [" PAGE", spaces(65)],
      [" PAGE", spaces(40), spaces(25), "X"],
      [`${spaces(30)}`, `${spaces(35)}PAGE`],
      [`PA${spaces(65)}GE`],
      ["x".repeat(2049)],
      [`PAGE${spaces(40)}`, `${spaces(25)}X`],
      [`A${"\t".repeat(65)}B`],
      [`A${"\u3000".repeat(65)}B`],
      ["x".repeat(1024), "x".repeat(1025)],
    ];
    const passed = [
      [` PAGE${spaces(64)}`],
      [" PAGE", spaces(32), spaces(32), "X", spaces(64)],
      ["x".repeat(2048)],
    ];
    const check = async (pieces: string[], expected: string | null) =>
      assert.equal(
        (await scanXml(withInstruction(pieces))).problem,
        expected,
        JSON.stringify(pieces),
      );
    await Promise.all([
      ...refused.map((pieces) => check(pieces, LONG_FIELD_MESSAGE)),
      ...passed.map((pieces) => check(pieces, null)),
    ]);
  });
});

describe("scanCheckboxes on space runs across fields", () => {
  it("counts a run of spaces within one field's instruction only", async () => {
    const spaces = " ".repeat(64);
    const fields = [
      begin(),
      instruction(`PAGE${spaces}`),
      end(),
      begin(),
      instruction(`${spaces}PAGE`),
      end(),
    ];
    assert.equal((await scanXml(part(fields.join("")))).problem, null);
  });
});
