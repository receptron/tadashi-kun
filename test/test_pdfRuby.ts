import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { isSquare, isUpright, pageTextWithoutRuby, type PdfTextRun } from "../src/core/pdfRuby.js";
import { scannedPageNumbersKept, type PageContent } from "../src/core/pdfText.js";
import { readDocumentText } from "../src/node/readDocument.js";
import { createRandom, seedFromEnv } from "./helpers.js";
import { japanesePdf, type JapaneseRun } from "./pdfFiles.js";

const BODY = 12;
const RUBY = 6;
const QUARTER_TURN = 90;
const SCALED_UNIT = 20;

const run = (str: string, x: number, y: number, height = BODY): PdfTextRun => ({
  str,
  x,
  y,
  width: height * Array.from(str).length,
  height,
  hasEOL: false,
  upright: true,
  square: true,
  pointsPerUnit: 1,
});
const lineBreak = (x: number, y: number): PdfTextRun => ({
  ...run("", x, y, 0),
  hasEOL: true,
});
const joinedAsUnpdf = (runs: readonly PdfTextRun[]): string =>
  runs.map((item) => item.str + (item.hasEOL ? "\n" : "")).join("");

// The shape pdf.js reports for 「開梱」 with 「こん」 over 梱, then what follows.
const base = run("開梱", 100, 500);
const reading = run("こん", 112, 511, RUBY);
const page = (ruby: Partial<PdfTextRun>, after: PdfTextRun[], first = base): PdfTextRun[] => [
  first,
  lineBreak(112, 511),
  { ...reading, ...ruby },
  ...after,
];
// pdf.js reports a break before furigana: it jumps back left and well up.
const gap = lineBreak(112, 511);
const restOfLine = [lineBreak(124, 500), run("作業", 124, 500)];
const nextLine = [lineBreak(20, 480), run("次の行", 20, 480)];

