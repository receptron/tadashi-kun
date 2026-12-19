import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  isPlainStyleId,
  scriptReachesText,
  styleScripts,
  stylesReachingText,
} from "../src/core/wordStyleScripts.js";
import { SETTINGS_ALTERNATE_MESSAGE } from "../src/core/wordSettingsAlternates.js";
import { STYLED_SCRIPT_MESSAGE } from "../src/core/wordStyles.js";
import { readDocumentText } from "../src/node/readDocument.js";
import { readWordTree } from "../src/node/wordParts.js";
import { inFolder, MAIN, refusesWith, wordWith } from "./wordFiles.js";

const STRICT = "http://purl.oclc.org/ooxml/wordprocessingml/main";
const SUPER = '<w:rPr><w:vertAlign w:val="superscript"/></w:rPr>';
const style = (type: string, id: string, inside = SUPER, extra = ""): string =>
  `<w:style w:type="${type}" w:styleId="${id}"${extra}><w:name w:val="${id}"/>${inside}</w:style>`;
const styles = (inside: string, namespace = MAIN): string =>
  `<w:styles xmlns:w="${namespace}">${inside}</w:styles>`;
const scriptsOf = async (inside: string, namespace = MAIN) =>
  styleScripts(await readWordTree(styles(inside, namespace)));

describe("styleScripts", () => {
  it("names a character style with a script, and every character style based on it", async () => {
    const chain = [
      style("character", "FootnoteReference"),
      style("character", "Mine", '<w:basedOn w:val="FootnoteReference"/>'),
      style("character", "Plain", "<w:rPr><w:b/></w:rPr>"),
    ].join("");
    const found = await scriptsOf(chain);
    assert.deepEqual(found, { everywhere: false, characterStyles: ["FootnoteReference", "Mine"] });
    assert.deepEqual(await scriptsOf(chain, STRICT), found);
  });

  it("reads subscript alike, but not a baseline or a cycle of bases", async () => {
    const sub = style("character", "Sub", '<w:rPr><w:vertAlign w:val="subscript"/></w:rPr>');
    assert.deepEqual((await scriptsOf(sub)).characterStyles, ["Sub"]);
    const flat = style("character", "Flat", '<w:rPr><w:vertAlign w:val="baseline"/></w:rPr>');
    const loop = [
      style("character", "A", '<w:basedOn w:val="B"/>'),
      style("character", "B", '<w:basedOn w:val="A"/>'),
    ].join("");
    assert.deepEqual(await scriptsOf(flat + loop), { everywhere: false, characterStyles: [] });
  });
});

describe("styleScripts on chains of bases", () => {
  it("follows a base through a default or unnamed style, a wrapper and a repeated base", async () => {
    const base = style("character", "S");
    const reachedBroadly = [
      style("character", "D", '<w:basedOn w:val="S"/>', ' w:default="1"'),
      style("character", "", '<w:basedOn w:val="S"/>'),
      style("paragraph", "P", '<w:basedOn w:val="S"/>'),
    ];
    const broad = await Promise.all(reachedBroadly.map((inside) => scriptsOf(base + inside)));
    assert.deepEqual(
      broad.map(({ everywhere }) => everywhere),
      [true, true, true],
    );
    const narrow = [
      style("character", "T", '<x:group xmlns:x="urn:x"><w:basedOn w:val="S"/></x:group>'),
      style("character", "T", '<w:basedOn w:val="B"/><w:basedOn w:val="S"/>'),
      style("character", "T", '<w:basedOn w:val="S"/><w:basedOn w:val="B"/>'),
      style("character", "T", `<w:basedOn xmlns:s="${STRICT}" s:val="B" w:val="S"/>`),
    ];
    const found = await Promise.all(narrow.map((inside) => scriptsOf(base + inside)));
    assert.deepEqual(
      found,
      narrow.map(() => ({ everywhere: false, characterStyles: ["S", "T"] })),
    );
  });
});

describe("styleScripts on values in two namespaces", () => {
  it("counts each namespace's value of a style's name, type and default flag", async () => {
    const both = (local: string, strict: string, main: string): string =>
      ` xmlns:s="${STRICT}" s:${local}="${strict}" w:${local}="${main}"`;
    const user = style("character", "U", '<w:basedOn w:val="S2"/>');
    const scripted = `<w:style w:type="character"${both("styleId", "S1", "S2")}>${SUPER}</w:style>`;
    assert.deepEqual(await scriptsOf(scripted + user), {
      everywhere: false,
      characterStyles: ["S1", "S2", "U"],
    });
    const broad = [
      `<w:style w:styleId="S"${both("type", "paragraph", "character")}>${SUPER}</w:style>`,
      `<w:style w:type="character" w:styleId="S"${both("default", "0", "1")}>${SUPER}</w:style>`,
      `<w:style w:type="character"${both("styleId", "", "S")}>${SUPER}</w:style>`,
    ];
    const found = await Promise.all(broad.map((inside) => scriptsOf(inside)));
    assert.deepEqual(
      found.map(({ everywhere }) => everywhere),
      [true, true, true],
    );
  });
});

