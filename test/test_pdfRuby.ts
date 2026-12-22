import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { pageTextWithoutRuby, type PdfTextRun } from "../src/core/pdfRuby.js";
import { readDocumentText } from "../src/node/readDocument.js";
import { createRandom, seedFromEnv } from "./helpers.js";
import { japanesePdf, type JapaneseRun } from "./pdfFiles.js";

const BODY = 12;
const RUBY = 6;

const run = (str: string, x: number, y: number, height = BODY, width = BODY * str.length) => ({
  str,
  x,
  y,
  width,
  height,
  hasEOL: false,
});
const lineBreak = (x: number, y: number): PdfTextRun => ({ ...run("", x, y, 0, 0), hasEOL: true });

// The shape pdf.js reports for 「開梱」 with 「こん」 over 梱, then the rest of the line.
const rubyOn = (ruby: Partial<PdfTextRun>, after: PdfTextRun[]): PdfTextRun[] => [
  run("開梱", 100, 500),
  lineBreak(112, 511),
  { ...run("こん", 112, 511, RUBY), ...ruby },
  ...after,
];
const restOfLine = [lineBreak(124, 500), run("作業", 124, 500)];

describe("pageTextWithoutRuby", () => {
  it("drops furigana and the breaks around it when the line goes on", () => {
    assert.equal(pageTextWithoutRuby(rubyOn({}, restOfLine)), "開梱作業");
  });

  it("keeps one break when the text after the furigana starts a new line", () => {
    const nextLine = [lineBreak(20, 480), run("次の行", 20, 480)];
    assert.equal(pageTextWithoutRuby(rubyOn({}, nextLine)), "開梱\n次の行");
  });

  it("drops katakana furigana", () => {
    assert.equal(pageTextWithoutRuby(rubyOn({ str: "コン" }, restOfLine)), "開梱作業");
  });

  it("keeps one break when the furigana ends the page", () => {
    assert.equal(pageTextWithoutRuby(rubyOn({ hasEOL: true }, [])), "開梱\n");
  });

  it("keeps the furigana's own break when the next line follows with no break run", () => {
    const nextLine = [run("次の行", 20, 480)];
    assert.equal(pageTextWithoutRuby(rubyOn({ hasEOL: true }, nextLine)), "開梱\n次の行");
  });

  it("joins the line when the furigana's own break is all that splits it", () => {
    const sameLine = [run("作業", 124, 500)];
    assert.equal(pageTextWithoutRuby(rubyOn({ hasEOL: true }, sameLine)), "開梱作業");
  });

  const kept: [string, Partial<PdfTextRun>][] = [
    ["text as large as the line", { height: BODY }],
    ["small text that is not kana", { str: "注一" }],
    ["kana mixed with other characters", { str: "こん1" }],
    ["small kana below the line", { y: 495 }],
    ["small kana on the line", { y: 500 }],
    ["small kana far above the line", { y: 530 }],
    ["small kana past the run's right end", { x: 124 }],
    ["small kana before the run", { x: 90 }],
    ["small kana with no size", { height: 0 }],
  ];
  kept.forEach(([name, change]) => {
    it(`keeps ${name}`, () => {
      const text = pageTextWithoutRuby(rubyOn(change, restOfLine));
      assert.ok(text.includes(change.str ?? "こん"), text);
    });
  });

  it("adds no break where pdf.js reported none", () => {
    const runs = [run("開梱", 100, 500), run("こん", 112, 511, RUBY), run("次の行", 20, 480)];
    assert.equal(pageTextWithoutRuby(runs), "開梱次の行");
  });

  it("keeps small kana that comes first on the page", () => {
    assert.equal(pageTextWithoutRuby([run("こん", 0, 10, RUBY), run("本文", 0, 0)]), "こん本文");
  });

  it("returns an empty page as empty", () => {
    assert.equal(pageTextWithoutRuby([]), "");
  });
});

const joinedAsUnpdf = (runs: readonly PdfTextRun[]): string =>
  runs.map((item) => item.str + (item.hasEOL ? "\n" : "")).join("");

const WORDS = ["", " ", "第一条", "こん", "コン", "注", "2", "とする。"];
const SIZES = [0, 6, 7.2, 12];
const RUN_COUNT_LIMIT = 12;
const COORDINATE_LIMIT = 40;
const CASES = 3000;

const randomRun = (random: () => number): PdfTextRun => {
  const height = SIZES[Math.floor(random() * SIZES.length)] ?? BODY;
  const str = WORDS[Math.floor(random() * WORDS.length)] ?? "";
  return {
    str,
    x: Math.floor(random() * COORDINATE_LIMIT),
    y: Math.floor(random() * COORDINATE_LIMIT),
    width: height * Array.from(str).length,
    height,
    hasEOL: random() < 0.5,
  };
};

describe("pageTextWithoutRuby on generated pages", () => {
  const seed = seedFromEnv();
  it(`changes nothing when every run is the same size (seed ${seed})`, () => {
    const random = createRandom(seed);
    Array.from({ length: CASES }).forEach(() => {
      const size = SIZES[Math.floor(random() * SIZES.length)] ?? BODY;
      const runs = Array.from({ length: Math.floor(random() * RUN_COUNT_LIMIT) }, () => ({
        ...randomRun(random),
        height: size,
      }));
      assert.equal(pageTextWithoutRuby(runs), joinedAsUnpdf(runs), JSON.stringify(runs));
    });
  });

  it(`only ever removes kana runs and empty breaks (seed ${seed})`, () => {
    const random = createRandom(seed);
    Array.from({ length: CASES }).forEach(() => {
      const runs = Array.from({ length: Math.floor(random() * RUN_COUNT_LIMIT) }, () =>
        randomRun(random),
      );
      const kept = pageTextWithoutRuby(runs).replace(/[\nこんコン]/gu, "");
      assert.equal(kept, joinedAsUnpdf(runs).replace(/[\nこんコン]/gu, ""), JSON.stringify(runs));
    });
  });
});

describe("reading a PDF with furigana", () => {
  const read = async (runs: readonly JapaneseRun[]): Promise<string> => {
    const dir = mkdtempSync(path.join(tmpdir(), "tadashi-ruby-"));
    try {
      const file = path.join(dir, "ruby.pdf");
      writeFileSync(file, japanesePdf(runs), "latin1");
      return await readDocumentText(file);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const line = (ruby: Partial<JapaneseRun>): JapaneseRun[] => [
    { size: BODY, x: 20, y: 100, text: "第一条　荷物の開梱" },
    { size: RUBY, x: 119, y: 111, text: "こん", ...ruby },
    { size: BODY, x: 140, y: 100, text: "作業をします。" },
  ];

  it("leaves the furigana out of the sentence", async () => {
    assert.equal(await read(line({})), "第一条 荷物の開梱作業をします。");
  });

  it("keeps small kana that is not over the text", async () => {
    assert.match(await read(line({ y: 92 })), /こん/u);
  });
});