const droppedCases: [string, PdfTextRun[], string][] = [
  ["and joins the line it split", page({}, restOfLine), "開梱作業"],
  ["and keeps one break before a new line", page({}, nextLine), "開梱\n次の行"],
  ["written in katakana", page({ str: "コン" }, restOfLine), "開梱作業"],
  [
    "spaced a little wider than tall, as in the public PDF",
    page({ width: 12.48 }, restOfLine),
    "開梱作業",
  ],
  ["at the end of the page, keeping its break", page({ hasEOL: true }, []), "開梱\n"],
  [
    "whose own break is all that splits two lines",
    page({ hasEOL: true }, [run("次の行", 20, 480)]),
    "開梱\n次の行",
  ],
  [
    "whose own break is all that splits one line",
    page({ hasEOL: true }, [run("作業", 124, 500)]),
    "開梱作業",
  ],
  [
    "and the base's own break when the line goes on",
    page({}, restOfLine, { ...base, hasEOL: true }),
    "開梱作業",
  ],
  [
    "keeping one break when the base and the gap both carry one",
    page({}, nextLine, { ...base, hasEOL: true }),
    "開梱\n次の行",
  ],
  [
    "split into fragments over one base",
    [base, gap, run("こ", 112, 511, RUBY), run("ん", 118, 511, RUBY), ...restOfLine],
    "開梱作業",
  ],
  [
    "joining text back at the left on the base line, as pdf.js does without the reading",
    page({}, [lineBreak(20, 500), run("別の段", 20, 500)]),
    "開梱別の段",
  ],
  [
    "keeping the base's own break when nothing else carries one",
    [{ ...base, hasEOL: true }, reading, run("次の行", 20, 480)],
    "開梱\n次の行",
  ],
  [
    "keeping the break before the next line under the base",
    page({}, [lineBreak(124, 480), run("次の行", 124, 480)]),
    "開梱\n次の行",
  ],
  [
    "keeping the break before sideways text on the base line",
    page({}, [lineBreak(124, 500), { ...run("作業", 124, 500), upright: false }]),
    "開梱\n作業",
  ],
  [
    "over the last character of a longer run",
    [
      run("荷造り及び開梱", 100, 500),
      lineBreak(172, 511),
      run("こん", 172, 511, RUBY),
      run("に要する", 184, 500),
    ],
    "荷造り及び開梱に要する",
  ],
  [
    "joining a distant column on the base line with a space, as pdf.js does without the reading",
    page({}, [lineBreak(350, 500), run("第二条", 350, 500)]),
    "開梱 第二条",
  ],
  [
    "read over two characters",
    [base, gap, run("かいこん", 100, 511, RUBY), ...restOfLine],
    "開梱作業",
  ],
  [
    "but not small text right after it that is not kana",
    [base, gap, reading, run("注", 124, 511, RUBY)],
    "開梱注",
  ],
  [
    "but not kana on another baseline after it",
    [base, gap, reading, run("さ", 124, 513, RUBY)],
    "開梱\nさ",
  ],
  ["but not kana overlapping it", [base, gap, reading, run("さ", 120, 511, RUBY)], "開梱\nさ"],
  [
    "but not a smaller mark beside the base after it",
    [base, gap, reading, run("ア", 125, 511, 4), ...restOfLine],
    "開梱ア\n作業",
  ],
  [
    "but not a mark of the same size beside the base after it",
    [base, gap, reading, run("ア", 124, 511, RUBY), ...restOfLine],
    "開梱ア\n作業",
  ],
  [
    "but not a reading that starts beside the base",
    [
      run("承", 100, 500),
      lineBreak(94, 511),
      run("し", 94, 511, RUBY),
      run("ょう", 100, 511, RUBY),
      run("認", 112, 500),
    ],
    "承\nしょう認",
  ],
  [
    "joining text a character away on the base line with a space",
    page({}, [lineBreak(136, 500), run("作業", 136, 500)]),
    "開梱 作業",
  ],
  [
    "joining text after the small gap measured in real PDFs",
    page({}, [lineBreak(124.96, 500), run("作業", 124.96, 500)]),
    "開梱作業",
  ],
  [
    "joining an article that starts right at the base's end, as pdf.js does without the reading",
    page({}, [lineBreak(124, 500), run("第二条", 124, 500)]),
    "開梱第二条",
  ],
  [
    "joining text that starts with a space on the base line",
    page({}, [lineBreak(124, 500), run(" ", 124, 500), run("別の段", 350, 500)]),
    "開梱 別の段",
  ],
  ["but not kana after a gap", [base, gap, reading, run("さ", 140, 511, RUBY)], "開梱 さ"],
];
describe("pageTextWithoutRuby drops furigana", () => {
  droppedCases.forEach(([name, runs, expected]) => {
    it(name, () => assert.equal(pageTextWithoutRuby(runs), expected));
  });
});

