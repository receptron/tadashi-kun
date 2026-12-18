import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DROPPED_TEXT_MESSAGE,
  dropsStoryText,
  type StoryRole,
} from "../src/core/wordReadPlaces.js";
import { readDocument } from "../src/node/readDocument.js";
import { readWordTree } from "../src/node/wordParts.js";
import { inFolder, MAIN, refusesWith, wordWith } from "./wordFiles.js";

const VML = "urn:schemas-microsoft-com:vml";
const MARKUP = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const DRAWING = "http://schemas.openxmlformats.org/drawingml/2006/main";
const PLACEMENT = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const SHAPES = "http://schemas.microsoft.com/office/word/2010/wordprocessingShape";

const part = (body: string): string =>
  `<w:document xmlns:w="${MAIN}"><w:body>${body}</w:body></w:document>`;
const dropsIn = async (body: string): Promise<boolean> =>
  dropsStoryText(await readWordTree(part(body)), "document");
const TEXT = "<w:r><w:t>隠れた第2条</w:t></w:r>";
const STRICT = "http://purl.oclc.org/ooxml/wordprocessingml/main";
const cell = (properties: string, inside: string): string =>
  `<w:tc><w:tcPr>${properties}</w:tcPr>${inside}</w:tc>`;
const mergedTable = (below: string): string =>
  `<w:tbl><w:tr>${cell('<w:vMerge w:val="restart"/>', paragraph(""))}</w:tr><w:tr>${below}</w:tr></w:tbl>`;
const paragraph = (inside: string): string =>
  `<w:p><w:r><w:t>第1条 前。</w:t></w:r>${inside}</w:p>`;
const box = (inside: string): string => `<w:txbxContent><w:p>${inside}</w:p></w:txbxContent>`;
const picture = (inside: string): string =>
  `<w:pict><v:shape xmlns:v="${VML}"><v:path/><v:textbox>${box(inside)}</v:textbox></v:shape></w:pict>`;
const vmlBox = (inside: string): string => `<w:r>${picture(inside)}</w:r>`;
const anchor = (inside: string): string =>
  `<wp:anchor xmlns:wp="${PLACEMENT}"><wp:positionH relativeFrom="column"><wp:posOffset>12700</wp:posOffset></wp:positionH>${inside}</wp:anchor>`;
const shapeBox = (inside: string): string =>
  `<a:graphic xmlns:a="${DRAWING}"><a:graphicData><wps:wsp xmlns:wps="${SHAPES}"><wps:txbx>${box(inside)}</wps:txbx></wps:wsp></a:graphicData></a:graphic>`;
const alternate = (choice: string, fallback: string): string =>
  `<mc:AlternateContent xmlns:mc="${MARKUP}"><mc:Choice Requires="wps">${choice}</mc:Choice><mc:Fallback>${fallback}</mc:Fallback></mc:AlternateContent>`;

