import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { scanCheckboxes } from "../src/core/wordCheckboxes.js";
import { carriesReadContent } from "../src/core/wordDeletedMarks.js";
import { sourceDigest } from "../src/core/sourceChange.js";
import { DELETED_MARK_MESSAGE } from "../src/core/wordMessages.js";
import { readDocument, readDocumentText } from "../src/node/readDocument.js";
import { readWordTree } from "../src/node/wordParts.js";
import { BOOKMARK, inFolder, MAIN, refusesWith, wordWith } from "./wordFiles.js";

const STRICT = "http://purl.oclc.org/ooxml/wordprocessingml/main";
const MARK = '<w:pPr><w:rPr><w:del w:id="1" w:author="a"/></w:rPr></w:pPr>';
const deleted = (inside = ""): string => `<w:p>${MARK}${inside}</w:p>`;
const said = (text: string): string => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
const cell = (inside: string): string =>
  `<w:tbl><w:tr><w:tc>${inside}</w:tc><w:tc>${said("次のマス")}</w:tc></w:tr></w:tbl>`;
const part = (body: string): string =>
  `<w:document xmlns:w="${MAIN}"><w:body>${body}</w:body></w:document>`;
const problemsOf = async (bodies: string[]): Promise<(string | null)[]> =>
  Promise.all(bodies.map(async (body) => scanCheckboxes(await readWordTree(part(body))).problem));

const QUIET = [
  "",
  '<w:del w:id="2" w:author="a"><w:r><w:delText>旧</w:delText></w:r></w:del>',
  '<w:bookmarkEnd w:id="3"/>',
  '<w:proofErr w:type="spellStart"/>',
  '<w:commentRangeStart w:id="4"/><w:commentRangeEnd w:id="4"/>',
];
const READ = [
  "<w:r><w:t>旧</w:t></w:r>",
  '<w:ins w:id="5" w:author="a"><w:r><w:t>新</w:t></w:r></w:ins>',
  '<w:bookmarkStart w:id="6" w:name="a"/>',
  '<w:hyperlink w:anchor="a"><w:r><w:t>先</w:t></w:r></w:hyperlink>',
  '<x:mark xmlns:x="urn:x"/>',
  '<w:smartTag w:uri="urn:test" w:element="word"><w:r><w:t>旧</w:t></w:r></w:smartTag>',
];

describe("carriesReadContent", () => {
  it("passes only what mammoth skips when it moves a deleted mark's paragraph on", async () => {
    const names = ["pPr", "del", "bookmarkEnd", "proofErr", "commentRangeStart", "commentRangeEnd"];
    const quiet = [MAIN, STRICT].flatMap((namespace) =>
      names.map((local) => carriesReadContent({ namespace, local })),
    );
    assert.deepEqual(quiet, Array<boolean>(quiet.length).fill(false));
    const read = ["r", "ins", "bookmarkStart", "hyperlink", "sdt", "moveTo"].map((local) =>
      carriesReadContent({ namespace: MAIN, local }),
    );
    assert.deepEqual(read, Array<boolean>(read.length).fill(true));
    assert.equal(carriesReadContent({ namespace: "urn:x", local: "pPr" }), true);
  });
});