const keptCases: [string, Partial<PdfTextRun>, PdfTextRun?][] = [
  ["text as large as the line", { height: BODY, width: BODY * 2, x: 106 }],
  ["text not much smaller than the line", { height: 10, width: 20, x: 108 }],
  ["small kana running past the run's right end", { str: "こんぽうさぎ", x: 100, width: 36 }],
  ["small kana running past the run's left end", { str: "こんぽうさぎ", x: 88, width: 36 }],
  ["small text that is not kana", { str: "注一" }],
  ["kana mixed with other characters", { str: "こん1" }],
  ["a lone prolonged sound mark", { str: "ー", width: RUBY }],
  ["a raised mark beside the text", { str: "ア", x: 123, y: 501, width: RUBY }],
  ["a mark rising a little", { str: "ア", x: 110, y: 501, width: RUBY }],
  ["a raised mark over the text", { str: "ア", x: 115, y: 507, width: RUBY }],
  ["small words in the row above", { str: "ただし", x: 103, y: 516, width: RUBY * 3 }],
  ["small kana below the line", { y: 495 }],
  ["small kana far above the line", { y: 530 }],
  ["small kana off the middle of the characters", { x: 116 }],
  ["small kana reaching well past the run", { str: "ただし", x: 123, width: RUBY * 3 }],
  ["small kana before the run", { x: 80 }],
  ["small kana with no width", { width: 0, x: 118 }],
  ["small kana with no size", { height: 0 }],
  ["small kana that is not upright", { upright: false }],
  ["small kana stretched sideways", { square: false }],
  ["small kana over a base stretched sideways", {}, { ...base, square: false }],
  ["small kana over an upright-less base", {}, { ...base, upright: false }],
  ["small kana over a run with no width", { x: 94 }, { ...base, width: 0 }],
  [
    "a reading far wider than its character",
    { str: "こんぽうさぎょう", x: 82, width: 48 },
    run("承", 100, 500),
  ],
  ["small kana over kana", {}, run("あい", 100, 500)],
  ["small kana over a run with half-width characters", {}, run("1条かな", 100, 500)],
  ["a mark in the same run as a reading, past the base's right end", { str: "こんア", width: 18 }],
  ["a mark in the same run as a reading, before the base", { str: "アこん", x: 94, width: 18 }],
  [
    "a mark over kana in proportional text",
    { str: "ア", x: 137, width: RUBY },
    { ...run("手数料の額にかかわらず", 100, 500), width: 100.5 },
  ],
  ["a reading over squeezed text", { x: 106, width: 6 }, { ...base, width: 12 }],
  [
    "a reading over a character inside a longer run",
    { x: 172 },
    run("荷造り及び開梱に要する", 100, 500),
  ],
  [
    "a reading with a mark over the next character",
    { str: "こんア", x: 100, width: 17 },
    run("梱の", 100, 500),
  ],
  [
    "a mark over kana in a proportional run that is nearly full width",
    { str: "ア", x: 151, width: RUBY },
    { ...run("ただし、額の算定に当たっては次の各号による。", 100, 500), width: 252 },
  ],
  [
    "a reading with a mark over the kana before it",
    { str: "アこん", x: 107, width: 17 },
    run("の梱", 100, 500),
  ],
  [
    "a reading whose first character may sit over the kana before it",
    { str: "アこん", x: 109.5, width: 16 },
    run("の梱", 100, 500),
  ],
  [
    "a reading over several kanji at the end of a mixed run, with a mark before it",
    { str: "アついかりょうきん", x: 91, width: 47 },
    { ...run("荷物の移動に伴う追加料金", 0, 500), width: 138 },
  ],
  [
    "a mark over a run with half-width katakana",
    { str: "ア", x: 136, width: RUBY },
    { ...run("ﾚﾝﾀﾙ料のみ", 100, 500), width: 60 },
  ],
];

describe("pageTextWithoutRuby keeps text that is not furigana", () => {
  keptCases.forEach(([name, change, first]) => {
    it(`keeps ${name}`, () => {
      const runs = page(change, restOfLine, first);
      assert.equal(pageTextWithoutRuby(runs), joinedAsUnpdf(runs));
    });
  });
});

describe("pageTextWithoutRuby keeps marks that are not part of one reading", () => {
  it("keeps a mark over the kana before a reading, as its own run", () => {
    const runs = [
      run("の梱", 100, 500),
      lineBreak(107, 511),
      run("ア", 107, 511, 5),
      run("こん", 112, 511, RUBY),
    ];
    assert.equal(pageTextWithoutRuby(runs), joinedAsUnpdf(runs));
  });

  it("keeps a reading split into fragments that overhang its character", () => {
    const runs = [
      run("承", 100, 500),
      lineBreak(97, 511),
      run("し", 97, 511, RUBY),
      run("ょ", 103, 511, RUBY),
      run("う", 109, 511, RUBY),
      lineBreak(112, 500),
      run("認", 112, 500),
    ];
    assert.equal(pageTextWithoutRuby(runs), joinedAsUnpdf(runs));
  });

  it("keeps a mark before a reading over several kanji at the end of a mixed run", () => {
    const runs = [
      { ...run("荷物の移動に伴う追加料金", 0, 500), width: 138 },
      lineBreak(91, 511),
      run("ア", 91, 511, 5),
      { ...run("ついかりょうきん", 96, 511, 5.25), width: 42 },
    ];
    assert.equal(pageTextWithoutRuby(runs), joinedAsUnpdf(runs));
  });

  it("keeps a smaller mark set before a reading on a lower baseline", () => {
    const runs = [
      run("の梱", 100, 500),
      lineBreak(111, 510),
      { ...run("ア", 111, 510, 3) },
      { ...run("こん", 114, 511, 5), width: 10 },
    ];
    assert.equal(pageTextWithoutRuby(runs), joinedAsUnpdf(runs));
  });

  it("keeps a larger mark set after a reading, and drops the reading alone", () => {
    const runs = [
      run("梱", 100, 500),
      lineBreak(103, 511),
      { ...run("こ", 103, 511, 5), width: 5 },
      run("ア", 108, 511, 6.5),
    ];
    assert.equal(pageTextWithoutRuby(runs), "梱\nア");
  });
});

