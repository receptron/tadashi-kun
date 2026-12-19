import assert from "node:assert/strict";
import { describe, it } from "node:test";
import mammoth from "mammoth";
import {
  partChoiceUnclear,
  type PartLink,
  STRICT_TYPES,
  TRANSITIONAL_TYPES,
} from "../src/core/wordPartTargets.js";
import { readDocument } from "../src/node/readDocument.js";
import { PART_TARGET_MESSAGE } from "../src/node/wordParts.js";
import { inFolder, MAIN, refusesWith, wordWith } from "./wordFiles.js";

const link = (
  target: string | undefined,
  joined: string,
  more: Partial<PartLink> = {},
): PartLink => ({
  type: `${TRANSITIONAL_TYPES}styles`,
  mode: undefined,
  target,
  joined,
  ...more,
});
const NAMES = ["word/document.xml", "word/s.xml"];
const choice = (links: PartLink[], names = NAMES) => ({
  kind: "styles",
  links,
  fallback: "word/styles.xml",
  names,
});

const UNCLEAR: [string, PartLink[], string[]][] = [
  ["a dot segment", [link("./s.xml", "word/./s.xml")], NAMES],
  ["a parent segment", [link("../word/s.xml", "word/../word/s.xml")], NAMES],
  ["an escape", [link("s%2Exml", "word/s%2Exml")], NAMES],
  ["a space", [link("s .xml", "word/s .xml")], [...NAMES, "word/s .xml"]],
  ["another case", [link("S.xml", "word/S.xml")], NAMES],
  ["two names apart by case", [link("s.xml", "word/s.xml")], [...NAMES, "word/S.xml"]],
  ["a strict type", [link("s.xml", "word/s.xml", { type: `${STRICT_TYPES}styles` })], NAMES],
  ["an outside target", [link("s.xml", "word/s.xml", { mode: "External" })], NAMES],
  ["no target", [link(undefined, "word")], NAMES],
  ["an empty segment", [link("a//s.xml", "word/a//s.xml")], NAMES],
  ["a trailing dot", [link("s.", "word/s.")], [...NAMES, "word/s."]],
  ["no link, the usual place present", [], [...NAMES, "word/styles.xml"]],
  [
    "a link to nothing, the usual place present",
    [link("x.xml", "word/x.xml")],
    [...NAMES, "word/styles.xml"],
  ],
  ["no link, the usual place in another case", [], [...NAMES, "word/Styles.xml"]],
];
const CLEAR: [string, PartLink[], string[]][] = [
  ["a plain name", [link("s.xml", "word/s.xml")], NAMES],
  ["a path from the root", [link("/word/s.xml", "word/s.xml")], NAMES],
  [
    "an inner folder",
    [link("sub/s-1_a.xml", "word/sub/s-1_a.xml")],
    [...NAMES, "word/sub/s-1_a.xml"],
  ],
  ["an inside target said so", [link("s.xml", "word/s.xml", { mode: "Internal" })], NAMES],
  ["no link and no usual place", [], NAMES],
  ["a link to nothing and no usual place", [link("x.xml", "word/x.xml")], NAMES],
  ["another kind's link", [link("../x", "word/../x", { type: `${STRICT_TYPES}numbering` })], NAMES],
];

describe("partChoiceUnclear", () => {
  it("finds a link Word may resolve apart from mammoth, or a part only mammoth opens", () => {
    assert.deepEqual(
      UNCLEAR.map(([name, links, names]) => [name, partChoiceUnclear(choice(links, names))]),
      UNCLEAR.map(([name]) => [name, true]),
    );
  });
  it("passes plain internal links and a usual place that is absent", () => {
    assert.deepEqual(
      CLEAR.map(([name, links, names]) => [name, partChoiceUnclear(choice(links, names))]),
      CLEAR.map(([name]) => [name, false]),
    );
  });
});

const STYLES = `<w:styles xmlns:w="${MAIN}"><w:style w:type="paragraph" w:styleId="H"><w:name w:val="heading 1"/></w:style></w:styles>`;
const HEADING = '<w:p><w:pPr><w:pStyle w:val="H"/></w:pPr><w:r><w:t>X</w:t></w:r></w:p>';
const relationships = (type: string, target: string): string =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="${type}styles" Target="${target}"/></Relationships>`;
const styledAt = (folder: string, type: string, target: string): Promise<string> =>
  wordWith(folder, HEADING, {
    "word/_rels/document.xml.rels": relationships(type, target),
    "word/s.xml": STYLES,
  });

const UNFOLLOWED: [string, string][] = [
  [TRANSITIONAL_TYPES, "./s.xml"],
  [TRANSITIONAL_TYPES, "../word/s.xml"],
  [TRANSITIONAL_TYPES, "S.xml"],
  [STRICT_TYPES, "s.xml"],
];

describe("readDocument on where the styles part is named", () => {
  it("refuses links mammoth does not follow to the part Word reads", () =>
    inFolder(async (folder) => {
      for (const [type, target] of UNFOLLOWED) {
        const file = await styledAt(folder, type, target);
        assert.equal((await mammoth.convertToHtml({ path: file })).value, "<p>X</p>");
        await assert.rejects(readDocument(file), refusesWith(PART_TARGET_MESSAGE));
      }
    }));
  it("reads a plain link, written from the folder or the root", () =>
    inFolder(async (folder) => {
      for (const target of ["s.xml", "/word/s.xml"]) {
        const file = await styledAt(folder, TRANSITIONAL_TYPES, target);
        assert.equal((await mammoth.convertToHtml({ path: file })).value, "<h1>X</h1>");
        assert.equal((await readDocument(file)).text, "X");
      }
    }));
  it("refuses a styles part at its usual place that nothing links", () =>
    inFolder(async (folder) => {
      const file = await wordWith(folder, HEADING, {
        "word/_rels/document.xml.rels": relationships(TRANSITIONAL_TYPES, "x.xml"),
        "word/styles.xml": STYLES,
      });
      assert.equal((await mammoth.convertToHtml({ path: file })).value, "<h1>X</h1>");
      await assert.rejects(readDocument(file), refusesWith(PART_TARGET_MESSAGE));
    }));
});