describe("styleScripts on wrappers and wide graphs", () => {
  it("counts a style inside a wrapper as a style", async () => {
    const wrapped = (inside: string): string => `<x:group xmlns:x="urn:x">${inside}</x:group>`;
    const derived = style("character", "T", '<w:basedOn w:val="S"/>');
    const found = await scriptsOf(style("character", "S") + wrapped(derived));
    assert.deepEqual(found, { everywhere: false, characterStyles: ["S", "T"] });
    const nested = await scriptsOf(wrapped(style("character", "N")));
    assert.deepEqual(nested, { everywhere: false, characterStyles: ["N"] });
    const broad = await scriptsOf(
      style("character", "S") + wrapped(style("paragraph", "P", '<w:basedOn w:val="S"/>')),
    );
    assert.equal(broad.everywhere, true);
  });

  it("reaches every child of a wide base and every style sharing an id", async () => {
    const WIDTH = 2000;
    const wide = Array.from({ length: WIDTH }, (_, index) =>
      style("character", `W${index}`, '<w:basedOn w:val="S"/>'),
    );
    const shared = [style("character", "S"), style("character", "S", "<w:rPr><w:b/></w:rPr>")];
    const found = await scriptsOf(shared.join("") + wide.join(""));
    assert.equal(found.characterStyles.length, WIDTH + 1);
    assert.equal(found.characterStyles.at(-1), `W${WIDTH - 1}`);
    const child = style("character", "T", '<w:basedOn w:val="S"/>');
    const plainFirst = await scriptsOf(
      `${style("character", "S", "<w:rPr><w:b/></w:rPr>")}${style("character", "S")}${child}`,
    );
    assert.deepEqual(plainFirst.characterStyles, ["S", "T"]);
  });

  it("walks a long chain of bases once", async () => {
    const LENGTH = 3000;
    const chain = Array.from({ length: LENGTH }, (_, index) =>
      style("character", `C${index + 1}`, `<w:basedOn w:val="C${index}"/>`),
    );
    const found = await scriptsOf(style("character", "C0") + chain.join(""));
    assert.equal(found.characterStyles.length, LENGTH + 1);
    assert.equal(found.characterStyles.at(-1), `C${LENGTH}`);
  });

  it("counts a script that reaches more than the runs naming a style as reaching everything", async () => {
    const broad = [
      style("paragraph", "P"),
      style("table", "T"),
      style("numbering", "N"),
      style("character", "D", SUPER, ' w:default="1"'),
      style("character", ""),
      `<w:docDefaults><w:rPrDefault>${SUPER}</w:rPrDefault></w:docDefaults>`,
    ];
    const found = await Promise.all(broad.map((inside) => scriptsOf(inside)));
    assert.deepEqual(
      found.map(({ everywhere }) => everywhere),
      broad.map(() => true),
    );
    const late = await scriptsOf(
      `${style("character", "Before")}<w:docDefaults><w:rPrDefault>${SUPER}</w:rPrDefault></w:docDefaults>`,
    );
    assert.equal(late.everywhere, true);
    const off = await scriptsOf(style("character", "D", SUPER, ' w:default="0"'));
    assert.deepEqual(off, { everywhere: false, characterStyles: ["D"] });
  });
});

const NOTE_MARK = '<w:footnoteReference w:id="1"/>';
const run = (inside: string, id = "X"): string =>
  `<w:r><w:rPr><w:rStyle w:val="${id}"/></w:rPr>${inside}</w:r>`;
const reachedBy = async (body: string): Promise<string[]> =>
  stylesReachingText(
    await readWordTree(
      `<w:document xmlns:w="${MAIN}"><w:body><w:p>${body}</w:p></w:body></w:document>`,
    ),
  );

