import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { droppedElements, droppedElementsMessage } from "../src/core/wordMessages.js";
import { unreadShapeText } from "../src/core/wordShapes.js";
import { readDocument } from "../src/node/readDocument.js";
import { readWordTree } from "../src/node/wordParts.js";
import { inFolder, MAIN, refusesWith, wordWith } from "./wordFiles.js";

const VML = "urn:schemas-microsoft-com:vml";
const part = (body: string): string =>
  `<w:document xmlns:w="${MAIN}"><w:body>${body}</w:body></w:document>`;
const detailOf = async (body: string): Promise<string | null> =>
  unreadShapeText(await readWordTree(part(body)));

// An old-style shape as Word writes it beside a text box, with its outline and line.
const SHAPE_DETAILS =
  '<v:path o:connecttype="rect" xmlns:o="urn:schemas-microsoft-com:office:office"/><v:stroke joinstyle="miter"/><v:fill on="f"/><v:formulas><v:f eqn="sum #0 0 10800"/> <v:f eqn="prod #0 2 1"/></v:formulas>';
const shapeWith = (details: string, prefix = "v"): string =>
  `<w:p><w:r><w:pict><${prefix}:shape xmlns:${prefix}="${VML}" style="width:100pt">${details}<${prefix}:textbox><w:txbxContent><w:p><w:r><w:t>箱の中</w:t></w:r></w:p></w:txbxContent></${prefix}:textbox></${prefix}:shape></w:pict></w:r></w:p>`;

describe("unreadShapeText", () => {
  it("passes the outline, line, fill and formulas Word writes, whatever the prefix", async () => {
    assert.equal(await detailOf(shapeWith(SHAPE_DETAILS)), null);
    assert.equal(await detailOf(shapeWith(SHAPE_DETAILS.replaceAll("v:", "x:"), "x")), null);
    assert.equal(await detailOf("<w:p/>"), null);
  });

  it("names a detail that holds text or any element but a formula", async () => {
    const cases: [string, string][] = [
      ["<v:path>文字</v:path>", "v:path"],
      ["<v:stroke><w:t>文字</w:t></v:stroke>", "v:stroke"],
      ["<v:fill><v:textbox/></v:fill>", "v:fill"],
      ["<v:formulas><v:f>文字</v:f></v:formulas>", "v:formulas"],
      ["<v:formulas><v:g/></v:formulas>", "v:formulas"],
      ['<v:formulas><x:f xmlns:x="urn:example"/></v:formulas>', "v:formulas"],
      ["<v:path><v:f/></v:path>", "v:path"],
      ["<v:formulas><v:f><v:f/></v:f></v:formulas>", "v:formulas"],
      ["<v:fill><v:path/></v:fill>", "v:fill"],
    ];
    await Promise.all(
      cases.map(async ([details, name]) =>
        assert.equal(await detailOf(shapeWith(details)), name, details),
      ),
    );
  });

  it("leaves elements of the same names in other namespaces to mammoth's warning", async () => {
    const other = '<p:path xmlns:p="urn:example">文字</p:path>';
    assert.equal(await detailOf(shapeWith(other)), null);
  });
});

describe("unreadShapeText on text mammoth skips without a warning", () => {
  const MARKUP = "http://schemas.openxmlformats.org/markup-compatibility/2006";
  const drawingText = (namespace: string, text: string): string =>
    `<w:p><w:r><w:drawing><a:graphic xmlns:a="${namespace}"><a:graphicData><a:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></a:txBody></a:graphicData></a:graphic></w:drawing></w:r></w:p>`;

  it("names WordArt in a shape type or a shape, and drawing text in either namespace", async () => {
    const cases: [string, string][] = [
      [
        `<w:p><w:r><w:pict><v:shapetype xmlns:v="${VML}" id="s"><v:textpath on="t" string="禁止"/></v:shapetype></w:pict></w:r></w:p>`,
        "v:textpath",
      ],
      [shapeWith('<v:path textpathok="t"/><v:textpath on="t"/>'), "v:textpath"],
      [drawingText("http://schemas.openxmlformats.org/drawingml/2006/main", "禁止"), "a:t"],
      [drawingText("http://purl.oclc.org/ooxml/drawingml/main", "禁止"), "a:t"],
      [
        `<w:p><w:r><mc:AlternateContent xmlns:mc="${MARKUP}"><mc:Choice Requires="a">${drawingText("http://schemas.openxmlformats.org/drawingml/2006/main", "禁止")}</mc:Choice><mc:Fallback/></mc:AlternateContent></w:r></w:p>`,
        "a:t",
      ],
    ];
    await Promise.all(
      cases.map(async ([body, name]) => assert.equal(await detailOf(body), name, body)),
    );
  });

  it("passes blank drawing text and a t element of another namespace", async () => {
    assert.equal(
      await detailOf(drawingText("http://schemas.openxmlformats.org/drawingml/2006/main", " ")),
      null,
    );
    assert.equal(await detailOf(drawingText("urn:example", "文字")), null);
  });

  it("passes a textpath of another namespace and drawing text outside a t element", async () => {
    const otherArt =
      '<w:p><w:r><w:pict><x:textpath xmlns:x="urn:example" string="文字"/></w:pict></w:r></w:p>';
    assert.equal(await detailOf(otherArt), null);
    const loose = drawingText("http://schemas.openxmlformats.org/drawingml/2006/main", "").replace(
      "<a:r><a:t></a:t></a:r>",
      "<a:fld>文字</a:fld>",
    );
    assert.equal(await detailOf(loose), null);
  });
});