const tiny = (str: string, x: number): PdfTextRun => ({
  ...run(str, x, 153.5, 0.5),
  width: 0.5 * Array.from(str).length,
});

describe("pageTextWithoutRuby keeps readings whose fragments disagree", () => {
  it("keeps a raised mark pdf.js put on the base's line, which it never does for furigana", () => {
    const runs = [{ ...run("荷物梱", 100, 150), width: 36 }, run("ア", 127, 161, RUBY)];
    assert.equal(pageTextWithoutRuby(runs), joinedAsUnpdf(runs));
  });

  it("keeps small kana whose run goes on in larger text, as its advance shows", () => {
    const runs = [
      { ...run("手数料", 100, 150), width: 36 },
      lineBreak(103, 163),
      { ...run("ただし", 103, 163, RUBY), width: 30 },
    ];
    assert.equal(pageTextWithoutRuby(runs), joinedAsUnpdf(runs));
  });

  it("keeps small kana whose run ends in one larger character", () => {
    const runs = [
      { ...run("手数料", 100, 150), width: 36 },
      lineBreak(100, 161),
      { ...run("そのほかア", 100, 161, RUBY), width: 36 },
    ];
    assert.equal(pageTextWithoutRuby(runs), joinedAsUnpdf(runs));
  });
});

const LARGE_UNIT = 20;
const inLargeUnits = (str: string, x: number, y: number, height: number): PdfTextRun => ({
  ...run(str, x, y, height),
  pointsPerUnit: LARGE_UNIT,
});

describe("pageTextWithoutRuby measures its tolerances in points", () => {
  it("keeps a reading overhanging by more than a point on a page in large units", () => {
    const runs = [
      inLargeUnits("梱", 10, 25, 0.6),
      lineBreak(9.92, 25.55),
      inLargeUnits("こん", 9.92, 25.55, 0.3),
    ];
    assert.equal(pageTextWithoutRuby(runs), joinedAsUnpdf(runs));
  });

  it("keeps fragments overlapping by more than a point on a page in large units", () => {
    const runs = [
      inLargeUnits("梱", 10, 25, 0.6),
      lineBreak(10, 25.55),
      inLargeUnits("こ", 10, 25.55, 0.3),
      inLargeUnits("ん", 10.22, 25.55, 0.3),
    ];
    assert.equal(pageTextWithoutRuby(runs), joinedAsUnpdf(runs));
  });
});

