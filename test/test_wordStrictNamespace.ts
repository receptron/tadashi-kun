import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { dropsStoryText, readStory } from "../src/core/wordReadPlaces.js";
import { readWordTree } from "../src/node/wordParts.js";

// Word's strict format writes every attribute in its own namespace; mammoth reads both the same.
const STRICT = "http://purl.oclc.org/ooxml/wordprocessingml/main";
const run = (text: string): string => `<s:r><s:t>${text}</s:t></s:r>`;
const document = (body: string): string =>
  `<s:document xmlns:s="${STRICT}"><s:body>${body}</s:body></s:document>`;
const footnotes = (entries: string): string =>
  `<s:footnotes xmlns:s="${STRICT}">${entries}</s:footnotes>`;
const footnote = (attributes: string, text: string): string =>
  `<s:footnote ${attributes}><s:p>${run(text)}</s:p></s:footnote>`;
const cell = (merge: string, text: string): string =>
  `<s:tc><s:tcPr><s:vMerge s:val="${merge}"/></s:tcPr><s:p>${run(text)}</s:p></s:tc>`;
const drops = async (xml: string, role: "document" | "footnotes"): Promise<boolean> =>
  dropsStoryText(await readWordTree(xml), role);

describe("the strict Word namespace on the attributes that decide what is read", () => {
  it("reads a separator's type, skipping its text, and keeps a normal note", async () => {
    const separator = footnotes(footnote('s:type="separator" s:id="0"', "隠れた第2条"));
    const normal = footnotes(footnote('s:type="normal" s:id="1"', "注。"));
    assert.deepEqual(
      [await drops(separator, "footnotes"), await drops(normal, "footnotes")],
      [true, false],
    );
  });
  it("reads a merge's value, so a cell that starts a new merge keeps its text", async () => {
    const rows = `<s:tr>${cell("restart", "第1条 前。")}</s:tr><s:tr>${cell("restart", "第2条 次。")}</s:tr>`;
    assert.equal(await drops(document(`<s:tbl>${rows}</s:tbl>`), "document"), false);
  });
  it("reads a reference's number and a note's number", async () => {
    const body = `<s:p>${run("第1条 前。")}<s:r><s:footnoteReference s:id="1"/></s:r></s:p>`;
    const documentReading = readStory(await readWordTree(document(body)), "document");
    const notesReading = readStory(
      await readWordTree(footnotes(footnote('s:id="1"', "注。"))),
      "footnotes",
    );
    assert.deepEqual(documentReading.references, ["footnote:1"]);
    assert.deepEqual(
      notesReading.notes.map((note) => note.key),
      ["footnote:1"],
    );
  });
  it("refuses two notes with the same number, and passes two with different numbers", async () => {
    const same = footnotes(footnote('s:id="1"', "一。") + footnote('s:id="1"', "二。"));
    const different = footnotes(footnote('s:id="1"', "一。") + footnote('s:id="2"', "二。"));
    assert.deepEqual(
      [await drops(same, "footnotes"), await drops(different, "footnotes")],
      [true, false],
    );
  });
});