describe("droppedElements on shape details", () => {
  const ignored = (name: string) => ({
    type: "warning",
    message: `An unrecognised element was ignored: ${name}`,
  });

  it("drops the outline, line, fill and formulas from the warnings but keeps the rest", () => {
    const names = ["v:path", "v:stroke", "v:fill", "v:formulas", "v:textpath", "v:oval", "w:ruby"];
    assert.deepEqual(droppedElements(names.map(ignored)), ["v:textpath", "v:oval", "w:ruby"]);
  });

  it("still refuses a warning whose name only starts with a detail's name", () => {
    const names = ["v:path\u1680x", "v:stroke x", "v:fills"];
    assert.deepEqual(droppedElements(names.map(ignored)), ["v:path", "v:stroke", "v:fills"]);
  });
});

describe("readDocument on old-style shapes", () => {
  it("reads a text box whose shape carries an outline, a line, a fill and formulas", async () => {
    await inFolder(async (folder) => {
      const reading = await readDocument(await wordWith(folder, shapeWith(SHAPE_DETAILS)));
      assert.match(reading.text, /箱の中/);
    });
  });

  it("refuses a filled detail in every part mammoth reads, whatever the spelling", async () => {
    const spellings = [
      shapeWith("<x:path>文字</x:path>", "x"),
      `<w:p><w:r><w:pict><shape xmlns="${VML}"><stroke><w:t>文字</w:t></stroke></shape></w:pict></w:r></w:p>`,
    ];
    const stories = (body: string): [string, Record<string, string>][] => [
      [
        "<w:p/>",
        {
          "word/footnotes.xml": `<w:footnotes xmlns:w="${MAIN}"><w:footnote w:id="1">${body}</w:footnote></w:footnotes>`,
        },
      ],
      [
        "<w:p/>",
        {
          "word/endnotes.xml": `<w:endnotes xmlns:w="${MAIN}"><w:endnote w:id="1">${body}</w:endnote></w:endnotes>`,
        },
      ],
      [
        "<w:p/>",
        {
          "word/comments.xml": `<w:comments xmlns:w="${MAIN}"><w:comment w:id="0">${body}</w:comment></w:comments>`,
        },
      ],
      [body, {}],
    ];
    await inFolder(async (folder) => {
      const files = await Promise.all(
        spellings.flatMap(stories).map(([body, parts]) => wordWith(folder, body, parts)),
      );
      await Promise.all(
        files.map((file) => assert.rejects(readDocument(file), refusesWith("読めない部分"), file)),
      );
    });
  });

  it("refuses a detail that holds text, and WordArt text mammoth drops", async () => {
    await inFolder(async (folder) => {
      const filled = await wordWith(folder, shapeWith("<v:path>文字</v:path>"));
      await assert.rejects(readDocument(filled), refusesWith(droppedElementsMessage(["v:path"])));
      const wordArt = shapeWith('<v:textpath string="ワードアート"/>');
      const art = await wordWith(folder, wordArt);
      await assert.rejects(readDocument(art), refusesWith(droppedElementsMessage(["v:textpath"])));
    });
  });
});

describe("readDocument on text mammoth skips without a warning", () => {
  it("refuses WordArt and drawing text mammoth skips beside a shape it reads", async () => {
    const shapeType = `<w:p><w:r><w:t>出張可</w:t><w:pict><v:shapetype xmlns:v="${VML}" id="s"><v:textpath on="t" string="出張は禁止"/></v:shapetype><v:shape xmlns:v="${VML}" type="#s"><v:path textpathok="t"/></v:shape></w:pict></w:r></w:p>`;
    const choice = `<w:p><w:r><w:t>出張可</w:t><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="a"><w:drawing><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData><a:txBody><a:p><a:r><a:t>出張は禁止</a:t></a:r></a:p></a:txBody></a:graphicData></a:graphic></w:drawing></mc:Choice><mc:Fallback><w:pict><v:shape xmlns:v="${VML}"><v:path/></v:shape></w:pict></mc:Fallback></mc:AlternateContent></w:r></w:p>`;
    await inFolder(async (folder) => {
      const files = await Promise.all([shapeType, choice].map((body) => wordWith(folder, body)));
      await Promise.all(
        files.map((file) => assert.rejects(readDocument(file), refusesWith("読めない部分"))),
      );
    });
  });
});