describe("scanCheckboxes on a deleted mark with nothing mammoth reads", () => {
  it("reads it at the end of a cell, a body or before a table or control", async () => {
    const bodies = QUIET.flatMap((inside) => [
      cell(`${said("☑ 出張")}${deleted(inside)}`),
      `${said("本文")}${deleted(inside)}`,
      `${deleted(inside)}${cell(said("表"))}`,
      `${deleted(inside)}<w:sdt><w:sdtContent>${said("中")}</w:sdtContent></w:sdt>`,
      cell(`${deleted(inside)}${deleted(inside)}`),
    ]);
    const found = await problemsOf(bodies);
    assert.deepEqual(
      found,
      bodies.map(() => null),
    );
  });

  it("refuses it when anything mammoth reads would move past the cell, body or table", async () => {
    const bodies = READ.flatMap((inside) => [
      cell(deleted(inside)),
      deleted(inside),
      `${deleted(inside)}${cell(said("表"))}`,
      cell(`${deleted(inside)}${deleted()}`),
      cell(`${deleted(inside)}${deleted(QUIET[1])}`),
      cell(`${deleted()}${deleted(inside)}`),
      cell(deleted(inside + QUIET[1])),
      cell(deleted(inside) + BOOKMARK),
    ]);
    const found = await problemsOf(bodies);
    assert.deepEqual(
      found,
      bodies.map(() => DELETED_MARK_MESSAGE),
    );
  });

  it("joins readable content through several deleted marks as one paragraph", () =>
    inFolder(async (folder) => {
      const text = (value: string): string => `<w:r><w:t>${value}</w:t></w:r>`;
      const [chained, plain] = await Promise.all(
        [
          `${deleted(text("甲"))}${deleted()}${deleted(text("乙"))}<w:p>${text("丙")}</w:p>`,
          `<w:p>${text("甲")}${text("乙")}${text("丙")}</w:p>`,
        ].map(async (body) => readDocument(await wordWith(folder, body))),
      );
      assert.equal(chained?.text, "甲乙丙");
      assert.deepEqual(chained, plain);
    }));

  it("reads content that lands in a plain paragraph before the story ends", async () => {
    const bodies = READ.map((inside) => cell(`${deleted(inside)}${said("続き")}${deleted()}`));
    const found = await problemsOf(bodies);
    assert.deepEqual(
      found,
      bodies.map(() => null),
    );
  });
});

describe("readDocumentText on a cell ending in a deleted mark", () => {
  it("reads the cell as Word shows it, and refuses when text would move to the next cell", () =>
    inFolder(async (folder) => {
      const grid = "<w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid>";
      const table = (inside: string): string =>
        `<w:tbl>${grid}<w:tr><w:tc>${said("☑ 出張")}${inside}</w:tc><w:tc>${said("☐ 宿泊")}</w:tc></w:tr></w:tbl><w:p/>`;
      const quiet = await wordWith(folder, table(deleted(QUIET[1])));
      assert.equal(await readDocumentText(quiet), "☑ 出張 | ☐ 宿泊");
      const moving = await wordWith(folder, table(deleted(READ[0])));
      await assert.rejects(readDocumentText(moving), refusesWith(DELETED_MARK_MESSAGE));
    }));
});

describe("readDocument layout around a deleted mark no plain paragraph follows", () => {
  it("tells such a paragraph apart from none and from an empty paragraph", () =>
    inFolder(async (folder) => {
      const table = (inside: string): string =>
        `<w:tbl><w:tblGrid><w:gridCol/></w:tblGrid><w:tr><w:tc>${said("☑ 出張")}${inside}</w:tc></w:tr></w:tbl><w:p/>`;
      const shapes = ["", deleted(), "<w:p/>", deleted() + deleted()];
      const readings = await Promise.all(
        shapes.map(async (inside) => readDocument(await wordWith(folder, table(inside)))),
      );
      assert.deepEqual(
        readings.map(({ text }) => text),
        shapes.map(() => "☑ 出張"),
      );
      const layouts = readings.map(({ layout }) => layout);
      assert.equal(new Set(layouts).size, shapes.length);
    }));

  it("records a part holding such a paragraph wherever it sits and however many", () =>
    inFolder(async (folder) => {
      const cells = (first: string, second: string): string =>
        `<w:tbl><w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid><w:tr><w:tc>${said("☑ 出張")}${first}</w:tc><w:tc>${said("☐ 宿泊")}${second}</w:tc></w:tr></w:tbl><w:p/>`;
      const layoutOf = async (body: string): Promise<string> =>
        (await readDocument(await wordWith(folder, body))).layout ?? "";
      const [inFirst, inSecond, twice, beforeTable, plainTable] = await Promise.all(
        [
          cells(deleted(), ""),
          cells("", deleted()),
          cells(deleted() + deleted(), ""),
          deleted() + cells("", ""),
          cells("", ""),
        ].map(layoutOf),
      );
      assert.equal(new Set([inFirst, inSecond, twice, beforeTable, plainTable]).size, 5);
      assert.doesNotMatch(plainTable, /deleted-mark/);
    }));

  it("keeps the layout of a deleted mark a plain paragraph follows as it was", () =>
    inFolder(async (folder) => {
      const before = await readDocument(await wordWith(folder, `${said("本文")}<w:p/>`));
      assert.equal(
        sourceDigest(before.text, before.layout),
        "articles-cyrb53-v2:9e470e210cca9;layout-cyrb53-v1:188fdd7fca0a13",
      );
      const joined = await readDocument(
        await wordWith(folder, `${said("本文")}${deleted()}<w:p/>`),
      );
      assert.equal(joined.layout, before.layout);
      assert.doesNotMatch(joined.layout ?? "", /deleted-mark/);
    }));
});

