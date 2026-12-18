import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { droppedElements } from "../src/core/wordMessages.js";
import { hasUnreadShapeText, SHAPE_TEXT_MESSAGE } from "../src/core/wordShapes.js";
import { readDocument } from "../src/node/readDocument.js";
import { readWordTree } from "../src/node/wordParts.js";
import { inFolder, MAIN, refusesWith, wordWith } from "./wordFiles.js";

const VML = "urn:schemas-microsoft-com:vml";
const MARKUP = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const DRAWING = "http://schemas.openxmlformats.org/drawingml/2006/main";
const PLACEMENT = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const SHAPES = "http://schemas.microsoft.com/office/word/2010/wordprocessingShape";
const MATH = "http://schemas.openxmlformats.org/officeDocument/2006/math";

const part = (body: string): string =>
  `<w:document xmlns:w="${MAIN}"><w:body>${body}</w:body></w:document>`;
const unreadIn = async (body: string): Promise<boolean> =>
  hasUnreadShapeText(await readWordTree(part(body)));
const run = (inside: string): string => `<w:p><w:r><w:t>出張可</w:t>${inside}</w:r></w:p>`;
const box = (text: string): string =>
  `<w:txbxContent><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:txbxContent>`;

// An old-style shape as Word writes it beside a text box, with its outline and line.
const SHAPE_DETAILS =
  '<v:path o:connecttype="rect" xmlns:o="urn:schemas-microsoft-com:office:office"/><v:stroke joinstyle="miter"/><v:fill on="f"/><v:formulas><v:f eqn="sum #0 0 10800"/> <v:f eqn="prod #0 2 1"/></v:formulas>';
const shapeWith = (details: string, prefix = "v"): string =>
  `<w:p><w:r><w:pict><${prefix}:shape xmlns:${prefix}="${VML}" style="width:100pt">${details}<${prefix}:textbox>${box("箱の中")}</${prefix}:textbox></${prefix}:shape></w:pict></w:r></w:p>`;
const drawing = (inside: string): string =>
  `<w:drawing><wp:anchor xmlns:wp="${PLACEMENT}"><wp:positionH relativeFrom="column"><wp:posOffset>12700</wp:posOffset></wp:positionH><a:graphic xmlns:a="${DRAWING}"><a:graphicData>${inside}</a:graphicData></a:graphic></wp:anchor></w:drawing>`;
const shapeBox = (text: string): string =>
  `<wps:wsp xmlns:wps="${SHAPES}"><wps:txbx>${box(text)}</wps:txbx></wps:wsp>`;
const alternate = (choice: string, fallback: string): string =>
  `<mc:AlternateContent xmlns:mc="${MARKUP}"><mc:Choice Requires="wps">${choice}</mc:Choice><mc:Fallback>${fallback}</mc:Fallback></mc:AlternateContent>`;
const vmlBox = (text: string): string =>
  `<w:pict><v:shape xmlns:v="${VML}"><v:path/><v:textbox>${box(text)}</v:textbox></v:shape></w:pict>`;

