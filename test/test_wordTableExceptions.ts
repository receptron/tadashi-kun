import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { droppedElements } from "../src/core/wordMessages.js";
import {
  hasUnreadTableException,
  TABLE_EXCEPTION_MESSAGE,
  TABLE_EXCEPTION_WARNING,
} from "../src/core/wordTableExceptions.js";
import { readDocumentText } from "../src/node/readDocument.js";
import { readWordTree } from "../src/node/wordParts.js";
import { inFolder, MAIN, refusesWith, wordWith } from "./wordFiles.js";

const STRICT = "http://purl.oclc.org/ooxml/wordprocessingml/main";
const MARGINS =
  '<w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/></w:tblCellMar>';
const EVERY_SETTING = [
  '<w:tblW w:w="0" w:type="auto"/>',
  '<w:jc w:val="center"/>',
  '<w:tblCellSpacing w:w="0" w:type="dxa"/>',
  '<w:tblInd w:w="0" w:type="dxa"/>',
  `<w:tblBorders>${["top", "left", "start", "bottom", "right", "end", "insideH", "insideV"].map((side) => `<w:${side} w:val="single"/>`).join("")}</w:tblBorders>`,
  '<w:shd w:val="clear" w:fill="auto"/>',
  '<w:tblLayout w:type="fixed"/>',
  `<w:tblCellMar>${["top", "left", "start", "bottom", "right", "end"].map((side) => `<w:${side} w:w="0" w:type="dxa"/>`).join("")}</w:tblCellMar>`,
  '<w:tblLook w:val="04A0"/>',
  `<w:tblPrExChange w:id="1" w:author="a" w:date="2020-01-01T00:00:00Z"><w:tblPrEx>${MARGINS}</w:tblPrEx></w:tblPrExChange>`,
].join("");

const row = (exception: string, text = "第1条 出張は認める"): string =>
  `<w:tr>${exception}<w:tc><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc></w:tr>`;
const table = (exception: string): string =>
  `<w:tbl><w:tblGrid><w:gridCol w:w="100"/></w:tblGrid>${row("")}${row(exception, "第2条 日当は出す")}</w:tbl>`;
const part = (body: string, namespace = MAIN): string =>
  `<w:document xmlns:w="${namespace}"><w:body>${body}</w:body></w:document>`;
const unreadIn = async (body: string, namespace = MAIN): Promise<boolean> =>
  hasUnreadTableException(await readWordTree(part(body, namespace)));
const exception = (inside: string): string => `<w:tblPrEx>${inside}</w:tblPrEx>`;

describe("hasUnreadTableException", () => {
  it("passes a row's exceptions that hold only the settings the standard lists", async () => {
    const bodies = [MARGINS, EVERY_SETTING, "", " \n "].map((inside) => table(exception(inside)));
    const found = await Promise.all(bodies.map((body) => unreadIn(body)));
    assert.deepEqual(found, [false, false, false, false]);
    assert.equal(await unreadIn(table(exception(MARGINS)), STRICT), false);
    const nested = "<w:tblPrExChange><w:tblPrEx><w:tblStyle/></w:tblPrEx></w:tblPrExChange>";
    const strictRefused = await Promise.all(
      ["<w:tblStyle/>", nested, "字"].map((inside) => unreadIn(table(exception(inside)), STRICT)),
    );
    assert.deepEqual(strictRefused, [true, true, true]);
  });

  it("refuses text, an unlisted setting, or another namespace's element in them", async () => {
    const insides = [
      "<w:r><w:t>隠れた第3条</w:t></w:r>",
      "隠れた第3条",
      '<w:tblStyle w:val="a"/>',
      '<w:tblCellMar><w:insideH w:val="single"/></w:tblCellMar>',
      '<w:tblBorders><w:top w:val="single"><w:t>隠れた第3条</w:t></w:top></w:tblBorders>',
      "<w:tblPrExChange><w:tblW/></w:tblPrExChange>",
      '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"/>',
      '<x:note xmlns:x="urn:example"/>',
      '<x:tblW xmlns:x="urn:example"/>',
      '<w:tblCellMar><x:top xmlns:x="urn:example"/></w:tblCellMar>',
      '<w:shd w:val="clear"><w:r/></w:shd>',
      '<w:tblBorders><w:top w:val="single"><w:color/></w:top></w:tblBorders>',
    ];
    const found = await Promise.all(insides.map((inside) => unreadIn(table(exception(inside)))));
    assert.deepEqual(
      found,
      insides.map(() => true),
    );
  });

  it("looks only inside them, and only at Word's own element of that name", async () => {
    assert.equal(await unreadIn(table("")), false);
    const other = '<x:tblPrEx xmlns:x="urn:example"><w:r><w:t>字</w:t></w:r></x:tblPrEx>';
    assert.equal(await unreadIn(table(other)), false);
    const after = `${table(exception(MARGINS))}<w:p><w:r><w:t>第3条</w:t></w:r></w:p>`;
    assert.equal(await unreadIn(after), false);
  });
});

describe("droppedElements on a row's exceptions", () => {
  it("leaves out mammoth's warning on them but not on the elements around them", () => {
    const warnings = [TABLE_EXCEPTION_WARNING, "An unrecognised element was ignored: w:tblPrExx"];
    assert.deepEqual(droppedElements(warnings.map((message) => ({ type: "warning", message }))), [
      "w:tblPrExx",
    ]);
  });
});

describe("readDocumentText on a table with a row's exceptions", () => {
  it("reads every row of the table when they hold only settings", () =>
    inFolder(async (folder) => {
      const text = await readDocumentText(await wordWith(folder, table(exception(EVERY_SETTING))));
      assert.equal(text, "第1条 出張は認める\n第2条 日当は出す");
    }));

  it("refuses, naming the table, when they hold anything else", () =>
    inFolder(async (folder) => {
      const body = table(exception("<w:r><w:t>隠れた第3条</w:t></w:r>"));
      await assert.rejects(
        readDocumentText(await wordWith(folder, body)),
        refusesWith(TABLE_EXCEPTION_MESSAGE),
      );
    }));
});