const markedParts = (layout: string | null): unknown => {
  const line = (layout ?? "").split("\n").find((entry) => entry.startsWith("deleted-mark "));
  return line === undefined ? [] : JSON.parse(line.slice("deleted-mark ".length));
};
const twoCells = (first: string, second: string): string =>
  `<w:tbl><w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid><w:tr><w:tc>${first}</w:tc><w:tc>${second}</w:tc></w:tr></w:tbl><w:p/>`;
const BARE_TABLE = `<w:tbl><w:tr><w:tc>${said("表")}</w:tc></w:tr></w:tbl>`;
const control = (inside: string): string =>
  `<w:sdt><w:sdtPr/><w:sdtContent>${inside}</w:sdtContent></w:sdt>`;
const NOTE_REFERENCE =
  '<w:p><w:r><w:t>本文</w:t></w:r><w:r><w:footnoteReference w:id="1"/></w:r></w:p>';
const notes = (inside: string): Record<string, string> => ({
  "word/footnotes.xml": `<w:footnotes xmlns:w="${MAIN}"><w:footnote w:id="1">${inside}</w:footnote></w:footnotes>`,
});

describe("readDocument layout when a deleted mark no plain paragraph follows moves", () => {
  it("changes when the paragraph moves across a cell boundary, keeping its count", () =>
    inFolder(async (folder) => {
      const read = async (body: string): Promise<{ text: string; layout: string | null }> =>
        readDocument(await wordWith(folder, body));
      const [a, b] = [said("甲"), said("乙")];
      const pairs = [
        [
          twoCells(a + deleted(), control(b) + "<w:p/>"),
          twoCells(a, deleted() + control(b) + "<w:p/>"),
        ],
        [twoCells(deleted() + a + deleted(), b), twoCells(a, b + deleted())],
      ];
      const readings = await Promise.all(pairs.map(async (pair) => Promise.all(pair.map(read))));
      readings.forEach(([before, after]) => {
        assert.equal(before?.text, after?.text);
        assert.notEqual(before?.layout, after?.layout);
      });
    }));

  it("tells the same place in the body and in a note apart", () =>
    inFolder(async (folder) => {
      const inBody = await readDocument(
        await wordWith(folder, NOTE_REFERENCE + deleted(), notes(said("注"))),
      );
      const inNote = await readDocument(
        await wordWith(folder, NOTE_REFERENCE, notes(said("注") + deleted())),
      );
      assert.equal(inBody.text, inNote.text);
      assert.deepEqual(markedParts(inBody.layout), ["document"]);
      assert.deepEqual(markedParts(inNote.layout), ["footnotes"]);
      assert.notEqual(inBody.layout, inNote.layout);
    }));

  it("records nothing when content reaches a plain paragraph past quiet siblings", () =>
    inFolder(async (folder) => {
      const siblings = [
        BOOKMARK,
        '<w:bookmarkStart w:id="7" w:name="b"/>',
        '<w:proofErr w:type="gramStart"/>',
      ];
      const readings = await Promise.all(
        siblings.map(async (sibling) =>
          readDocument(await wordWith(folder, deleted(READ[0]) + sibling + said("本文"))),
        ),
      );
      readings.forEach(({ text, layout }) => {
        assert.equal(text, "旧本文");
        assert.doesNotMatch(layout ?? "", /deleted-mark/);
      });
    }));
});