describe("hasUnreadShapeText on text mammoth reads", () => {
  it("passes a VML text box with the details Word writes, whatever the prefix", async () => {
    assert.equal(await unreadIn(shapeWith(SHAPE_DETAILS)), false);
    assert.equal(await unreadIn(shapeWith(SHAPE_DETAILS.replaceAll("v:", "x:"), "x")), false);
    assert.equal(await unreadIn("<w:p/>"), false);
  });

  it("passes a newer box compared with its fallback, and the drawing's placement values", async () => {
    const compared = run(alternate(drawing(shapeBox("禁止")), vmlBox("禁止")));
    assert.equal(await unreadIn(compared), false);
    assert.equal(await unreadIn(run(drawing("<a:t> </a:t>"))), false);
    const relative =
      '<wp14:sizeRelH xmlns:wp14="http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing" relativeFrom="margin"><wp14:pctWidth>0</wp14:pctWidth></wp14:sizeRelH>';
    assert.equal(await unreadIn(run(drawing(relative))), false);
    const strict = drawing("").replace(
      PLACEMENT,
      "http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing",
    );
    assert.equal(await unreadIn(run(strict)), false);
  });

  it("passes a VML box mammoth reaches from an embedded object or a drawing", async () => {
    const shape = `<v:shape xmlns:v="${VML}"><v:textbox>${box("箱の中")}</v:textbox></v:shape>`;
    assert.equal(await unreadIn(run(`<w:object>${shape}</w:object>`)), false);
    assert.equal(await unreadIn(run(`<w:drawing>${shape}</w:drawing>`)), false);
    assert.equal(await unreadIn(run(shape)), false);
  });

  it("passes a box in a grouped round rectangle and a plain rectangle", async () => {
    const grouped = `<w:pict><v:group xmlns:v="${VML}"><v:roundrect><v:path/><v:textbox>${box("箱の中")}</v:textbox></v:roundrect></v:group></w:pict>`;
    const plain = `<w:pict><v:rect xmlns:v="${VML}"><v:textbox>${box("箱の中")}</v:textbox></v:rect></w:pict>`;
    assert.equal(await unreadIn(run(grouped)), false);
    assert.equal(await unreadIn(run(plain)), false);
  });

  it("passes a textpath of another namespace, which holds its words only in an attribute", async () => {
    const other = '<w:pict><x:textpath xmlns:x="urn:example" string="文字"/></w:pict>';
    assert.equal(await unreadIn(run(other)), false);
  });
});

describe("hasUnreadShapeText on a drawing's position", () => {
  it("refuses words where the position numbers go, but not the numbers", async () => {
    const placed = (value: string): string =>
      run(
        alternate(drawing(shapeBox("箱の中")).replace(">12700<", `>${value}<`), vmlBox("箱の中")),
      );
    assert.equal(await unreadIn(placed("隠れた第2条")), true);
    assert.equal(await unreadIn(placed("-635")), false);
  });
});

describe("hasUnreadShapeText on text mammoth drops", () => {
  // Deliberately strict: text in a shape counts only inside a box mammoth reads.
  it("refuses text and Word content in a shape's details", async () => {
    const details = [
      "<v:path>文字</v:path>",
      "<v:stroke><w:t>文字</w:t></v:stroke>",
      `<v:fill><v:textbox>${box("文字")}</v:textbox></v:fill>`,
      "<v:formulas><v:f>文字</v:f></v:formulas>",
      "<v:shadow><w:r/></v:shadow>",
      "文字",
    ];
    await Promise.all(
      details.map(async (inside) => assert.equal(await unreadIn(shapeWith(inside)), true, inside)),
    );
  });

  it("refuses WordArt, drawing text, equations and boxes mammoth does not reach", async () => {
    const bodies = [
      run(
        `<w:pict><v:shapetype xmlns:v="${VML}"><v:textpath string="禁止"/></v:shapetype></w:pict>`,
      ),
      run(`<w:pict><v:shape xmlns:v="${VML}"><v:path/><v:textpath on="t"/></v:shape></w:pict>`),
      run(
        `<w:pict><v:shapetype xmlns:v="${VML}"><v:textbox>${box("禁止")}</v:textbox></v:shapetype></w:pict>`,
      ),
      run(drawing(shapeBox("禁止"))),
      run(`<v:shapetype xmlns:v="${VML}"><v:textbox>${box("禁止")}</v:textbox></v:shapetype>`),
      run(
        alternate(
          drawing(
            `<wps:wsp xmlns:wps="${SHAPES}"><wps:bodyPr>${box("禁止")}</wps:bodyPr></wps:wsp>`,
          ),
          vmlBox("禁止"),
        ),
      ),
      run(
        alternate(drawing(`<x:txbx xmlns:x="urn:example">${box("禁止")}</x:txbx>`), vmlBox("禁止")),
      ),
      run(
        alternate(
          drawing("<a:txBody><a:p><a:r><a:t>禁止</a:t></a:r></a:p></a:txBody>"),
          vmlBox(""),
        ),
      ),
      run(alternate(drawing('<a:t><x xmlns="urn:example">禁止</x></a:t>'), vmlBox(""))),
      run(
        alternate(
          drawing(`<m:oMath xmlns:m="${MATH}"><m:r><m:t>≦100</m:t></m:r></m:oMath>`),
          vmlBox(""),
        ),
      ),
      run(
        '<w:drawing><a:t xmlns:a="http://purl.oclc.org/ooxml/drawingml/main">禁止</a:t></w:drawing>',
      ),
      run(`<w:pict><v:shape xmlns:v="${VML}"><v:textbox>文字</v:textbox></v:shape></w:pict>`),
      run('<w:pict><x:t xmlns:x="urn:example">文字</x:t></w:pict>'),
      run('<w:object><x:t xmlns:x="urn:example">文字</x:t></w:object>'),
    ];
    await Promise.all(bodies.map(async (body) => assert.equal(await unreadIn(body), true, body)));
  });
});