describe("dropsStoryText passes text where mammoth reads it", () => {
  const kept: Record<string, string> = {
    "a plain run": paragraph(""),
    "a run in a link": paragraph(`<w:hyperlink w:anchor="a">${TEXT}</w:hyperlink>`),
    "a run in a content control": paragraph(
      `<w:sdt><w:sdtPr><w:alias w:val="x"/></w:sdtPr><w:sdtContent>${TEXT}</w:sdtContent></w:sdt>`,
    ),
    "an insertion, smart tag and custom XML": paragraph(
      `<w:ins>${TEXT}</w:ins><w:smartTag>${TEXT}</w:smartTag><w:customXml>${TEXT}</w:customXml>`,
    ),
    "a moved-to run": paragraph(`<w:moveTo>${TEXT}</w:moveTo>`),
    "a deletion and a move's old place": paragraph(
      `<w:del><w:r><w:delText>消した</w:delText></w:r></w:del><w:moveFrom>${TEXT}</w:moveFrom>`,
    ),
    "a field's instruction": paragraph("<w:r><w:instrText> PAGE </w:instrText></w:r>"),
    "a table cell": `<w:tbl><w:tblPr/><w:tr><w:trPr/><w:tc><w:tcPr/>${paragraph("")}</w:tc></w:tr></w:tbl>`,
    "an old-style text box": paragraph(vmlBox(TEXT)),
    "text in a cell whose merge is only in its tracked history": mergedTable(
      cell('<w:tcPrChange w:id="1"><w:tcPr><w:vMerge/></w:tcPr></w:tcPrChange>', paragraph("")),
    ),
    "text in a cell whose merge is in another namespace": mergedTable(
      cell('<x:vMerge xmlns:x="urn:example:other"/>', paragraph("")),
    ),
    "a newer-style box with its fallback": paragraph(
      `<w:r>${alternate(`<w:drawing>${anchor(shapeBox(TEXT))}</w:drawing>`, `<w:pict><v:shape xmlns:v="${VML}"><v:textbox>${box(TEXT)}</v:textbox></v:shape></w:pict>`)}</w:r>`,
    ),
    "a drawing's position numbers": paragraph(`<w:r><w:drawing>${anchor("")}</w:drawing></w:r>`),
    "properties, bookmarks and proofing marks holding only spaces": `<w:p><w:pPr><w:jc w:val="left"/></w:pPr><w:bookmarkStart w:id="0" w:name="a"> </w:bookmarkStart><w:proofErr w:type="spellStart"/>${TEXT}<w:bookmarkEnd w:id="0"/></w:p>`,
    "a symbol in a run": paragraph('<w:r><w:sym w:font="Symbol" w:char="F0A3"/></w:r>'),
    "an empty body": "",
    "a note reference in a run": paragraph(
      '<w:r><w:footnoteReference w:id="1"/></w:r><w:r><w:endnoteReference w:id="2"/></w:r>',
    ),
    "an empty cell merged into the one above, and a cell that starts a merge": mergedTable(
      cell("<w:vMerge/>", "<w:p/>") + cell('<w:vMerge w:val="restart"/>', paragraph("")),
    ),
    "a text box picture in a link, an insertion and a content control": paragraph(
      `<w:hyperlink>${vmlBox(TEXT)}</w:hyperlink><w:ins>${vmlBox(TEXT)}</w:ins><w:sdt><w:sdtContent>${vmlBox(TEXT)}</w:sdtContent></w:sdt>`,
    ),
    "a box in a grouped round rectangle": paragraph(
      `<w:r><w:pict><v:group xmlns:v="${VML}"><v:roundrect><v:path/><v:textbox>${box(TEXT)}</v:textbox></v:roundrect></v:group></w:pict></w:r>`,
    ),
    "a box in an embedded object": paragraph(
      `<w:r><w:object><v:shape xmlns:v="${VML}"><v:textbox>${box(TEXT)}</v:textbox></v:shape></w:object></w:r>`,
    ),
    "a box in an old-style shape inside a drawing": paragraph(
      `<w:r><w:drawing><v:shape xmlns:v="${VML}"><v:textbox>${box(TEXT)}</v:textbox></v:shape></w:drawing></w:r>`,
    ),
    "placement values in the strict and the 2010 namespaces": paragraph(
      `<w:r><w:drawing>${anchor("").replace(PLACEMENT, "http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing")}<wp14:sizeRelH xmlns:wp14="http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing" relativeFrom="margin"><wp14:pctWidth>0</wp14:pctWidth></wp14:sizeRelH></w:drawing></w:r>`,
    ),
  };
  Object.entries(kept).forEach(([name, body]) => {
    it(name, async () => assert.equal(await dropsIn(body), false));
  });
});