describe("readDocument layout when offsetting edits hide where a deleted mark moved", () => {
  const box = (text: string): string => control(said(`☐ ${text}`));
  const row = (cells: string[], properties = ""): string =>
    `<w:tr>${properties}${cells.map((inside) => `<w:tc>${inside}</w:tc>`).join("")}</w:tr>`;
  const table = (rows: string): string =>
    `<w:tbl><w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid>${rows}</w:tbl><w:p/>`;
  const second = box("乙") + "<w:p/>";
  const pairs = [
    [
      table(row([said("甲") + deleted(), second], "<w:trPr/>")),
      table(row([said("甲"), `<w:tcPr/>${deleted()}${second}`])),
    ],
    [
      table(row([box("甲") + deleted() + control(said("乙")) + "<w:p/>", said("丙")])),
      table(row([`<w:tcPr/>${deleted()}${box("甲")}${control(said("乙"))}<w:p/>`, said("丙")])),
    ],
  ];
  it("changes when properties offset a move across cells or past a box", () =>
    inFolder(async (folder) => {
      const readings = await Promise.all(
        pairs.map(async (pair) =>
          Promise.all(pair.map(async (body) => readDocument(await wordWith(folder, body)))),
        ),
      );
      readings.forEach(([before, after]) => {
        assert.equal(before?.text, after?.text);
        assert.notEqual(before?.layout, after?.layout);
      });
    }));

  it("changes when the paragraph moves to the other displayed note", () =>
    inFolder(async (folder) => {
      const reference = (id: number): string => `<w:r><w:footnoteReference w:id="${id}"/></w:r>`;
      const body = `<w:p><w:r><w:t>本文</w:t></w:r>${reference(1)}${reference(2)}</w:p>`;
      const note = (id: number, inside: string): string =>
        `<w:footnote w:id="${id}">${inside}</w:footnote>`;
      const shown = (text: string): string => control(said(text)) + "<w:p/>";
      const footnotes = (entries: string): Record<string, string> => ({
        "word/footnotes.xml": `<w:footnotes xmlns:w="${MAIN}">${entries}</w:footnotes>`,
      });
      const before = await readDocument(
        await wordWith(
          folder,
          body,
          footnotes(note(1, deleted() + shown("甲")) + note(2, shown("乙"))),
        ),
      );
      const after = await readDocument(
        await wordWith(
          folder,
          body,
          footnotes(note(2, deleted() + shown("乙")) + note(1, shown("甲"))),
        ),
      );
      assert.equal(before.text, after.text);
      assert.notEqual(before.layout, after.layout);
    }));
});

const kinds = [
  ["footnote", "footnotes"],
  ["endnote", "endnotes"],
];
const noted = (kind: string, ids: number[]): string =>
  `<w:p><w:r><w:t>本文</w:t></w:r>${ids.map((id) => `<w:r><w:${kind}Reference w:id="${id}"/></w:r>`).join("")}</w:p>`;
const notesOf = (kind: string, part: string, marked: boolean): Record<string, string> => {
  const cell = (extra: string): string =>
    `<w:tbl><w:tblGrid><w:gridCol/></w:tblGrid><w:tr><w:tc>${said("☐ 甲")}${extra}</w:tc></w:tr></w:tbl>${said("注")}`;
  const entry = (id: number, extra: string): string =>
    `<w:${kind} w:id="${id}">${cell(extra)}</w:${kind}>`;
  return {
    [`word/${part}.xml`]: `<w:${part} xmlns:w="${MAIN}">${entry(1, marked ? deleted() : "")}${entry(2, "")}</w:${part}>`,
  };
};