describe("stylesReachingText", () => {
  it("leaves out a run that holds only a note's reference mark", async () => {
    const marks = [
      NOTE_MARK,
      '<w:endnoteReference w:id="1"/>',
      "<w:footnoteRef/>",
      "<w:endnoteRef/>",
      "",
    ];
    const found = await Promise.all(marks.map((inside) => reachedBy(run(inside))));
    assert.deepEqual(
      found,
      marks.map(() => []),
    );
  });

  it("names the style of a run with anything else, and a style written anywhere but a run", async () => {
    const bodies = [
      run("<w:t>2</w:t>"),
      run(`${NOTE_MARK}<w:t>2</w:t>`),
      run("<w:tab/>"),
      `<w:pPr><w:rPr><w:rStyle w:val="X"/></w:rPr></w:pPr>${run(NOTE_MARK, "Y")}`,
      `<w:r><w:rPr><w:rPrChange><w:rPr><w:rStyle w:val="X"/></w:rPr></w:rPrChange></w:rPr>${NOTE_MARK}</w:r>`,
    ];
    const found = await Promise.all(bodies.map((body) => reachedBy(body)));
    assert.deepEqual(
      found,
      bodies.map(() => ["X"]),
    );
  });
});

const NOTE_STYLES = styles(
  [
    style("character", "FootnoteReference"),
    style("character", "Mine", '<w:basedOn w:val="FootnoteReference"/>'),
  ].join(""),
);
const FOOTNOTES = (inside: string): string =>
  `<w:footnotes xmlns:w="${MAIN}"><w:footnote w:id="1"><w:p>${inside}<w:r><w:t>注の本文</w:t></w:r></w:p></w:footnote></w:footnotes>`;
const BODY = (inside: string): string => `<w:p><w:r><w:t>第1条 出張</w:t></w:r>${inside}</w:p>`;

describe("stylesReachingText on a run naming its style twice", () => {
  it("counts the value in either namespace", async () => {
    const pair = (first: string, second: string): string => `${first}="B" ${second}="S"`;
    const named = [pair("s:val", "w:val"), pair("w:val", "s:val")].map(
      (values) =>
        `<w:p><w:r><w:rPr><w:rStyle xmlns:s="${STRICT}" ${values}/></w:rPr><w:t>2</w:t></w:r></w:p>`,
    );
    const found = await Promise.all(named.map((body) => reachedBy(body)));
    assert.deepEqual(
      found.map((ids) => [...ids].sort()),
      [
        ["B", "S"],
        ["B", "S"],
      ],
    );
  });
});

describe("style ids matched by their spelling", () => {
  const MAX = 253;
  it("matches only an id of a bounded length without whitespace or control characters", () => {
    const plain = ["FootnoteReference", "a3", "脚注参照", "A".repeat(MAX)];
    const odd = ["", "A B", "A\u2028B", "A\u0085B", "A\tB", "A\u0000B", "A".repeat(MAX + 1)];
    assert.deepEqual(
      plain.map(isPlainStyleId),
      plain.map(() => true),
    );
    assert.deepEqual(
      odd.map(isPlainStyleId),
      odd.map(() => false),
    );
  });

  it("treats a scripted style or a base with an odd id as reaching everything", async () => {
    const shapes = [
      `<w:style w:type="character" w:styleId="A\u2028B">${SUPER}</w:style>`,
      style("character", "A".repeat(MAX + 1)),
      `<w:style w:type="character">${SUPER}</w:style>`,
      style("character", "S") + style("character", "T", '<w:basedOn w:val="S "/>'),
    ];
    const found = await Promise.all(shapes.map((inside) => scriptsOf(inside)));
    assert.deepEqual(
      found.map(({ everywhere }) => everywhere),
      shapes.map(() => true),
    );
    assert.deepEqual(await scriptsOf(style("character", "A".repeat(MAX))), {
      everywhere: false,
      characterStyles: ["A".repeat(MAX)],
    });
    const plainBase = style("character", "S") + style("character", "T", '<w:basedOn w:val="S"/>');
    assert.equal((await scriptsOf(plainBase)).everywhere, false);
    const noScript = await scriptsOf(
      style("character", "T", '<w:basedOn w:val="S "/><w:rPr><w:b/></w:rPr>'),
    );
    assert.equal(noScript.everywhere, false);
  });

  it("counts a run naming an odd id as reaching any scripted style", () => {
    assert.equal(scriptReachesText(["S"], ["S"]), true);
    assert.equal(scriptReachesText(["S"], ["T"]), false);
    assert.equal(scriptReachesText(["S"], ["S\u2028"]), true);
    assert.equal(scriptReachesText([], ["S\u2028"]), false);
    assert.equal(scriptReachesText([], []), false);
  });

  it("refuses a run whose style is spelled with a character XML may rewrite", () =>
    inFolder(async (folder) => {
      const file = await wordWith(folder, BODY(run("<w:t>2</w:t>", "FootnoteReference&#x2028;")), {
        "word/styles.xml": NOTE_STYLES,
      });
      await assert.rejects(readDocumentText(file), refusesWith(STYLED_SCRIPT_MESSAGE));
    }));
});