describe("dropsStoryText in the other story parts", () => {
  it("passes a comment and a footnote holding text", async () => {
    const comments = `<w:comments xmlns:w="${MAIN}"><w:comment w:id="0">${paragraph(TEXT)}</w:comment></w:comments>`;
    const notes = `<w:footnotes xmlns:w="${MAIN}"><w:footnote w:id="1">${paragraph(TEXT)}</w:footnote></w:footnotes>`;
    assert.equal(dropsStoryText(await readWordTree(comments), "comments"), false);
    assert.equal(dropsStoryText(await readWordTree(notes), "footnotes"), false);
  });
  it("passes every note and comment, not only the first", async () => {
    const two = (parts: string, entry: string): string =>
      `<w:${parts} xmlns:w="${MAIN}"><w:${entry} w:id="1">${paragraph(TEXT)}</w:${entry}><w:${entry} w:id="2">${paragraph(TEXT)}</w:${entry}></w:${parts}>`;
    const pairs: [StoryRole, string][] = [
      ["footnotes", "footnote"],
      ["endnotes", "endnote"],
      ["comments", "comment"],
    ];
    const drops = await Promise.all(
      pairs.map(async ([parts, entry]) =>
        dropsStoryText(await readWordTree(two(parts, entry)), parts),
      ),
    );
    assert.deepEqual(drops, [false, false, false]);
  });
  it("refuses text in a footnote or endnote separator line, which mammoth skips", async () => {
    const notes = (parts: string, entry: string, type: string): string =>
      `<w:${parts} xmlns:w="${MAIN}"><w:${entry} w:type="${type}" w:id="0">${paragraph(TEXT)}</w:${entry}></w:${parts}>`;
    const kinds: [StoryRole, string][] = [
      ["footnotes", "footnote"],
      ["endnotes", "endnote"],
    ];
    const types = ["separator", "continuationSeparator", "normal"];
    const drops = await Promise.all(
      kinds.flatMap(([parts, entry]) =>
        types.map(async (type) =>
          dropsStoryText(await readWordTree(notes(parts, entry, type)), parts),
        ),
      ),
    );
    assert.deepEqual(drops, [true, true, false, true, true, false]);
  });
  it("refuses a text box picture straight in a footnote, outside its paragraphs", async () => {
    const notes = `<w:footnotes xmlns:w="${MAIN}"><w:footnote w:id="1">${paragraph("")}${picture(TEXT)}</w:footnote></w:footnotes>`;
    assert.equal(dropsStoryText(await readWordTree(notes), "footnotes"), true);
  });
  it("refuses dropped text in a comment", async () => {
    const comments = `<w:comments xmlns:w="${MAIN}"><w:comment w:id="0">${paragraph(`<w:proofErr>${TEXT}</w:proofErr>`)}</w:comment></w:comments>`;
    assert.equal(dropsStoryText(await readWordTree(comments), "comments"), true);
  });
});

describe("dropsStoryText refuses content mammoth merges away, or a note it would lose", () => {
  const dropped: Record<string, string> = {
    "text in a cell merged into the one above": mergedTable(
      cell('<w:vMerge w:val="continue"/>', `<w:p>${TEXT}</w:p>`),
    ),
    "text in a cell merged into the one above, with no value": mergedTable(
      cell("<w:vMerge/>", `<w:p>${TEXT}</w:p>`),
    ),
    "text in a cell merged into the one above, with an empty value": mergedTable(
      cell('<w:vMerge w:val=""/>', `<w:p>${TEXT}</w:p>`),
    ),
    "a footnote reference in a bookmark": paragraph(
      '<w:bookmarkStart w:id="0" w:name="a"><w:r><w:footnoteReference w:id="1"/></w:r></w:bookmarkStart>',
    ),
    "an endnote reference in run properties": paragraph(
      '<w:r><w:rPr><w:endnoteReference w:id="1"/></w:rPr><w:t>前</w:t></w:r>',
    ),
    "a footnote reference in a cell merged into the one above": mergedTable(
      cell("<w:vMerge/>", '<w:p><w:r><w:footnoteReference w:id="1"/></w:r></w:p>'),
    ),
    "an endnote reference in a cell merged into the one above": mergedTable(
      cell("<w:vMerge/>", '<w:p><w:r><w:endnoteReference w:id="1"/></w:r></w:p>'),
    ),
    "text in a table nested in a cell merged into the one above": mergedTable(
      cell("<w:vMerge/>", `<w:tbl><w:tr><w:tc>${paragraph("")}</w:tc></w:tr></w:tbl><w:p/>`),
    ),
    "a symbol in a cell merged into the one above": mergedTable(
      cell("<w:vMerge/>", '<w:p><w:r><w:sym w:font="Symbol" w:char="F0A3"/></w:r></w:p>'),
    ),
  };
  Object.entries(dropped).forEach(([name, body]) => {
    it(name, async () => assert.equal(await dropsIn(body), true));
  });
});