describe("readDocument layout for a deleted mark in a note or comment", () => {
  it("changes when only the references swap which displayed note holds it", () =>
    inFolder(async (folder) => {
      await Promise.all(
        kinds.map(async ([kind = "", part = ""]) => {
          const [before, after] = await Promise.all(
            [
              [1, 2],
              [2, 1],
            ].map(async (ids) =>
              readDocument(await wordWith(folder, noted(kind, ids), notesOf(kind, part, true))),
            ),
          );
          assert.equal(before.text, after.text);
          assert.notEqual(before.layout, after.layout);
          assert.deepEqual(markedParts(before.layout), [part]);
        }),
      );
    }));

  it("records a comment holding such a paragraph", () =>
    inFolder(async (folder) => {
      const comments = {
        "word/comments.xml": `<w:comments xmlns:w="${MAIN}"><w:comment w:id="0">${said("意見")}${deleted()}</w:comment></w:comments>`,
      };
      const reading = await readDocument(await wordWith(folder, said("本文"), comments));
      assert.deepEqual(markedParts(reading.layout), ["comments"]);
    }));

  it("counts each such paragraph and none a plain paragraph follows", async () => {
    const counts = await Promise.all(
      [
        deleted() + deleted(),
        deleted() + deleted() + "<w:p/>",
        deleted() + BARE_TABLE + BARE_TABLE,
      ].map(async (body) => scanCheckboxes(await readWordTree(part(body))).unmergedMarks),
    );
    assert.deepEqual(counts, [2, 0, 1]);
  });
});

describe("readDocument layout for deleted marks in several parts", () => {
  it("follows mammoth's order of references, which a text box moves", () =>
    inFolder(async (folder) => {
      const reference = (kind: string, id: number): string =>
        `<w:r><w:${kind}Reference w:id="${id}"/></w:r>`;
      const boxed = (kind: string, id: number): string =>
        `<w:r><w:pict><v:shape xmlns:v="urn:schemas-microsoft-com:vml"><v:textbox><w:txbxContent><w:p><w:r><w:t>箱</w:t></w:r>${reference(kind, id)}</w:p></w:txbxContent></v:textbox></v:shape></w:pict></w:r>`;
      const lead = "<w:r><w:t>本文</w:t></w:r>";
      await Promise.all(
        kinds.map(async ([kind = "", part = ""]) => {
          const [before, after] = await Promise.all(
            [
              `<w:p>${lead}${boxed(kind, 1)}${reference(kind, 2)}</w:p>`,
              `<w:p>${lead}${reference(kind, 1)}${boxed(kind, 2)}</w:p>`,
            ].map(async (body) =>
              readDocument(await wordWith(folder, body, notesOf(kind, part, true))),
            ),
          );
          assert.equal(before.text, after.text);
          assert.notEqual(before.layout, after.layout);
        }),
      );
    }));

  it("records every part holding such a paragraph in one file", () =>
    inFolder(async (folder) => {
      const body = noted("footnote", [1, 2]) + deleted();
      const marked = (first: string, second: string): Record<string, string> => ({
        "word/footnotes.xml": `<w:footnotes xmlns:w="${MAIN}"><w:footnote w:id="1">${said("注")}${first}</w:footnote><w:footnote w:id="2">${said("注")}${second}</w:footnote></w:footnotes>`,
      });
      const [inFirst, inSecond] = await Promise.all(
        [marked(deleted(), "<w:p/>"), marked("<w:p/>", deleted())].map(async (notes) =>
          readDocument(await wordWith(folder, body, notes)),
        ),
      );
      assert.deepEqual(markedParts(inFirst.layout), ["document", "footnotes"]);
      assert.equal(inFirst.text, inSecond.text);
      assert.notEqual(inFirst.layout, inSecond.layout);
    }));
});

