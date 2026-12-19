import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ATTRIBUTE_TWINS_MESSAGE } from "../src/core/wordAttributeTwins.js";
import { readDocumentText } from "../src/node/readDocument.js";
import { partHasAttributeTwins } from "../src/node/wordAttributeNames.js";
import { inFolder, MAIN, MAIN_PART_TYPE, refusesWith, wordWith } from "./wordFiles.js";

const BODY = "<w:p><w:r><w:t>本文</w:t></w:r></w:p>";
const STRICT = "http://purl.oclc.org/ooxml/wordprocessingml/main";
const TWIN_PAIRS: [string, string][] = [
  [MAIN, STRICT],
  [
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "http://purl.oclc.org/ooxml/officeDocument/relationships",
  ],
  [
    "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
    "http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing",
  ],
  [
    "http://schemas.openxmlformats.org/drawingml/2006/main",
    "http://purl.oclc.org/ooxml/drawingml/main",
  ],
  [
    "http://schemas.openxmlformats.org/drawingml/2006/picture",
    "http://purl.oclc.org/ooxml/drawingml/picture",
  ],
];
const element = (attributes: string, namespaces: [string, string]): string =>
  `<w:document xmlns:w="${MAIN}" xmlns:x="${namespaces[0]}" xmlns:y="${namespaces[1]}"><w:body><w:p ${attributes}/></w:body></w:document>`;
const twinned = (attributes: string, namespaces: [string, string]): Promise<boolean> =>
  partHasAttributeTwins(element(attributes, namespaces));

describe("partHasAttributeTwins", () => {
  it("finds two attributes mammoth names alike, in either order, for each namespace pair", async () => {
    const pairs: [string, string][] = [...TWIN_PAIRS, [MAIN, MAIN], ["urn:a", "urn:a"]];
    const found = await Promise.all(
      pairs.flatMap((pair) => [
        twinned('x:val="1" y:val="2"', pair),
        twinned('y:val="2" x:val="1"', pair),
        twinned('x:val="1" y:val="1"', pair),
      ]),
    );
    assert.deepEqual(
      found,
      found.map(() => true),
    );
  });

  it("passes names that stay apart, and namespaces mammoth keeps as written", async () => {
    const shapes: [string, [string, string]][] = [
      ['x:val="1" y:other="2"', [MAIN, STRICT]],
      ['x:val="1" val="2"', [MAIN, STRICT]],
      ['x:val="1" y:val="2"', ["urn:a", "urn:b"]],
      ['x:val="1" y:val="2"', [MAIN, "urn:b"]],
      [
        'x:val="1" y:val="2"',
        [MAIN, "http://schemas.openxmlformats.org/officeDocument/2006/relationships"],
      ],
      ["", [MAIN, STRICT]],
      ['w:val="1" y:val="2"', ["urn:a", "w"]],
    ];
    const found = await Promise.all(shapes.map(([attributes, pair]) => twinned(attributes, pair)));
    assert.deepEqual(
      found,
      shapes.map(() => false),
    );
  });

  it("looks at every element, however deep, and through character references", async () => {
    const deep = `<w:document xmlns:w="${MAIN}" xmlns:s="${STRICT}"><w:body><w:tbl><w:tr><w:tc><w:p><w:r><w:rPr><w:vertAlign w:val="baseline" s:val="superscript"/></w:rPr></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>`;
    assert.equal(await partHasAttributeTwins(deep), true);
    const referenced = `<w:document xmlns:w="${MAIN}" xmlns:x="&#x75;rn:a" xmlns:y="urn:a"><w:p x:val="1" y:val="2"/></w:document>`;
    assert.equal(await partHasAttributeTwins(referenced), true);
    const undeclared = `<w:document xmlns:w="${MAIN}"><w:p p:val="1" q:val="2"/></w:document>`;
    assert.equal(await partHasAttributeTwins(undeclared), true);
  });

  it("agrees with mammoth's reader where a prefix resolves through an inherited name", async () => {
    const merged = '<r xmlns:p="[object Object]" __proto__:id="1" p:id="2"/>';
    const apart = '<r constructor:id="1" id="2"/>';
    assert.deepEqual(await Promise.all([merged, apart].map(partHasAttributeTwins)), [true, false]);
  });

  it("pairs each element with its own reading when text sits between elements", async () => {
    const mixed = `<w:p xmlns:w="${MAIN}">a<w:r w:val="1"/>b<w:r w:val="2" w:other="3"/></w:p>`;
    assert.equal(await partHasAttributeTwins(mixed), false);
  });
});