describe("dropsStoryText passes a merged cell that shows nothing", () => {
  const empty: Record<string, string> = {
    "a merged cell holding only deleted text": mergedTable(
      cell("<w:vMerge/>", "<w:p><w:del><w:r><w:delText>消した</w:delText></w:r></w:del></w:p>"),
    ),
    "a merged cell holding only a field's instruction": mergedTable(
      cell(
        "<w:vMerge/>",
        '<w:p><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r></w:p>',
      ),
    ),
    "a merged cell holding only spaces": mergedTable(
      cell("<w:vMerge/>", '<w:p><w:r><w:t xml:space="preserve">  </w:t></w:r></w:p>'),
    ),
  };
  Object.entries(empty).forEach(([name, body]) => {
    it(name, async () => assert.equal(await dropsIn(body), false));
  });
});

describe("dropsStoryText reads inside the fallback it takes", () => {
  it("refuses text under a proofing mark in the fallback's box", async () => {
    const hidden = `<w:proofErr>${TEXT}</w:proofErr>`;
    const fallback = `<w:pict><v:shape xmlns:v="${VML}"><v:textbox>${box(hidden)}</v:textbox></v:shape></w:pict>`;
    const body = alternate(`<w:drawing>${anchor(shapeBox(hidden))}</w:drawing>`, fallback);
    assert.equal(await dropsIn(paragraph(`<w:r>${body}</w:r>`)), true);
  });
});

describe("dropsStoryText refuses Word text under a container from another namespace", () => {
  const OTHER = 'xmlns:x="urn:example:other"';
  const drawing = (shape: string): string => `<w:r><w:pict>${shape}</w:pict></w:r>`;
  const cases: [string, string, StoryRole][] = [
    [
      "the root",
      `<x:document ${OTHER} xmlns:w="${MAIN}"><w:body>${paragraph("")}</w:body></x:document>`,
      "document",
    ],
    [
      "the body",
      `<w:document xmlns:w="${MAIN}"><x:body ${OTHER}>${paragraph("")}</x:body></w:document>`,
      "document",
    ],
    [
      "a note entry",
      `<w:footnotes xmlns:w="${MAIN}"><x:footnote ${OTHER} w:id="1">${paragraph("")}</x:footnote></w:footnotes>`,
      "footnotes",
    ],
    ["a link", part(`<w:p><x:hyperlink ${OTHER}>${TEXT}</x:hyperlink></w:p>`), "document"],
    [
      "a shape",
      part(
        paragraph(
          drawing(
            `<x:shape ${OTHER}><v:textbox xmlns:v="${VML}">${box(TEXT)}</v:textbox></x:shape>`,
          ),
        ),
      ),
      "document",
    ],
    [
      "a text box",
      part(
        paragraph(
          drawing(
            `<v:shape xmlns:v="${VML}"><x:textbox ${OTHER}>${box(TEXT)}</x:textbox></v:shape>`,
          ),
        ),
      ),
      "document",
    ],
    [
      "a fallback",
      part(
        paragraph(
          `<w:r><x:AlternateContent ${OTHER}><x:Fallback><w:t>第2条</w:t></x:Fallback></x:AlternateContent></w:r>`,
        ),
      ),
      "document",
    ],
  ];
  cases.forEach(([name, xml, role]) => {
    it(name, async () => assert.equal(dropsStoryText(await readWordTree(xml), role), true));
  });
});