describe("readDocument layout when a story without the mark decides where it shows", () => {
  const text = (value: string): string => `<w:r><w:t>${value}</w:t></w:r>`;
  const boxed = (inside: string): string =>
    `<w:r><w:pict><v:shape xmlns:v="urn:schemas-microsoft-com:vml"><v:textbox><w:txbxContent>${inside}</w:txbxContent></v:textbox></v:shape></w:pict></w:r>`;
  const markedCell = `<w:tbl><w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid><w:tr><w:tc>${said("注")}${deleted()}</w:tc><w:tc>${said("他")}</w:tc></w:tr></w:tbl>${said("終")}`;
  const layoutsOf = async (folder: string, bodies: string[], parts: Record<string, string>) =>
    Promise.all(bodies.map(async (body) => readDocument(await wordWith(folder, body, parts))));

  it("changes when a reference moves out of a text box", () =>
    inFolder(async (folder) => {
      const reference = '<w:r><w:footnoteReference w:id="1"/></w:r>';
      const notes = {
        "word/footnotes.xml": `<w:footnotes xmlns:w="${MAIN}"><w:footnote w:id="1">${markedCell}</w:footnote></w:footnotes>`,
      };
      const [boxedNote, plainNote] = await layoutsOf(
        folder,
        [
          `<w:p>${text("甲")}${boxed(`<w:p>${text("乙")}${reference}</w:p>`)}</w:p>`,
          `<w:p>${text("甲")}</w:p><w:p>${text("乙")}${reference}</w:p>`,
        ],
        notes,
      );
      assert.equal(boxedNote?.text, plainNote?.text);
      assert.notEqual(boxedNote?.layout, plainNote?.layout);
    }));

  it("changes when comment anchors swap cells", () =>
    inFolder(async (folder) => {
      const anchored = (id: number, value: string): string =>
        `<w:p><w:commentRangeStart w:id="${id}"/>${text(value)}<w:commentRangeEnd w:id="${id}"/><w:r><w:commentReference w:id="${id}"/></w:r></w:p>`;
      const cells = (first: number, second: number): string =>
        `<w:tbl><w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid><w:tr><w:tc>${anchored(first, "甲")}</w:tc><w:tc>${anchored(second, "乙")}</w:tc></w:tr></w:tbl><w:p/>`;
      const comments = {
        "word/comments.xml": `<w:comments xmlns:w="${MAIN}"><w:comment w:id="0">${said("意見")}${deleted()}</w:comment><w:comment w:id="1">${said("別")}</w:comment></w:comments>`,
      };
      const [before, after] = await layoutsOf(folder, [cells(0, 1), cells(1, 0)], comments);
      assert.equal(before?.text, after?.text);
      assert.notEqual(before?.layout, after?.layout);
    }));

  it("reads a checked box control holding only such a paragraph as mammoth draws it", () =>
    inFolder(async (folder) => {
      const control = `<w:sdt><w:sdtPr><w14:checkbox><w14:checked w14:val="1"/></w14:checkbox></w:sdtPr><w:sdtContent>${deleted()}</w:sdtContent></w:sdt>`;
      const table = `<w:tbl><w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid><w:tr><w:tc>${said("甲")}${control}</w:tc><w:tc>${said("乙")}</w:tc></w:tr></w:tbl><w:p/>`;
      assert.equal(await readDocumentText(await wordWith(folder, table)), "甲 ☑ | 乙");
    }));
});

describe("readDocument layout when only the body holds such a paragraph", () => {
  const notesPart = (kind: string, note: string): string =>
    `<w:${kind}s xmlns:w="${MAIN}"><w:${kind} w:id="1">${note}</w:${kind}></w:${kind}s>`;
  const plain = said("注");
  const bold = "<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>注</w:t></w:r></w:p>";
  const partsWith = (changed: string): Record<string, string> =>
    Object.fromEntries(
      ["footnote", "endnote", "comment"].map((kind) => [
        `word/${kind}s.xml`,
        notesPart(kind, kind === changed ? bold : plain),
      ]),
    );
  const body = `<w:p><w:r><w:t>本文</w:t></w:r><w:r><w:footnoteReference w:id="1"/></w:r><w:r><w:endnoteReference w:id="1"/></w:r></w:p>${deleted()}`;

  it("changes when any other story part changes", () =>
    inFolder(async (folder) => {
      const readings = await Promise.all(
        ["none", "footnote", "endnote", "comment"].map(async (changed) =>
          readDocument(await wordWith(folder, body, partsWith(changed))),
        ),
      );
      assert.deepEqual(markedParts(readings[0]?.layout ?? null), ["document"]);
      assert.equal(new Set(readings.map((reading) => reading.text)).size, 1);
      assert.equal(new Set(readings.map((reading) => reading.layout)).size, readings.length);
    }));
});