describe("pageTextWithoutRuby measures a reading over all its fragments", () => {
  it("keeps kana over the character before when a later fragment starts further left", () => {
    const runs = [
      { ...run("の梱", 100, 150, 4), width: 8 },
      lineBreak(103, 153.5),
      tiny("ア", 103),
      tiny("イウエオカキクケコ", 102.5),
    ];
    assert.equal(pageTextWithoutRuby(runs), joinedAsUnpdf(runs));
  });

  it("keeps a small reading whose first kana sits over the character before", () => {
    const runs = [
      { ...run("の梱", 100, 150, 4), width: 8 },
      lineBreak(103, 153.5),
      { ...run("アこんぽう", 103, 153.5, 1), width: 5 },
    ];
    assert.equal(pageTextWithoutRuby(runs), joinedAsUnpdf(runs));
  });

  it("keeps kana off centre when an earlier fragment ends past the last one", () => {
    const runs = [
      { ...run("の梱", 100, 150, 4), width: 8 },
      lineBreak(105.6, 153.5),
      tiny("アイウエオカ", 105.6),
      tiny("キ", 107.7),
    ];
    assert.equal(pageTextWithoutRuby(runs), joinedAsUnpdf(runs));
  });

  it("keeps a reading whose fragments drift in size, so a larger mark at the end is not taken in", () => {
    const fragment = (str: string, x: number, height: number): PdfTextRun => ({
      ...run(str, x, 511, height),
      width: height,
    });
    const runs = [
      run("開梱", 100, 500),
      lineBreak(100, 511),
      fragment("か", 100, 4),
      fragment("い", 104, 4.35),
      fragment("こ", 108.35, 4.75),
      fragment("ん", 113.1, 5.2),
      fragment("ア", 118.3, 5.7),
    ];
    assert.equal(pageTextWithoutRuby(runs), joinedAsUnpdf(runs));
  });

  it("keeps small kana that comes first on the page", () => {
    const runs = [run("こん", 0, 10, RUBY), run("本文", 0, 0)];
    assert.equal(pageTextWithoutRuby(runs), "こん本文");
  });

  it("returns an empty page as empty", () => {
    assert.equal(pageTextWithoutRuby([]), "");
  });
});

const pairedLayouts: [string, JapaneseRun[]][] = [
  ["text right after the base", [{ size: 12, x: 160, y: 150, text: "作業をします。" }]],
  ["an article right after the base", [{ size: 12, x: 160, y: 150, text: "第二条参照。" }]],
  ["text a character away", [{ size: 12, x: 172, y: 150, text: "作業をします。" }]],
  ["a distant column", [{ size: 12, x: 300, y: 150, text: "料金不要" }]],
  ["the next line", [{ size: 12, x: 100, y: 130, text: "作業をします。" }]],
  ["an article set two points lower", [{ size: 12, x: 160.2, y: 148, text: "第二条参照。" }]],
  ["an article set higher after a gap", [{ size: 12, x: 172, y: 165, text: "第二条参照。" }]],
  [
    "an article just past pdf.js's backward step",
    [{ size: 12, x: 157.6, y: 143, text: "第二条参照。" }],
  ],
  ["text exactly at pdf.js's space threshold", [{ size: 12, x: 161.224, y: 150, text: "作業" }]],
  [
    "an article squeezed sideways right after the base",
    [{ size: 12, x: 160, y: 150, text: "第二条参照。", scale: 80 }],
  ],
  [
    "text back at the left margin on the base line",
    [{ size: 12, x: 20, y: 150, text: "作業をするときの料金はいただきません。" }],
  ],
  [
    "text back at the left margin, seven points lower",
    [{ size: 12, x: 20, y: 143, text: "作業をするときの料金はいただきません。" }],
  ],
  ["text just inside pdf.js's space threshold", [{ size: 12, x: 161.21, y: 150, text: "作業" }]],
  ["text just past pdf.js's space threshold", [{ size: 12, x: 161.24, y: 150, text: "作業" }]],
];

describe("isSquare", () => {
  const cases: [string, number[], boolean][] = [
    ["text scaled the same both ways", [BODY, 0, 0, BODY, 1, 2], true],
    ["text stretched sideways", [BODY * 1.5, 0, 0, BODY, 1, 2], false],
    ["text squeezed sideways", [BODY * 0.5, 0, 0, BODY, 1, 2], false],
    ["a transform without scales", [], false],
  ];
  cases.forEach(([name, transform, expected]) => {
    it(`${expected ? "accepts" : "refuses"} ${name}`, () =>
      assert.equal(isSquare(transform), expected));
  });
});