describe("dropsStoryText refuses a run's text elements from another namespace", () => {
  ["t", "instrText", "delText", "delInstrText"].forEach((local) => {
    it(local, async () => {
      const foreign = `<x:${local} xmlns:x="urn:example:other">第2条</x:${local}>`;
      assert.equal(await dropsIn(paragraph(`<w:r>${foreign}</w:r>`)), true);
    });
  });
});

describe("dropsStoryText refuses text under elements mammoth ignores", () => {
  const ignored = [
    "bookmarkEnd",
    "sectPr",
    "tblGrid",
    "commentRangeStart",
    "commentRangeEnd",
    "moveFromRangeStart",
    "moveFromRangeEnd",
    "moveToRangeStart",
    "moveToRangeEnd",
    "lastRenderedPageBreak",
    "annotationRef",
    "footnoteRef",
    "endnoteRef",
  ];
  ignored.forEach((local) => {
    it(local, async () =>
      assert.equal(await dropsIn(paragraph(`<w:${local}>${TEXT}</w:${local}>`)), true),
    );
  });
  it("trPr and tcPr", async () => {
    const row = `<w:tbl><w:tr><w:trPr>${TEXT}</w:trPr><w:tc>${paragraph("")}</w:tc></w:tr></w:tbl>`;
    const properties = `<w:tbl><w:tr>${cell(TEXT, paragraph(""))}</w:tr></w:tbl>`;
    assert.equal(await dropsIn(row), true);
    assert.equal(await dropsIn(properties), true);
  });
});

describe("dropsStoryText and notes mammoth would not show", () => {
  const roots: [StoryRole, string][] = [
    ["footnotes", "footnote"],
    ["endnotes", "endnote"],
    ["comments", "comment"],
  ];
  const holding = (role: StoryRole, entry: string, inside: string): string =>
    `<w:${role} xmlns:w="${MAIN}"><w:${entry} w:id="1"><w:p>${inside}</w:p></w:${entry}></w:${role}>`;
  it("refuses a note reference outside the document, but not a deleted one", async () => {
    const references = ["footnoteReference", "endnoteReference"];
    const cases = roots.flatMap(([role, entry]) =>
      references.map((reference) => ({
        role,
        entry,
        run: `<w:r><w:${reference} w:id="2"/></w:r>`,
      })),
    );
    const drops = await Promise.all(
      cases.map(async ({ role, entry, run }) =>
        dropsStoryText(await readWordTree(holding(role, entry, run)), role),
      ),
    );
    assert.deepEqual(
      drops,
      cases.map(() => true),
    );
    const hidden = ["del", "moveFrom"].map((wrapper) =>
      holding(
        "footnotes",
        "footnote",
        `<w:${wrapper}><w:r><w:footnoteReference w:id="2"/></w:r></w:${wrapper}>`,
      ),
    );
    const kept = await Promise.all(
      hidden.map(async (xml) => dropsStoryText(await readWordTree(xml), "footnotes")),
    );
    assert.deepEqual(kept, [false, false]);
  });
  it("refuses two notes of one number, as mammoth keeps only the last", async () => {
    const twice = (role: StoryRole, entry: string): string =>
      `<w:${role} xmlns:w="${MAIN}"><w:${entry} w:id="1">${paragraph(TEXT)}</w:${entry}><w:${entry} w:id="1">${paragraph("")}</w:${entry}></w:${role}>`;
    const notes = roots.filter(([role]) => role !== "comments");
    const drops = await Promise.all(
      notes.map(async ([role, entry]) =>
        dropsStoryText(await readWordTree(twice(role, entry)), role),
      ),
    );
    assert.deepEqual(drops, [true, true]);
    const separator = `<w:footnotes xmlns:w="${MAIN}"><w:footnote w:type="separator" w:id="1"><w:p/></w:footnote><w:footnote w:id="1">${paragraph(TEXT)}</w:footnote></w:footnotes>`;
    assert.equal(dropsStoryText(await readWordTree(separator), "footnotes"), false);
  });
});