describe("readDocumentText on a style with a script", () => {
  it("reads a document whose superscript style marks only its note references", () =>
    inFolder(async (folder) => {
      const file = await wordWith(folder, BODY(run(NOTE_MARK, "FootnoteReference")), {
        "word/styles.xml": NOTE_STYLES,
        "word/footnotes.xml": FOOTNOTES(run("<w:footnoteRef/>", "FootnoteReference")),
      });
      const text = await readDocumentText(file);
      assert.match(text, /第1条 出張\^\(\[1\]\)/);
      assert.match(text, /注の本文/);
    }));

  it("refuses when the style, or one based on it, is on text in any part", () =>
    inFolder(async (folder) => {
      const files = await Promise.all(
        [
          [BODY(run("<w:t>2</w:t>", "FootnoteReference")), FOOTNOTES("")],
          [BODY(run("<w:t>2</w:t>", "Mine")), FOOTNOTES("")],
          [BODY(""), FOOTNOTES(run("<w:t>2</w:t>", "Mine"))],
        ].map(([body, notes]) =>
          wordWith(folder, body, { "word/styles.xml": NOTE_STYLES, "word/footnotes.xml": notes }),
        ),
      );
      await Promise.all(
        files.map((file) =>
          assert.rejects(readDocumentText(file), refusesWith(STYLED_SCRIPT_MESSAGE)),
        ),
      );
    }));
});

describe("readDocumentText on a style with a script in other parts", () => {
  it("refuses a style two bases away from the script, on text in endnotes or comments alone", () =>
    inFolder(async (folder) => {
      const chained = styles(
        [
          style("character", "FootnoteReference"),
          style("character", "Mine", '<w:basedOn w:val="FootnoteReference"/>'),
          style("character", "Grand", '<w:basedOn w:val="Mine"/>'),
        ].join(""),
      );
      const said = run("<w:t>2</w:t>", "Grand");
      const parts = [
        {
          "word/endnotes.xml": `<w:endnotes xmlns:w="${MAIN}"><w:endnote w:id="1"><w:p>${said}</w:p></w:endnote></w:endnotes>`,
        },
        {
          "word/comments.xml": `<w:comments xmlns:w="${MAIN}"><w:comment w:id="0" w:author="a"><w:p>${said}</w:p></w:comment></w:comments>`,
        },
      ];
      const files = await Promise.all(
        parts.map((extra) => wordWith(folder, BODY(""), { "word/styles.xml": chained, ...extra })),
      );
      await Promise.all(
        files.map((file) =>
          assert.rejects(readDocumentText(file), refusesWith(STYLED_SCRIPT_MESSAGE)),
        ),
      );
    }));

  it("refuses a style part with a wrapper Word reads into, before reading its styles", () =>
    inFolder(async (folder) => {
      const root = `<w:styles xmlns:w="${MAIN}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:x="urn:x" mc:Ignorable="x" mc:ProcessContent="x:group">`;
      const wrapped = `${root}${style("character", "S")}<x:group>${style("character", "T", '<w:basedOn w:val="S"/>')}</x:group></w:styles>`;
      const file = await wordWith(folder, BODY(run("<w:t>2</w:t>", "T")), {
        "word/styles.xml": wrapped,
      });
      await assert.rejects(readDocumentText(file), refusesWith(SETTINGS_ALTERNATE_MESSAGE));
    }));

  it("refuses as well when a numbering part is read after the styles", () =>
    inFolder(async (folder) => {
      const file = await wordWith(folder, BODY(run("<w:t>2</w:t>", "FootnoteReference")), {
        "word/styles.xml": NOTE_STYLES,
        "word/numbering.xml": `<w:numbering xmlns:w="${MAIN}"/>`,
      });
      await assert.rejects(readDocumentText(file), refusesWith(STYLED_SCRIPT_MESSAGE));
    }));

  it("reads past an unused character style, but not an unused paragraph style", () =>
    inFolder(async (folder) => {
      const unused = await wordWith(folder, BODY(""), { "word/styles.xml": NOTE_STYLES });
      assert.match(await readDocumentText(unused), /第1条 出張/);
      const paragraph = await wordWith(folder, BODY(""), {
        "word/styles.xml": styles(style("paragraph", "P")),
      });
      await assert.rejects(readDocumentText(paragraph), refusesWith(STYLED_SCRIPT_MESSAGE));
    }));
});