describe("isUpright", () => {
  const cases: [string, string, number[], boolean][] = [
    ["horizontal text", "ltr", [BODY, 0, 0, BODY, 1, 2], true],
    ["vertical text", "ttb", [BODY, 0, 0, BODY, 1, 2], false],
    ["right-to-left text", "rtl", [BODY, 0, 0, BODY, 1, 2], false],
    ["rotated text", "ltr", [0, BODY, -BODY, 0, 1, 2], false],
    ["skewed text", "ltr", [BODY, 0, 3, BODY, 1, 2], false],
    ["sheared text", "ltr", [BODY, 3, 0, BODY, 1, 2], false],
    ["mirrored text", "ltr", [-BODY, 0, 0, BODY, 1, 2], false],
    ["upside-down text", "ltr", [BODY, 0, 0, -BODY, 1, 2], false],
    ["a short transform", "ltr", [BODY, 0, 0, BODY], false],
    ["a position that is not a number", "ltr", [BODY, 0, 0, BODY, Number.NaN, 2], false],
  ];
  cases.forEach(([name, direction, transform, expected]) => {
    it(`${expected ? "accepts" : "refuses"} ${name}`, () =>
      assert.equal(isUpright(direction, transform), expected));
  });
});

const WORDS = ["", " ", "あいう", "こん", "コン", "ー", "A", "2", "ただし"];
const SIZES = [0, 6, 7.2, 12];
const RUN_COUNT_LIMIT = 12;
const COORDINATE_LIMIT = 40;
const CASES = 3000;

const randomRun = (random: () => number, words: readonly string[]): PdfTextRun => {
  const height = SIZES[Math.floor(random() * SIZES.length)] ?? BODY;
  const str = words[Math.floor(random() * words.length)] ?? "";
  return {
    str,
    x: Math.floor(random() * COORDINATE_LIMIT),
    y: Math.floor(random() * COORDINATE_LIMIT),
    width: height * Array.from(str).length,
    height,
    hasEOL: random() < 0.5,
    upright: random() < 0.5,
    square: random() < 0.5,
    pointsPerUnit: 1,
  };
};
const randomPage = (random: () => number, words: readonly string[]): PdfTextRun[] =>
  Array.from({ length: Math.floor(random() * RUN_COUNT_LIMIT) }, () => randomRun(random, words));

describe("pageTextWithoutRuby on generated pages", () => {
  const seed = seedFromEnv();
  it(`changes nothing when no run has a Chinese character to read (seed ${seed})`, () => {
    const random = createRandom(seed);
    Array.from({ length: CASES }).forEach(() => {
      const runs = randomPage(random, WORDS);
      assert.equal(pageTextWithoutRuby(runs), joinedAsUnpdf(runs), JSON.stringify(runs));
    });
  });

  it(`changes nothing when no run is upright (seed ${seed})`, () => {
    const random = createRandom(seed);
    Array.from({ length: CASES }).forEach(() => {
      const runs = randomPage(random, [...WORDS, "開梱", "荷造り"]).map((item) => ({
        ...item,
        upright: false,
      }));
      assert.equal(pageTextWithoutRuby(runs), joinedAsUnpdf(runs), JSON.stringify(runs));
    });
  });

  // A quadratic walk over this many runs takes minutes; a linear one, a moment.
  const LONG_PAGE_REPEATS = 40000;
  const LONG_PAGE_BUDGET_MS = 5000;
  it("reads long pages in linear time", () => {
    const started = performance.now();
    const repeated = Array.from({ length: LONG_PAGE_REPEATS }, () => page({}, restOfLine)).flat();
    assert.equal(pageTextWithoutRuby(repeated), "開梱作業".repeat(LONG_PAGE_REPEATS));
    const plain = Array.from({ length: LONG_PAGE_REPEATS }, () => restOfLine).flat();
    assert.equal(pageTextWithoutRuby(plain), joinedAsUnpdf(plain));
    const longBase = run("梱".repeat(LONG_PAGE_REPEATS), 0, 500);
    const readings = Array.from({ length: LONG_PAGE_REPEATS }, (_, at) =>
      run("こ", at * BODY + RUBY / 2, 511, RUBY),
    );
    const longPage = [longBase, lineBreak(RUBY / 2, 511), ...readings];
    assert.equal(pageTextWithoutRuby(longPage), `${longBase.str}\n`);
    assert.ok(performance.now() - started < LONG_PAGE_BUDGET_MS);
  });
});

