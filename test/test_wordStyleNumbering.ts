import assert from "node:assert/strict";
import { describe, it } from "node:test";
import mammoth from "mammoth";
import {
  hasNumberingDifference,
  NUMBERING_DIFFERENCE_MESSAGE,
} from "../src/core/wordNumberingCompare.js";
import { EMPTY_NUMBERING, numberingModel } from "../src/core/wordNumberingModel.js";
import {
  COMPATIBILITY_RULE_MESSAGE,
  SETTINGS_ALTERNATE_MESSAGE,
} from "../src/core/wordSettingsAlternates.js";
import {
  defaultsNumbered,
  paragraphNumberings,
  styleEntries,
} from "../src/core/wordStyleNumbering.js";
import { readDocumentText } from "../src/node/readDocument.js";
import { readWordTree } from "../src/node/wordParts.js";
import { inFolder, MAIN, refusesWith, wordWith } from "./wordFiles.js";
import {
  FOREIGN,
  numPr,
  style,
  numbered,
  paragraph,
  styled,
  definition,
  list,
  type Shape,
  DEFAULTS_NUMBERED,
  DIFFERENT,
  ALIKE,
} from "./wordStyleNumberingShapes.js";
import { DIRECT_ALIKE, DIRECT_DIFFERENT } from "./wordDirectNumberingShapes.js";

const STRICT = "http://purl.oclc.org/ooxml/wordprocessingml/main";

const differsIn = (main: string) => async (shape: Shape) => {
  const { body, styles, numbering } = shape;
  const story = await readWordTree(
    `<w:document xmlns:w="${main}"><w:body>${body}</w:body></w:document>`,
  );
  const styleTree = await readWordTree(
    `<w:styles xmlns:w="${main}" xmlns:x="${FOREIGN}">${styles}</w:styles>`,
  );
  const numberingTree = await readWordTree(
    `<w:numbering xmlns:w="${main}">${numbering}</w:numbering>`,
  );
  return hasNumberingDifference({
    paragraphs: paragraphNumberings(story),
    styles: styleEntries(styleTree),
    numbering: numberingModel(numberingTree),
    defaultsNumbered: defaultsNumbered(styleTree),
  });
};
const differs = differsIn(MAIN);

describe("hasNumberingDifference", () => {
  it("finds a paragraph Word numbers differently from mammoth", async () => {
    const found = await Promise.all(DIFFERENT.map(differs));
    assert.deepEqual(
      found,
      DIFFERENT.map(() => true),
    );
  });

  it("leaves paragraphs both number alike", async () => {
    const found = await Promise.all(ALIKE.map(differs));
    assert.deepEqual(
      found,
      ALIKE.map(() => false),
    );
  });

  it("finds a paragraph's own numbering Word reads differently from mammoth", async () => {
    const found = await Promise.all(DIRECT_DIFFERENT.map(differs));
    assert.deepEqual(
      found,
      DIRECT_DIFFERENT.map(() => true),
    );
  });

  it("leaves a paragraph's own numbering both read alike", async () => {
    const found = await Promise.all(DIRECT_ALIKE.map(differs));
    assert.deepEqual(
      found,
      DIRECT_ALIKE.map(() => false),
    );
  });

  it("reads the strict namespace the same way", async () => {
    const strict = differsIn(STRICT);
    const shapes = [...DIFFERENT, ...DIRECT_DIFFERENT, ...ALIKE, ...DIRECT_ALIKE];
    assert.deepEqual(await Promise.all(shapes.map(strict)), [
      ...[...DIFFERENT, ...DIRECT_DIFFERENT].map(() => true),
      ...[...ALIKE, ...DIRECT_ALIKE].map(() => false),
    ]);
  });

  it("reads nothing from an absent numbering part", () => {
    assert.equal(
      hasNumberingDifference({
        paragraphs: [],
        styles: [],
        numbering: EMPTY_NUMBERING,
        defaultsNumbered: false,
      }),
      false,
    );
  });
});

const NUMBERED_STYLE = `<w:styles xmlns:w="${MAIN}">${numbered("S", "1")}</w:styles>`;
const numberingPart = (inside: string): string =>
  `<w:numbering xmlns:w="${MAIN}">${inside}</w:numbering>`;

const notes = (kind: string, inside: string): string =>
  `<w:${kind}s xmlns:w="${MAIN}"><w:${kind} w:id="1">${inside}</w:${kind}></w:${kind}s>`;
const STYLE_PARTS = {
  "word/styles.xml": NUMBERED_STYLE,
  "word/numbering.xml": numberingPart(list()),
};
const outcome = (read: Promise<unknown>): Promise<string> =>
  read.then(
    () => "read",
    (error: unknown) => (error instanceof Error ? error.message : "?"),
  );

