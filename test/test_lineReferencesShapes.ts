import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { articleStructure } from "../src/core/articleHeads.js";
import { articleNumber } from "../src/core/articleNumber.js";
import { cutLines, lineDependencies } from "../src/core/lineDependencies.js";
import { withoutArticleMentions } from "../src/core/lineMentions.js";

// Lines are written with / between them, so each case reads as one line of text.
const articlesOf = (text: string) => splitArticles(text.split("/").join("\n"));

const missedBy = (text: string, line: number, targets: number[]): number[] => {
  const spans = lineDependencies(articlesOf(text))[line] ?? [];
  return targets.filter(
    (target) => !spans.some((span) => span.from <= target && target <= span.to),
  );
};

const assertNames = (text: string, line: number, targets: number[]): void =>
  assert.deepEqual(missedBy(text, line, targets), [], text);

const headsOf = (text: string): string[] =>
  articleStructure(articlesOf(text)).heads.map((head) => `${head.label}${head.plain ? "" : "?"}`);

describe("lines that look like heads but cite one", () => {
  it("reads an item that opens with 第N条 as a citation, inside the article above it", () => {
    const text =
      "第1条 甲。/第2条 手続。/第3条 記録。/第4条 次の各号に掲げる条を準用する。/① 第1条。/② 第2条。";
    assert.deepEqual(headsOf(text), ["第1条", "第2条", "第3条", "第4条"]);
    assertNames(text, 4, [0]);
    assertNames(text, 3, [4, 5]);
  });

  it("doubts 第1条の一部 and 第1条（支給）とする as heads, and names 第1条 from them", () => {
    assertNames("第1条 申請。/２ 甲。/第2条 本規程/第1条の一部を改正する。", 3, [0, 1]);
    assertNames("第1条 申請。/第2条 参照先は本規程/第1条（支給）とする。", 2, [0]);
  });

  it("names every article with the number of a doubtful head, whatever branch the reader split off", () => {
    const text =
      "第1条 申請。/第1条の2 支給。/２ 甲。/第2条 根拠は、/第1条の2 3日以内の届出とする。/第3条 終了。";
    assertNames(text, 4, [0, 1, 2]);
  });

  it("keeps a head plain when its words start with 各自, but not with a cited 各号 or 以下", () => {
    assert.deepEqual(headsOf("第1条 甲。/第2条 各自申請する。/第3条 以下同じ。"), [
      "第1条",
      "第2条",
      "第3条?",
    ]);
    assert.deepEqual(headsOf("第1条 甲。/第2条 各号の者とする。"), ["第1条", "第2条?"]);
  });
});

describe("reference words read in full", () => {
  it("lets the farthest of several 前N条 and 前各条 count", () => {
    assertNames(
      "第1条 甲。/第2条 支給。/第3条 記録。/第4条 前二条を適用し、前各条を準用する。",
      3,
      [0, 1, 2],
    );
    assertNames(
      "第1条 甲。/第2条 支給。/第3条 記録。/第4条 前各条を適用し、前三条を準用する。",
      3,
      [0, 1, 2],
    );
  });

  it("lets a range name the lines between its ends", () => {
    assertNames(
      "第1条 支給。/第2条 甲。/第3条 記録。/第4条 第1条から第3条までを準用する。",
      3,
      [1],
    );
    assertNames("第1条 支給。/第2条 甲。/第3条 記録。/第4条 前条から第1条までを除く。", 3, [1]);
  });

  it("lets ただし after a list name the whole list", () => {
    assertNames(
      "第1条 次の者とする。/① 甲。/② 職員。/ただし、休職者は除く。/第2条 その他。",
      3,
      [0, 1, 2],
    );
  });

  it("lets 同条 in a sentence begun on an earlier line name any line", () => {
    const text =
      "第1条 甲。/第2条 手続。/第3条 記録。/第4条 本規程第1条に規定する者/（第2条に該当する者を除く。）は、同条の手続による。";
    assertNames(text, 4, [0]);
  });

  it("reads 一〇 written digit by digit as 10", () => {
    assert.equal(articleNumber("一〇"), 10);
    assert.equal(articleNumber("二〇五"), 205);
    assert.equal(articleNumber("十一"), 11);
    assertNames("第10条 甲。/第11条 第一〇条による。", 1, [0]);
  });
});

describe("words a line break cuts", () => {
  const cutsOf = (text: string): number[] => [...cutLines(articlesOf(text))];

  it("sees a break inside any word the reading looks for", () => {
    [
      ["第1条 次の各/号の者に支給する。/① 甲。", [0, 1]],
      ["第1条 支給。/第1条の2 甲。/第2条 規程第1条/の2に従う。", [2, 3]],
      ["第1条 支給。/第1条の2 甲。/第2条 規程第1条の/2に従う。", [2, 3]],
      ["第1条 甲。/第2条 本規程1/条による。", [1, 2]],
      ["第1条 甲。/乙とする。な/お丙とする。", [1, 2]],
      ["第1条 次のいず/れかに当たる者。", [0, 1]],
      ["第1条 甲。/第2条 前/二/条による。", [1, 2, 3]],
      ["第1条 次の/いず/れかに当たる者。", [0, 1, 2]],
      ["第1条 甲。/第2条/の2による。", [1, 2]],
    ].forEach(([text, lines]) => assert.deepEqual(cutsOf(String(text)), lines, String(text)));
  });

  it("lets both pieces of a cut word name any line", () => {
    const text = "第1条 甲。/第2条 これは前/条に従う。/第3条 終了。";
    const all = (line: number) =>
      lineDependencies(articlesOf(text))[line]?.some((span) => span.from === 0 && span.to === 3);
    assert.deepEqual([all(1), all(2)], [true, true]);
  });

  it("sees no cut where each line holds its words whole", () => {
    [
      "第1条 甲。/第2条 前条による。",
      "第1条 次の者。/① 社員/② 契約社員/第2条 本条例による。",
      "第1条 10/条件を満たす。",
    ].forEach((text) => assert.deepEqual(cutsOf(text), [], text));
  });
});