describe("readDocumentText on a Word part with twin attributes", () => {
  const run = (attributes: string): string =>
    `<w:p xmlns:s="${STRICT}" xmlns:x="${MAIN}"><w:r><w:rPr><w:vertAlign ${attributes}/></w:rPr><w:t>X</w:t></w:r></w:p>`;
  it("refuses the body whichever attribute comes first, and reads it with one", () =>
    inFolder(async (folder) => {
      const orders = [
        'w:val="baseline" s:val="superscript"',
        's:val="superscript" w:val="baseline"',
        'w:val="baseline" x:val="superscript"',
        'x:val="superscript" w:val="baseline"',
      ];
      await Promise.all(
        orders.map(async (attributes) =>
          assert.rejects(
            readDocumentText(await wordWith(folder, run(attributes))),
            refusesWith(ATTRIBUTE_TWINS_MESSAGE),
          ),
        ),
      );
      assert.equal(
        await readDocumentText(await wordWith(folder, run('s:val="superscript"'))),
        "^(X)",
      );
    }));

  it("refuses a list format written both ways, whichever comes first", () =>
    inFolder(async (folder) => {
      const listed =
        '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>出張</w:t></w:r></w:p>';
      const numbering = (format: string): string =>
        `<w:numbering xmlns:w="${MAIN}" xmlns:s="${STRICT}"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt ${format}/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;
      await Promise.all(
        ['w:val="decimal" s:val="bullet"', 's:val="bullet" w:val="decimal"'].map(async (format) =>
          assert.rejects(
            readDocumentText(
              await wordWith(folder, listed, { "word/numbering.xml": numbering(format) }),
            ),
            refusesWith(ATTRIBUTE_TWINS_MESSAGE),
          ),
        ),
      );
    }));
});

describe("readDocumentText on twin attributes outside the body", () => {
  it("refuses it in every other part mammoth reads", () =>
    inFolder(async (folder) => {
      const twin = `<w:p xmlns:s="${STRICT}" w:rsidR="00A1" s:rsidR="00A2"/>`;
      const parts: Record<string, string> = {
        "word/styles.xml": `<w:styles xmlns:w="${MAIN}"><w:style w:type="paragraph" w:styleId="A" xmlns:s="${STRICT}" s:styleId="B"/></w:styles>`,
        "word/numbering.xml": `<w:numbering xmlns:w="${MAIN}"><w:num w:numId="1" xmlns:s="${STRICT}" s:numId="2"/></w:numbering>`,
        "word/footnotes.xml": `<w:footnotes xmlns:w="${MAIN}"><w:footnote w:id="1">${twin}</w:footnote></w:footnotes>`,
        "word/endnotes.xml": `<w:endnotes xmlns:w="${MAIN}"><w:endnote w:id="1">${twin}</w:endnote></w:endnotes>`,
        "word/comments.xml": `<w:comments xmlns:w="${MAIN}"><w:comment w:id="1">${twin}</w:comment></w:comments>`,
      };
      await Promise.all(
        Object.entries(parts).map(async ([path, xml]) =>
          assert.rejects(
            readDocumentText(
              await wordWith(folder, "<w:p><w:r><w:t>本文</w:t></w:r></w:p>", { [path]: xml }),
            ),
            refusesWith(ATTRIBUTE_TWINS_MESSAGE),
          ),
        ),
      );
    }));
});

describe("readDocumentText on twin attributes in the files that point to the parts", () => {
  const PACKAGE = "http://schemas.openxmlformats.org/package/2006/relationships";
  const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const packageRelationships = (target: string): Record<string, string> => ({
    "_rels/.rels": `<Relationships xmlns="${PACKAGE}"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" ${target}/></Relationships>`,
  });
  const storyRelationships =
    (story: string) =>
    (target: string): Record<string, string> => ({
      [`word/_rels/${story}.xml.rels`]: `<Relationships xmlns="${PACKAGE}"><Relationship Id="rId9" Type="${OFFICE}/hyperlink" ${target} TargetMode="External"/></Relationships>`,
    });
  const contentTypes = (extension: string): Record<string, string> => ({
    "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default ${extension} ContentType="application/xml"/>${MAIN_PART_TYPE}</Types>`,
  });
  const files = [
    [packageRelationships, 'Target="word/document.xml"', 'p:Target="word/document.xml"'],
    ...["document", "footnotes", "endnotes", "comments"].map(
      (story) =>
        [
          storyRelationships(story),
          'Target="https://a.example/"',
          'p:Target="https://b.example/"',
        ] as const,
    ),
    [contentTypes, 'Extension="xml"', 'p:Extension="bin"'],
  ] as const;

  it("refuses an undeclared prefix that mammoth reads as the same name, in either order", () =>
    inFolder(async (folder) => {
      await Promise.all(
        files.flatMap(([file, plain, twin]) => [
          ...[`${plain} ${twin}`, `${twin} ${plain}`].map(async (attributes) =>
            assert.rejects(
              readDocumentText(await wordWith(folder, BODY, file(attributes))),
              refusesWith(ATTRIBUTE_TWINS_MESSAGE),
            ),
          ),
          (async () =>
            assert.equal(
              await readDocumentText(await wordWith(folder, BODY, file(plain))),
              "本文",
            ))(),
        ]),
      );
    }));
});
