import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import MarkdownItParser from "markdown-it";
import { EXTRA_CELLS_MESSAGE, markdownToText } from "../src/core/markdownText.js";
import { cellsInTableRow } from "../src/core/markdownTableRow.js";
import { createRandom, seedFromEnv } from "./helpers.js";

const seed = seedFromEnv();
const ROWS_TRIED = 2000;
const MAX_ROW_LENGTH = 10;
const WIDEST_TABLE = MAX_ROW_LENGTH + 1;
const PIECES = ["|", "|", "\\", "\\\\", "a", " ", "`"];
const plain = new MarkdownItParser();

// Four leading spaces would make a code block rather than a row.
const randomRow = (random: () => number): string =>
  Array.from(
    { length: 1 + Math.floor(random() * MAX_ROW_LENGTH) },
    () => PIECES[Math.floor(random() * PIECES.length)],
  )
    .join("")
    .trimStart();

// markdown-it makes a table only when the header has as many cells as the delimiter row.
const widthMarkdownItSees = (header: string): number[] =>
  Array.from({ length: WIDEST_TABLE }, (__, index) => index + 1).filter((width) =>
    plain
      .parse(`${header}\n|${"---|".repeat(width)}`, {})
      .some((token) => token.type === "table_open"),
  );

const refusesExtraCells = (source: string): void =>
  assert.throws(() => markdownToText(source), { message: EXTRA_CELLS_MESSAGE }, source);

describe(`cellsInTableRow agrees with markdown-it (seed ${seed})`, () => {
  it("counts the cells markdown-it splits a header row into", () => {
    const random = createRandom(seed);
    const rows = Array.from({ length: ROWS_TRIED }, () => randomRow(random));
    rows
      .filter((row) => row.includes("|"))
      .forEach((row) => {
        const count = cellsInTableRow(row);
        assert.deepEqual(widthMarkdownItSees(row), count === 0 ? [] : [count], row);
      });
  });
});

describe("markdownToText on a row wider than the header", () => {
  it("refuses instead of dropping the extra cells", () => {
    [
      "|A|\n|---|\n| |○| |",
      "|A|B|\n|---|---|\n|a|b|\n|c|d|e|",
      "> |A|\n> |---|\n> |x|y|",
      "- |A|\n  |---|\n  |x|y|",
      // A table may interrupt a paragraph; the wrapped rule must keep that.
      "intro\n|A|\n|---|\n|x|y|",
      // markdown-it splits a code span at a pipe too, so its second half would vanish.
      "|A|\n|---|\n|`a|b`|",
    ].forEach(refusesExtraCells);
  });

  it("reads rows as wide as the header or narrower, and an escaped pipe as an escaped pipe in the cell", () => {
    assert.equal(markdownToText("|A|B|\n|---|---|\n|a|b|\n|c|"), "A | B \\\na | b \\\nc | \\");
    assert.equal(markdownToText("|A|\n|---|\n|a\\|b|"), "A \\\na\\|b \\");
    assert.equal(markdownToText("A|B\n-|-\na|b"), "A | B \\\na | b \\");
    // The quote and bullet marks before a row are not cells.
    assert.equal(markdownToText("> |A|B|\n> |---|---|\n> |x|y|"), "A | B \\\nx | y \\");
    assert.equal(markdownToText("- |A|B|\n  |---|---|\n  |x|y|"), "A | B \\\nx | y \\");
  });
});

describe("markdownToText on this repository's own documents", () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  ["README.md", "docs/guide.md"].forEach((name) => {
    it(`reads ${name} without stopping`, () => {
      assert.doesNotThrow(() => markdownToText(readFileSync(path.join(root, name), "utf8")));
    });
  });
});