describe("readDocument on a paragraph numbered by its style", () => {
  it("looks at paragraphs in footnotes and endnotes, not comments", () =>
    inFolder(async (folder) => {
      const read = await Promise.all(
        ["footnote", "endnote", "comment"].map(async (kind) => {
          const file = await wordWith(folder, paragraph(""), {
            ...STYLE_PARTS,
            [`word/${kind}s.xml`]: notes(kind, styled("S")),
          });
          return outcome(readDocumentText(file));
        }),
      );
      assert.deepEqual(
        read.map((message) => message.includes(NUMBERING_DIFFERENCE_MESSAGE)),
        [true, true, false],
      );
    }));

  it("refuses numbering or a style in the document's paragraph defaults", () =>
    inFolder(async (folder) => {
      const defaultStyle = `<w:docDefaults><w:pPrDefault><w:pPr><w:pStyle w:val="S"/></w:pPr></w:pPrDefault></w:docDefaults>${numbered("S", "1")}`;
      const files = await Promise.all(
        [
          [DEFAULTS_NUMBERED, list()],
          [defaultStyle, list("S")],
        ].map(([styles, numbering]) =>
          wordWith(folder, paragraph(""), {
            "word/styles.xml": `<w:styles xmlns:w="${MAIN}">${styles}</w:styles>`,
            "word/numbering.xml": numberingPart(numbering ?? ""),
          }),
        ),
      );
      await Promise.all(
        files.map((file) =>
          assert.rejects(readDocumentText(file), refusesWith(NUMBERING_DIFFERENCE_MESSAGE)),
        ),
      );
    }));

  it("refuses where mammoth would drop the number Word shows", () =>
    inFolder(async (folder) => {
      const file = await wordWith(folder, styled("S"), {
        "word/styles.xml": NUMBERED_STYLE,
        "word/numbering.xml": numberingPart(list()),
      });
      await assert.rejects(readDocumentText(file), refusesWith(NUMBERING_DIFFERENCE_MESSAGE));
      assert.equal((await mammoth.convertToHtml({ path: file })).value, "<p>出張</p>");
    }));

  it("reads one whose list links back to the style", () =>
    inFolder(async (folder) => {
      const file = await wordWith(folder, styled("S"), {
        "word/styles.xml": NUMBERED_STYLE,
        "word/numbering.xml": numberingPart(list("S")),
      });
      assert.match(await readDocumentText(file), /出張/);
      assert.equal((await mammoth.convertToHtml({ path: file })).value, "<ol><li>出張</li></ol>");
    }));
});

const COMPATIBILITY = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const unwrapping = (properties: string): string =>
  `<w:p><w:pPr xmlns:mc="${COMPATIBILITY}" xmlns:x="urn:future" mc:Ignorable="x" mc:ProcessContent="x:wrap">` +
  `${properties}</w:pPr><w:r><w:t>出張</w:t></w:r></w:p>`;

// Word shows the override's bullet, or no number at all; mammoth reads the definition's decimal.
const DIRECT_OVERRIDES = [
  '<w:lvlOverride w:ilvl="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:lvlOverride>',
  '<w:lvlOverride w:ilvl="0"><w:lvl w:ilvl="0"><w:numFmt w:val="none"/></w:lvl></w:lvlOverride>',
];
const directList = (override: string): string =>
  definition("1", '<w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl>') +
  `<w:num w:numId="1"><w:abstractNumId w:val="1"/>${override}</w:num>`;

describe("readDocument on a paragraph's own numbering", () => {
  it("refuses a level Word takes from an override mammoth does not read", () =>
    inFolder(async (folder) => {
      for (const override of DIRECT_OVERRIDES) {
        const file = await wordWith(folder, paragraph(numPr("1", "0")), {
          "word/numbering.xml": numberingPart(directList(override)),
        });
        await assert.rejects(readDocumentText(file), refusesWith(NUMBERING_DIFFERENCE_MESSAGE));
        assert.equal((await mammoth.convertToHtml({ path: file })).value, "<ol><li>出張</li></ol>");
      }
    }));

  it("reads a plain list, and one whose override only restarts it", () =>
    inFolder(async (folder) => {
      for (const override of [
        "",
        '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="3"/></w:lvlOverride>',
      ]) {
        const file = await wordWith(folder, paragraph(numPr("1", "0")), {
          "word/numbering.xml": numberingPart(directList(override)),
        });
        assert.match(await readDocumentText(file), /出張/);
      }
    }));
});