describe("long runs of spaces", () => {
  // A run of spaces a pattern can split between several places makes the work grow far faster than the run.
  const RUN = 3000;
  const LIMIT_MS = 1000;

  it("reads a mention followed by a long run of spaces without slowing down", () => {
    const text = `第1条${" ".repeat(RUN)}1`;
    const started = Date.now();
    assert.equal(withoutArticleMentions(text), `\u0000${" ".repeat(RUN)}1`);
    lineDependencies(articlesOf(`第1条 甲。/第2条 第1条${" ".repeat(RUN)}1による。`));
    assert.ok(Date.now() - started < LIMIT_MS);
  });
});

describe("ranges", () => {
  const PREFIX = "第1条 甲。/第2条 乙。/第3条 丙。/";

  it("names the lines between the ends of a range, however its start is written", () => {
    [
      `${PREFIX}第4条 次に、/第1条から第3条までを準用する。`,
      `${PREFIX}第4条 前条か/ら第1条までを除く。`,
      `${PREFIX}第4条 第1条（甲）から第3条（丙）までを準用する。`,
      `${PREFIX}第4条 本規程第1条各号から第3条まで。`,
      `${PREFIX}第4条 第1条本文から第3条までを準用する。`,
    ].forEach((text) => assertNames(text, articlesOf(text).length - 1, [1]));
  });

  it("reads から after anything but a reference as no range", () => {
    assert.deepEqual(lineDependencies(articlesOf("第1条 甲。/第2条 前条の日から適用する。"))[1], [
      { from: 0, to: 0 },
    ]);
  });
});

describe("structure the reading cannot be sure of", () => {
  it("names every line from a document with a head the reader did not label", () => {
    assertNames("第一〇条 申請。/２ 届出。/第十一条 第10条による。", 2, [0, 1]);
  });

  it("doubts a head followed by a list mark or a pinpoint, and names the article it cites", () => {
    const listed =
      "第1条 支給。/２ 申請。/第2条 記録。/第3条 本規程/第１条、同第2条を準用する。/２ 前項による。";
    assertNames(listed, 4, [0, 1, 2]);
    assertNames(listed, 5, [3, 4]);
    assertNames(
      "第1条 支給。/２ 申請。/第2条 記録。/第3条 本規程/第1条本文を準用する。",
      4,
      [0, 1],
    );
  });

  it("keeps an item that reads 附則 inside its article, while 附則 on its own line starts over", () => {
    assertNames("第1条 甲。/第2条 乙。/第3条 次の各号を添付する。/① 附則/② 別表", 2, [3, 4]);
    assert.deepEqual(headsOf("第1条 甲。/附則/第1条 施行。"), ["第1条", "第1条"]);
  });

  it("sees a cut after a character outside the basic plane", () => {
    assertNames("第1条 支給。/第2条 記録。/第3条 𠮷田は前/条に従う。", 3, [1]);
  });

  const LONG_RUN = 200;
  it("sees a cut word spread over a long run of spaces", () => {
    const text = `第1条 甲。/第1条の2 支給。/第2条 本規程第1${" ".repeat(LONG_RUN)}条/の2による。`;
    assertNames(text, 2, [1]);
    assertNames(text, 3, [1]);
  });

  it("names every line from a document where a head may be cut", () => {
    const text = "第1条 申請。/第2条 次条による。/第3/条 支給。/２ 清算。/第4条 前条による。";
    assertNames(text, 1, [2, 3, 4]);
    assertNames(text, 5, [2, 3, 4]);
  });
});

describe("words before the line", () => {
  it("reads a numbered ただし as leaning on the paragraph before", () => {
    assertNames("第1条 甲。/第2条 乙。/２ ただし、学生を除く。", 2, [1]);
  });

  it("reads 同条 after a sentence that runs on past a 。 in brackets as naming anything", () => {
    assertNames(
      "第1条 甲。/第2条 乙。/第3条 丙。/第4条 第1条の者（/第2条及び第3条の者を除く。）は同条に従う。",
      4,
      [0],
    );
    assertNames(
      "第1条 甲。/第2条 乙。/第3条 丙。/第4条 第1条の者（未成年を除く。/また、第2条の者も除く。）は同条に従う。",
      4,
      [0],
    );
  });

  it("counts no more earlier articles than there are", () => {
    ["前百条", "前9999999999条"].forEach((words) =>
      assert.deepEqual(lineDependencies(articlesOf(`第1条 甲。/第2条 ${words}による。`))[1], [
        { from: 0, to: 0 },
      ]),
    );
  });
});