const cellMarkedWith = (properties: string): string =>
  `<w:tbl><w:tblGrid><w:gridCol/></w:tblGrid><w:tr><w:tc>${said("甲")}<w:p><w:pPr>${properties}<w:rPr><w:del w:id="1" w:author="a"/></w:rPr></w:pPr></w:p></w:tc></w:tr></w:tbl><w:p/>`;
const listNumbering = (format: string): string =>
  `<w:numbering xmlns:w="${MAIN}"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="${format}"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;
const paragraphStyles = (name: string): string =>
  `<w:styles xmlns:w="${MAIN}"><w:style w:type="paragraph" w:styleId="X"><w:name w:val="${name}"/></w:style></w:styles>`;

describe("readDocument layout when the styles or numbering decide what such a paragraph is", () => {
  const pairs: [string, Record<string, string>[]][] = [
    [
      '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>',
      ["decimal", "bullet"].map((format) => ({ "word/numbering.xml": listNumbering(format) })),
    ],
    [
      '<w:pStyle w:val="X"/>',
      ["Normal", "heading 1"].map((name) => ({ "word/styles.xml": paragraphStyles(name) })),
    ],
  ];

  it("changes when only the numbering or the styles change", () =>
    inFolder(async (folder) => {
      await Promise.all(
        pairs.map(async ([properties, parts]) => {
          const [first, second] = await Promise.all(
            parts.map(async (part) =>
              readDocument(await wordWith(folder, cellMarkedWith(properties), part)),
            ),
          );
          assert.equal(first?.text, second?.text);
          assert.notEqual(first?.layout, second?.layout);
        }),
      );
    }));

  it("changes when only text kept as CDATA changes there", () =>
    inFolder(async (folder) => {
      const picture = (data: string): string =>
        listNumbering("decimal").replace(
          "<w:abstractNum ",
          `<w:numPicBullet w:numPicBulletId="1"><w:pict><w:binData><![CDATA[${data}]]></w:binData></w:pict></w:numPicBullet><w:abstractNum `,
        );
      const extended = (data: string): string =>
        paragraphStyles("Normal").replace(
          "</w:styles>",
          `<x:data xmlns:x="urn:x"><![CDATA[${data}]]></x:data></w:styles>`,
        );
      const changed: [string, Record<string, string>[]][] = [
        [
          pairs[0]?.[0] ?? "",
          ["AA==", "AQ=="].map((data) => ({ "word/numbering.xml": picture(data) })),
        ],
        [pairs[1]?.[0] ?? "", ["甲", "乙"].map((data) => ({ "word/styles.xml": extended(data) }))],
      ];
      await Promise.all(
        changed.map(async ([properties, parts]) => {
          const readings = await Promise.all(
            parts.map(async (part) =>
              readDocument(await wordWith(folder, cellMarkedWith(properties), part)),
            ),
          );
          assert.equal(readings[0]?.text, readings[1]?.text);
          assert.notEqual(readings[0]?.layout, readings[1]?.layout);
        }),
      );
    }));
});

describe("readDocument layout for such a paragraph inside an empty mark", () => {
  it("tells apart which deleted paragraph a mark leaves unmerged", () =>
    inFolder(async (folder) => {
      const wraps = [
        (inside: string): string => `<w:proofErr w:type="spellStart">${inside}</w:proofErr>`,
        (inside: string): string =>
          `<w:bookmarkStart w:id="0" w:name="a">${inside}</w:bookmarkStart>`,
        (inside: string): string => `${inside}<w:lastRenderedPageBreak/>`,
      ];
      await Promise.all(
        wraps.map(async (wrap) => {
          const [direct, wrapped] = [deleted(), wrap(deleted())];
          const readings = await Promise.all(
            [
              [direct, wrapped],
              [wrapped, direct],
              [wrapped, wrapped],
            ].map(async ([first = "", second = ""]) =>
              readDocument(
                await wordWith(folder, twoCells(first + said("甲"), second + said("乙"))),
              ),
            ),
          );
          assert.equal(new Set(readings.map((reading) => reading.text)).size, 1);
          assert.equal(new Set(readings.map((reading) => reading.layout)).size, readings.length);
        }),
      );
    }));
});

describe("readDocument layout records the whole text of each part such a paragraph is in", () => {
  // Deliberately also a copy identifier, which a save may rewrite: a needless re-ask beats a miss.
  const spellings = [" ", "\u2028", "\u0085"];
  const styled = (separator: string): string =>
    `${said("本文")}<w:p><w:pPr><w:pStyle w:val="X${separator}Y"/><w:rPr><w:del w:id="1" w:author="a"/></w:rPr></w:pPr></w:p>`;
  const styleNamed = (separator: string): string =>
    `<w:styles xmlns:w="${MAIN}"><w:style w:type="paragraph" w:styleId="X${separator}Y"><w:name w:val="Normal"/></w:style></w:styles>`;

  it("changes with any text of a story or the styles, even what the parser folds", () =>
    inFolder(async (folder) => {
      const bodies = await Promise.all(
        spellings.map(async (separator) => readDocument(await wordWith(folder, styled(separator)))),
      );
      const stylesParts = await Promise.all(
        spellings.map(async (separator) =>
          readDocument(
            await wordWith(folder, styled(" "), { "word/styles.xml": styleNamed(separator) }),
          ),
        ),
      );
      const copied = await readDocument(
        await wordWith(folder, styled(" ").replace("<w:p>", '<w:p w:rsidR="00A1">')),
      );
      [bodies, stylesParts].forEach((readings) => {
        assert.equal(new Set(readings.map((reading) => reading.text)).size, 1);
        assert.equal(new Set(readings.map((reading) => reading.layout)).size, readings.length);
      });
      assert.notEqual(copied.layout, bodies[0]?.layout);
    }));
});

describe("readDocument layout records the link targets and file types mammoth reads", () => {
  const RELATIONSHIPS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const linked = (mark: string): string =>
    `<w:p xmlns:r="${RELATIONSHIPS}"><w:hyperlink r:id="rId9"><w:r><w:t>規程</w:t></w:r></w:hyperlink></w:p>${mark}`;
  const targets = (target: string): Record<string, string> => ({
    "word/_rels/document.xml.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="${RELATIONSHIPS}/hyperlink" Target="${target}" TargetMode="External"/></Relationships>`,
  });
  const types = (bin: string): Record<string, string> => ({
    "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="bin" ContentType="${bin}"/></Types>`,
  });
  const packaged = (extra: string): Record<string, string> => ({
    ...targets("https://a.example/"),
    "_rels/.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELATIONSHIPS}/officeDocument" Target="word/document.xml"/>${extra}</Relationships>`,
  });
  const pairs = [
    ["https://a.example/", "https://b.example/"].map(targets),
    [
      "",
      `<Relationship Id="rId2" Type="${RELATIONSHIPS}/extended-properties" Target="docProps/app.xml"/>`,
    ].map(packaged),
    ["image/png", "image/jpeg"].map((bin) => ({ ...targets("https://a.example/"), ...types(bin) })),
  ];

  it("changes with them only when such a paragraph is left", () =>
    inFolder(async (folder) => {
      await Promise.all(
        pairs.flatMap((parts) =>
          [deleted(), ""].map(async (mark) => {
            const readings = await Promise.all(
              parts.map(async (part) => readDocument(await wordWith(folder, linked(mark), part))),
            );
            assert.equal(readings[0]?.text, readings[1]?.text);
            assert.equal(readings[0]?.layout === readings[1]?.layout, mark === "");
          }),
        ),
      );
    }));
});