describe("scannedPageNumbersKept", () => {
  const scan: PageContent = {
    textLength: 6,
    imageCount: 1,
    imageCoverage: 1,
    text: "梱包\nこんぽう",
  };
  it("refuses a scan whose only text beyond a page number was furigana", () => {
    assert.deepEqual(scannedPageNumbersKept([scan], ["梱包"]), [1]);
  });
  it("refuses a scan judged on the text as read", () => {
    assert.deepEqual(scannedPageNumbersKept([{ ...scan, text: "1", textLength: 1 }], ["1"]), [1]);
  });
  it("refuses a page either reading calls a scan", () => {
    const rawOnly = { ...scan, text: "1", textLength: 1 };
    assert.deepEqual(scannedPageNumbersKept([rawOnly], ["梱包の作業をします"]), [1]);
  });
  it("accepts pages with text kept", () => {
    assert.deepEqual(scannedPageNumbersKept([scan], ["梱包の作業をします"]), []);
  });
});

describe("reading a PDF with furigana", () => {
  const read = async (runs: readonly JapaneseRun[], rotate = 0, userUnit = 1): Promise<string> => {
    const dir = mkdtempSync(path.join(tmpdir(), "tadashi-ruby-"));
    try {
      const file = path.join(dir, "ruby.pdf");
      writeFileSync(file, japanesePdf(runs, rotate, userUnit), "latin1");
      return await readDocumentText(file);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const line = (ruby: Partial<JapaneseRun>): JapaneseRun[] => [
    { size: BODY, x: 20, y: 100, text: "第一条　荷物の開梱" },
    { size: RUBY, x: 116, y: 111, text: "こん", ...ruby },
    { size: BODY, x: 128, y: 100, text: "作業をします。" },
  ];

  it("leaves the furigana out of the sentence", async () => {
    assert.equal(await read(line({})), "第一条 荷物の開梱作業をします。");
  });

  it("keeps the furigana over a base stretched sideways a little", async () => {
    const [baseLine, ...rest] = line({});
    assert.match(await read([{ ...baseLine, scale: 100.8 }, ...rest]), /開梱こん/u);
  });

  it("keeps the furigana of a page turned on its side", async () => {
    assert.match(await read(line({}), QUARTER_TURN), /開梱こん/u);
  });

  pairedLayouts.forEach(([name, after]) => {
    it(`reads ${name} as pdf.js reads the same page without furigana`, async () => {
      const base: JapaneseRun = { size: 12, x: 100, y: 150, text: "荷物の開梱" };
      const reading: JapaneseRun = { size: 6, x: 148.2, y: 161, text: "こん" };
      assert.equal(await read([base, reading, ...after]), await read([base, ...after]));
    });
  });

  it("reads a page in fractional units as pdf.js does, at its exact line threshold", async () => {
    const base: JapaneseRun = { size: 12, x: 100, y: 150, text: "荷物の開梱" };
    const reading: JapaneseRun = { size: 6, x: 148.2, y: 161, text: "こん" };
    const after: JapaneseRun = { size: 12, x: 20, y: 144, text: "第二条参照。" };
    const unit = 1.2;
    assert.equal(await read([base, reading, after], 0, unit), await read([base, after], 0, unit));
  });

  it("measures a page with large units in points", async () => {
    const scaled: JapaneseRun[] = [
      { size: 0.6, x: 10, y: 25, text: "梱" },
      { size: 0.3, x: 10, y: 25.55, text: "こん" },
      { size: 0.6, x: 10, y: 24.1, text: "次の行" },
    ];
    assert.equal(await read(scaled, 0, SCALED_UNIT), "梱\n次の行");
  });

  it("keeps small kana that is not over the text", async () => {
    assert.match(await read(line({ y: 92 })), /こん/u);
  });
});