describe("dropsStoryText refuses text inside a mark mammoth reads as one piece", () => {
  const marks = [
    "footnoteReference",
    "endnoteReference",
    "commentReference",
    "sym",
    "tab",
    "br",
    "noBreakHyphen",
    "softHyphen",
    "instrText",
  ];
  marks.forEach((local) => {
    it(local, async () =>
      assert.equal(await dropsIn(paragraph(`<w:r><w:${local}>${TEXT}</w:${local}></w:r>`)), true),
    );
  });
});

describe("dropsStoryText reads each part for its role", () => {
  const story = (root: string, entry: string): string =>
    `<w:${root} xmlns:w="${MAIN}"><w:${entry} w:id="1">${paragraph(TEXT)}</w:${entry}></w:${root}>`;
  const entries: [StoryRole, string][] = [
    ["footnotes", "footnote"],
    ["endnotes", "endnote"],
    ["comments", "comment"],
  ];
  it("passes a document in the strict Word namespace, and a comment marked as a separator", async () => {
    const strict = `<s:document xmlns:s="${STRICT}"><s:body><s:p><s:r><s:t>第1条 前。</s:t></s:r></s:p></s:body></s:document>`;
    assert.equal(dropsStoryText(await readWordTree(strict), "document"), false);
    const comment = `<w:comments xmlns:w="${MAIN}"><w:comment w:type="separator" w:id="1">${paragraph(TEXT)}</w:comment></w:comments>`;
    assert.equal(dropsStoryText(await readWordTree(comment), "comments"), false);
  });
  it("refuses a part whose root is of another kind", async () => {
    const drops = await Promise.all(
      entries.map(async ([role]) => {
        const other = entries.find(([kind]) => kind !== role) ?? entries[0];
        return dropsStoryText(await readWordTree(story(other[0], other[1])), role);
      }),
    );
    assert.deepEqual(drops, [true, true, true]);
    const notesAsDocument = await readWordTree(story("footnotes", "footnote"));
    assert.equal(dropsStoryText(notesAsDocument, "document"), true);
  });
  it("refuses text under a child each part does not read", async () => {
    const drops = await Promise.all(
      entries.map(async ([role]) => dropsStoryText(await readWordTree(story(role, "body")), role)),
    );
    assert.deepEqual(drops, [true, true, true]);
    const document = `<w:document xmlns:w="${MAIN}"><w:background>${paragraph(TEXT)}</w:background></w:document>`;
    assert.equal(dropsStoryText(await readWordTree(document), "document"), true);
  });
});

describe("dropsStoryText refuses text in a picture's details and in deleted text", () => {
  const dropped: Record<string, string> = {
    "a run inside a picture's wrapping": paragraph(
      `<w:r><w:pict><v:shape xmlns:v="${VML}"><w10:wrap xmlns:w10="urn:schemas-microsoft-com:office:word">${TEXT}</w10:wrap></v:shape></w:pict></w:r>`,
    ),
    "a run inside a picture's shadow": paragraph(
      `<w:r><w:pict><v:shape xmlns:v="${VML}"><v:shadow>${TEXT}</v:shadow></v:shape></w:pict></w:r>`,
    ),
    "a run inside a shape type": paragraph(
      `<w:r><w:pict><v:shapetype xmlns:v="${VML}">${TEXT}</v:shapetype></w:pict></w:r>`,
    ),
    "a run inside deleted text": paragraph(
      `<w:del><w:r><w:delText>前${TEXT}</w:delText></w:r></w:del>`,
    ),
    "a run inside a deleted field instruction": paragraph(
      `<w:del><w:r><w:delInstrText>前${TEXT}</w:delInstrText></w:r></w:del>`,
    ),
    "words in a drawing's position": paragraph(
      `<w:r><w:drawing>${anchor("").replace(">12700<", ">隠れた第2条<")}</w:drawing></w:r>`,
    ),
    "a run inside an inline drawing": paragraph(
      `<w:r><w:drawing><wp:inline xmlns:wp="${PLACEMENT}">${TEXT}</wp:inline></w:drawing></w:r>`,
    ),
    "a run inside a picture's image data": paragraph(
      `<w:r><w:pict><v:shape xmlns:v="${VML}"><v:imagedata>${TEXT}</v:imagedata></v:shape></w:pict></w:r>`,
    ),
  };
  Object.entries(dropped).forEach(([name, body]) => {
    it(name, async () => assert.equal(await dropsIn(body), true));
  });
});