describe("readDocumentText on properties Word unwraps from a compatibility wrapper", () => {
  const cases = [
    // Word reads the numbered style mammoth cannot see.
    unwrapping('<x:wrap><w:pStyle w:val="S"/></x:wrap>'),
    // Word may take numbering away where mammoth keeps it.
    unwrapping(`<w:pStyle w:val="S"/><x:wrap>${numPr("0")}</x:wrap>`),
  ];
  it("refuses the story before comparing numbering", () =>
    inFolder(async (folder) => {
      const files = await Promise.all(
        cases.map((body) =>
          wordWith(folder, body, {
            "word/styles.xml": NUMBERED_STYLE,
            "word/numbering.xml": numberingPart(list("S")),
          }),
        ),
      );
      await Promise.all(
        files.map((file) =>
          assert.rejects(readDocumentText(file), refusesWith(COMPATIBILITY_RULE_MESSAGE)),
        ),
      );
    }));

  it("refuses a wrapper in every note story and in the numbering part", () =>
    inFolder(async (folder) => {
      const wrapper = `xmlns:mc="${COMPATIBILITY}" xmlns:x="urn:future" mc:Ignorable="x" mc:ProcessContent="x:wrap"`;
      const stories = ["footnote", "endnote", "comment"].map((kind) => ({
        [`word/${kind}s.xml`]: notes(kind, unwrapping("<x:wrap/>")),
      }));
      const numbering = { "word/numbering.xml": `<w:numbering xmlns:w="${MAIN}" ${wrapper}/>` };
      const files = await Promise.all(
        [...stories, numbering].map((parts) => wordWith(folder, paragraph(""), parts)),
      );
      const messages = await Promise.all(files.map((file) => outcome(readDocumentText(file))));
      assert.deepEqual(
        messages.map((message) => [
          message.includes(COMPATIBILITY_RULE_MESSAGE),
          message.includes(SETTINGS_ALTERNATE_MESSAGE),
        ]),
        [
          [true, false],
          [true, false],
          [true, false],
          [false, true],
        ],
      );
    }));
});

const PARAGRAPHS =
  paragraph(`<w:pStyle w:val="A"/><w:pStyle w:val="B"/>${numPr("2", "1")}${numPr("3", "4")}`) +
  paragraph(`<w:pStyle w:val="A"/>${numPr("2", "1")}`) +
  '<w:p><w:r><w:rPr><w:pStyle w:val="C"/><w:numPr><w:numId w:val="9"/></w:numPr></w:rPr></w:r></w:p>';

const STYLES =
  style(
    "A",
    `<w:name w:val="second"/><w:basedOn w:val="B"/><w:rPr>${numPr("1", "0")}</w:rPr>`,
    ' w:type="paragraph" w:default="0"',
  ) +
  style("B", '<w:pPr><x:numPr><x:numId x:val="1"/></x:numPr></w:pPr>', ' w:default="true"') +
  `<w:x>${style("C", "")}</w:x>` +
  `<x:wrap>${style("D", "")}</x:wrap>`;

const NUMBERING =
  definition(
    "1",
    '<w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:numFmt w:val="decimal"/><w:pStyle w:val="S"/><w:pStyle w:val="T"/></w:lvl>' +
      '<x:lvl x:ilvl="1"><x:numFmt x:val="bullet"/></x:lvl><w:numStyleLink w:val="L"/><w:numStyleLink w:val="M"/>',
  ) +
  '<w:num w:numId="1"><w:abstractNumId w:val="1"/><w:abstractNumId w:val="2"/>' +
  '<w:lvlOverride w:ilvl="2"><w:lvl w:ilvl="5"/></w:lvlOverride></w:num>';

// The first of each value, levels at their own index, and how many of each were written.
const NUMBERING_MODEL = {
  abstracts: [
    {
      id: "1",
      styleLink: "L",
      levels: [
        {
          index: "0",
          ordered: false,
          format: "bullet",
          formatCount: 2,
          style: "S",
          styleLinkCount: 2,
        },
      ],
    },
  ],
  instances: [
    {
      id: "1",
      abstractId: "1",
      overrides: [
        {
          index: "2",
          ordered: true,
          format: undefined,
          formatCount: 0,
          style: undefined,
          styleLinkCount: 0,
        },
      ],
    },
  ],
};

describe("the parts read for numbering", () => {
  it("reads each paragraph's first style and numbering, once", async () => {
    const story = await readWordTree(
      `<w:document xmlns:w="${MAIN}"><w:body>${PARAGRAPHS}</w:body></w:document>`,
    );
    assert.deepEqual(paragraphNumberings(story), [
      { style: "A", numId: "2", ilvl: "1", listed: true },
      { style: undefined, numId: undefined, ilvl: undefined, listed: false },
    ]);
  });

  it("reads the styles under the root and only their paragraph numbering", async () => {
    const tree = await readWordTree(
      `<w:styles xmlns:w="${MAIN}" xmlns:x="${FOREIGN}">${STYLES}</w:styles>`,
    );
    assert.deepEqual(styleEntries(tree), [
      {
        id: "A",
        type: "paragraph",
        name: "A",
        isDefault: false,
        basedOn: ["B"],
        numbering: undefined,
      },
      { id: "B", type: undefined, name: "B", isDefault: true, basedOn: [], numbering: undefined },
    ]);
  });

  it("reads the first of each in a definition and an override at its own index", async () => {
    const tree = await readWordTree(
      `<w:numbering xmlns:w="${MAIN}" xmlns:x="${FOREIGN}">${NUMBERING}</w:numbering>`,
    );
    assert.deepEqual(numberingModel(tree), NUMBERING_MODEL);
  });
});