describe("hasUnreadShapeText on a Choice outside alternate content", () => {
  it("refuses a box in a Choice that no fallback is compared with, or in a fallback", async () => {
    const bodies = [
      run(alternate("", drawing(shapeBox("禁止")))),
      run(
        `<w:pict><v:shape xmlns:v="${VML}"><v:path><x:AlternateContent xmlns:x="urn:other"><x:Choice>${shapeBox("禁止")}</x:Choice></x:AlternateContent></v:path></v:shape></w:pict>`,
      ),
      run(
        `<w:pict><v:shape xmlns:v="${VML}"><v:path><mc:AlternateContent xmlns:mc="${MARKUP}"><x:Choice xmlns:x="urn:other">${shapeBox("禁止")}</x:Choice></mc:AlternateContent></v:path></v:shape></w:pict>`,
      ),
      run(
        `<w:pict><v:shape xmlns:v="${VML}"><v:path><x:AlternateContent xmlns:x="urn:other"><mc:Choice xmlns:mc="${MARKUP}" Requires="wps">${shapeBox("禁止")}</mc:Choice></x:AlternateContent></v:path></v:shape></w:pict>`,
      ),
      run(
        `<v:path xmlns:v="${VML}"><v:shape><v:textbox>${box("禁止")}</v:textbox></v:shape></v:path>`,
      ),
      run(
        `<w:pict><v:shape xmlns:v="${VML}"><v:textbox><v:path><w:r><w:t>禁止</w:t></w:r></v:path></v:textbox></v:shape></w:pict>`,
      ),
      run(
        `<w:pict><v:shape xmlns:v="${VML}"><v:path><mc:Choice xmlns:mc="${MARKUP}" Requires="wps">${shapeBox("禁止")}</mc:Choice></v:path></v:shape></w:pict>`,
      ),
      run(
        `<mc:Choice xmlns:mc="${MARKUP}" Requires="wps">${drawing(shapeBox("禁止"))}</mc:Choice>`,
      ),
    ];
    await Promise.all(bodies.map(async (body) => assert.equal(await unreadIn(body), true, body)));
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

  it("refuses unread shape text in every part mammoth reads, whatever the spelling", async () => {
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
        files.map((file) =>
          assert.rejects(readDocument(file), refusesWith(SHAPE_TEXT_MESSAGE), file),
        ),
      );
    });
  });
});

describe("readDocument on text mammoth skips beside a shape it reads", () => {
  it("refuses WordArt, drawing text and an unreached box that mammoth would drop", async () => {
    const bodies = [
      run(
        `<w:pict><v:shapetype xmlns:v="${VML}" id="s"><v:textpath on="t" string="出張は禁止"/></v:shapetype><v:shape xmlns:v="${VML}" type="#s"><v:path textpathok="t"/></v:shape></w:pict>`,
      ),
      run(
        alternate(
          drawing("<a:txBody><a:p><a:r><a:t>出張は禁止</a:t></a:r></a:p></a:txBody>"),
          vmlBox(""),
        ),
      ),
      run(
        `${drawing(shapeBox("出張は禁止"))}<w:pict><v:shape xmlns:v="${VML}"><v:path/></v:shape></w:pict>`,
      ),
    ];
    await inFolder(async (folder) => {
      const files = await Promise.all(bodies.map((body) => wordWith(folder, body)));
      await Promise.all(
        files.map((file) => assert.rejects(readDocument(file), refusesWith(SHAPE_TEXT_MESSAGE))),
      );
    });
  });
});