describe("dropsStoryText refuses text mammoth drops without a warning", () => {
  const dropped: Record<string, string> = {
    "a run inside a bookmark": paragraph(
      `<w:bookmarkStart w:id="1" w:name="x">${TEXT}</w:bookmarkStart>`,
    ),
    "a run inside a proofing mark": paragraph(
      `<w:proofErr w:type="spellStart">${TEXT}</w:proofErr>`,
    ),
    "a text box inside run properties": `<w:p><w:r><w:rPr><w:pict><v:shape xmlns:v="${VML}"><v:textbox>${box(TEXT)}</v:textbox></v:shape></w:pict></w:rPr><w:t>第1条 前。</w:t></w:r></w:p>`,
    "a run inside paragraph properties": `<w:p><w:pPr>${TEXT}</w:pPr></w:p>`,
    "a run inside table properties": `<w:tbl><w:tblPr>${TEXT}</w:tblPr><w:tr><w:tc>${paragraph("")}</w:tc></w:tr></w:tbl>`,
    "a text box in an anchor outside a drawing": paragraph(`<w:r>${anchor(box(TEXT))}</w:r>`),
    "characters written straight into a paragraph": paragraph("隠れた第2条"),
    "characters written straight into a text box paragraph": paragraph(vmlBox("隠れた第2条")),
    "a run inside a content control's properties": paragraph(
      `<w:sdt><w:sdtPr>${TEXT}</w:sdtPr><w:sdtContent/></w:sdt>`,
    ),
    "a text element straight in a content control, outside its content": paragraph(
      "<w:sdt><w:sdtPr/><w:t>隠れた第2条</w:t><w:sdtContent/></w:sdt>",
    ),
    "a symbol inside run properties": paragraph(
      '<w:r><w:rPr><w:sym w:font="Symbol" w:char="F0A3"/></w:rPr></w:r>',
    ),
    "a run inside a text element": paragraph(`<w:r><w:t>前${TEXT}</w:t></w:r>`),
    "a run in alternate content outside both branches": paragraph(
      `<w:r><mc:AlternateContent xmlns:mc="${MARKUP}">${TEXT}</mc:AlternateContent></w:r>`,
    ),
    "a run inside a field mark": paragraph(
      `<w:r><w:fldChar w:fldCharType="begin">${TEXT}</w:fldChar></w:r>`,
    ),
    "a text box picture outside any paragraph": paragraph("") + picture(TEXT),
    "a text box picture straight in a table cell": `<w:tbl><w:tr><w:tc>${paragraph("")}${picture(TEXT)}</w:tc></w:tr></w:tbl>`,
    "a second content of a content control": paragraph(
      `<w:sdt><w:sdtContent><w:r><w:t>見える</w:t></w:r></w:sdtContent><w:sdtContent>${TEXT}</w:sdtContent></w:sdt>`,
    ),
    "a second fallback of alternate content": paragraph(
      `<w:r><mc:AlternateContent xmlns:mc="${MARKUP}"><mc:Fallback><w:t>見える</w:t></mc:Fallback><mc:Fallback><w:t>隠れた第2条</w:t></mc:Fallback></mc:AlternateContent></w:r>`,
    ),
    "a second body": `${paragraph("")}</w:body><w:body>${paragraph(TEXT)}`,
    "a second body in the other Word namespace": `${paragraph("")}</w:body><s:body xmlns:s="${STRICT}"><s:p><s:r><s:t>隠れた第2条</s:t></s:r></s:p></s:body><w:body>`,
  };
  Object.entries(dropped).forEach(([name, body]) => {
    it(name, async () => assert.equal(await dropsIn(body), true));
  });
});

describe("reading a Word file with text mammoth drops", () => {
  it("refuses it, naming why", () =>
    inFolder(async (folder) => {
      const file = await wordWith(folder, paragraph(`<w:proofErr>${TEXT}</w:proofErr>`));
      await assert.rejects(readDocument(file), refusesWith(DROPPED_TEXT_MESSAGE));
    }));

  it("refuses a comments part written as a list of footnotes, which mammoth does not read", () =>
    inFolder(async (folder) => {
      const notes = `<w:footnotes xmlns:w="${MAIN}"><w:footnote w:id="1">${paragraph(TEXT)}</w:footnote></w:footnotes>`;
      const body = paragraph('<w:r><w:commentReference w:id="1"/></w:r>');
      const file = await wordWith(folder, body, { "word/comments.xml": notes });
      await assert.rejects(readDocument(file), refusesWith(DROPPED_TEXT_MESSAGE));
    }));

  it("refuses dropped text in a footnote or an endnote when the document is clean", () =>
    inFolder(async (folder) => {
      const parts: [string, string, string][] = [
        ["word/footnotes.xml", "footnotes", "footnote"],
        ["word/endnotes.xml", "endnotes", "endnote"],
      ];
      await Promise.all(
        parts.map(async ([file, root, entry]) => {
          const xml = `<w:${root} xmlns:w="${MAIN}"><w:${entry} w:id="1">${paragraph(`<w:proofErr>${TEXT}</w:proofErr>`)}</w:${entry}></w:${root}>`;
          const reference = entry === "footnote" ? "footnoteReference" : "endnoteReference";
          const body = paragraph(`<w:r><w:${reference} w:id="1"/></w:r>`);
          const docx = await wordWith(folder, body, { [file]: xml });
          await assert.rejects(readDocument(docx), refusesWith(DROPPED_TEXT_MESSAGE), file);
        }),
      );
    }));

  it("refuses it when a later part is clean", () =>
    inFolder(async (folder) => {
      const notes = `<w:footnotes xmlns:w="${MAIN}"><w:footnote w:id="1">${paragraph("")}</w:footnote></w:footnotes>`;
      const reference = '<w:r><w:footnoteReference w:id="1"/></w:r>';
      const body = paragraph(`<w:proofErr>${TEXT}</w:proofErr>${reference}`);
      const file = await wordWith(folder, body, { "word/footnotes.xml": notes });
      await assert.rejects(readDocument(file), refusesWith(DROPPED_TEXT_MESSAGE));
    }));

  it("keeps the message that names an element mammoth warns about", () =>
    inFolder(async (folder) => {
      const ruby = `<w:r><w:ruby><w:rubyBase>${TEXT}</w:rubyBase></w:ruby></w:r>`;
      const file = await wordWith(folder, paragraph(`<w:proofErr>${TEXT}</w:proofErr>${ruby}`));
      await assert.rejects(readDocument(file), /w:ruby/);
    }));

  it("reads text after an empty proofing mark", () =>
    inFolder(async (folder) => {
      const file = await wordWith(folder, paragraph(`<w:proofErr w:type="spellStart"/>${TEXT}`));
      assert.match((await readDocument(file)).text, /隠れた第2条/);
    }));
});
