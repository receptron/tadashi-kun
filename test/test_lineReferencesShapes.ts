import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { articleStructure } from "../src/core/articleHeads.js";
import { articleNumber } from "../src/core/articleNumber.js";
import { lineDependencies } from "../src/core/lineDependencies.js";
import { unprovenBreaks } from "../src/core/lineBreaks.js";
import { withoutArticleMentions } from "../src/core/lineMentions.js";

// The lines on either side of a break not proved to fall between sentences.
const unprovenSides = (articles: ReturnType<typeof splitArticles>): Set<number> =>
  new Set(unprovenBreaks(articles).flatMap((line) => [line, line + 1]));
const hasLooseBreak = (articles: ReturnType<typeof splitArticles>): boolean =>
  unprovenBreaks(articles).length > 0;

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
  const cutsOf = (text: string): number[] => [...unprovenSides(articlesOf(text))];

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
      // A number alone may also end a cut mention, so the break before it is not proved either.
      ["第1条 甲。/第2条/の2による。", [0, 1, 2]],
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

describe("line breaks that may fall inside a word", () => {
  // Words written the way documents write them; every split point inside one must be seen.
  const PHRASES = [
    ...["前条", "前項", "前号", "前各号", "前二条", "前各条", "同条", "同項", "次条", "次項"],
    ...[
      "本条",
      "当該各号",
      "第1条",
      "第12条",
      "第1条の2",
      "第１条の十",
      "第1条第2項",
      "第3条第1項第2号",
    ],
    ...[
      "次の各号",
      "次に掲げる",
      "次のいずれか",
      "次のとおり",
      "以下の各号",
      "ただし",
      "但し",
      "なお",
    ],
    ...["この場合", "第1条から", "前条から", "第1条本文から", "第1条の規定から", "第1条（甲）から"],
    ...["第1条及び", "第1条若しくは", "第1条ただし書", "第1条柱書"],
    ...["第1条の規定から第3条", "第1条から前条", "第1条の第2項", "第1条の2第1項", "当該条"],
    ...["第1条（支給）第2項", "第1条本文から第3条", "第1条前段から次条", "第1条乃至第3条"],
  ];

  it("sees a break at every point inside every word", () => {
    PHRASES.forEach((phrase) =>
      Array.from(phrase)
        .slice(1)
        .forEach((__, index) => {
          const characters = Array.from(phrase);
          const left = characters.slice(0, index + 1).join("");
          const right = characters.slice(index + 1).join("");
          const text = `第1条 甲。/第2条 申請は${left}/${right}による。`;
          assert.deepEqual([...unprovenSides(articlesOf(text))], [1, 2], text);
        }),
    );
  });

  it("sees a break inside a long title after a reference", () => {
    const text = `第1条 甲。/第2条 乙。/第3条 丙。/第4条 第1条（${"長".repeat(80)}/${"い".repeat(20)}）から第3条までを準用する。`;
    assertNames(text, 3, [1]);
    assertNames(text, 4, [1]);
  });

  it("names the lines between the ends of a range cut at its connector", () => {
    const prefix = "第1条 甲。/第2条 乙。/第3条 丙。/第4条 ";
    [
      `${prefix}第1条本文/から第3条までを準用する。`,
      `${prefix}第1条（甲）か/ら第3条までを準用する。`,
      `${prefix}前条本文か/ら第1条まで。`,
    ].forEach((text) => {
      assertNames(text, 3, [1]);
      assertNames(text, 4, [1]);
    });
  });
});

describe("round three", () => {
  const PREFIX = "第1条 甲。/第2条 乙。/第3条 丙。/第4条 ";

  it("doubts a head that ends at once or is continued by a particle on the next line", () => {
    const listed = `${PREFIX}次の各号に従う。/① 本規程/第二条。/② 通知。`;
    assertNames(listed, 3, [4, 5, 6]);
    assertNames(listed, 5, [1]);
    assertNames(`${PREFIX}申請は本規程/第二条/に従う。/２ 前項に違反した者を除く。`, 6, [3, 4, 5]);
    assertNames(`${PREFIX}申請は本規程/第二条/に従う。`, 4, [1]);
    assertNames(`${PREFIX}本規程/第二条（支給）/に従う。`, 4, [1]);
    assertNames(`${PREFIX}申請は本規程/第二条柱書に従う。`, 4, [1]);
  });

  it("reads a range from the reference after its connector", () => {
    assertNames(`${PREFIX}第1条後段（例外）から第3条までを準用する。`, 3, [1]);
    assertNames(`${PREFIX}第1条の規定から第3条の規定までを準用する。`, 3, [1]);
  });

  it("names every line from a document whose kanji branch the reader cut short", () => {
    assertNames("第1条の一〇 乙。/第2条 第1条の10に従う。/第3条 終。", 1, [0]);
    assertNames("第1条 甲。/第1条の2 支給。/第1条の一〇 乙。/第2条 第1条の10に従う。", 3, [2]);
  });

  it("reads ただし written with spaces left out or put in", () => {
    assertNames("第1条 甲。/第2条 乙。/第3条 支給する。/２ただし、職員を除く。/第4条 終。", 3, [2]);
    assertNames(
      "第1条 甲。/第2条 乙。/第3条 支給する。/２ ただ し、職員を除く。/第4条 終。",
      3,
      [2],
    );
  });

  it("reads 次条 before the first head as naming anything", () => {
    assertNames("次条による。/第1条 乙。/第2条 丙。", 0, [1]);
  });

  it("does not read a number after an open bracket as a paragraph", () => {
    assertNames(`${PREFIX}本規程第2条の者（別表/１ 第1条の者を除く。）は同条に従う。`, 4, [1]);
  });
});

describe("round four", () => {
  const PREFIX = "第1条 甲。/第2条 乙。/第3条 丙。/第4条 ";

  it("names the lines between the ends of a range cut after its connector", () => {
    [
      `${PREFIX}第1条の規定から/第3条の規定までを準用する。`,
      `${PREFIX}第1条の規定から/前条の規定まで。`,
    ].forEach((text) => {
      assertNames(text, 3, [1]);
      assertNames(text, 4, [1]);
    });
  });

  it("sees cuts at the joins of the pieces a reference is built from", () => {
    [
      `${PREFIX}第1条の/第2項による。`,
      `${PREFIX}第1条の2/第1項による。`,
      `${PREFIX}申請は第1条（支給）/第2項による。`,
      `${PREFIX}申請は当該/条に従う。`,
    ].forEach((text) => assert.deepEqual([...unprovenSides(articlesOf(text))], [3, 4], text));
  });

  it("doubts a head followed by a closing quote or nested titles, and names the article", () => {
    assertNames(`${PREFIX}根拠は「本規程/第１条」とする。`, 4, [0]);
    assertNames(`${PREFIX}本規程/第１条（例外（臨時））に従う。`, 4, [0]);
    assertNames(`${PREFIX}根拠は本規程/第１条（支給）（以下「特則」という。）とする。`, 4, [0]);
    assertNames(`${PREFIX}根拠は本規程/第１条（支給の/特則）とする。`, 4, [0]);
    const listed = `${PREFIX}次の各号に従う。/① 本規程/第１条2項による。/② 記録。`;
    assertNames(listed, 5, [0]);
    assertNames(listed, 3, [6]);
  });

  it("reads ranges with a dash or a law name before the end", () => {
    assertNames(`${PREFIX}第1条の規定―第3条の規定を準用する。`, 3, [1]);
    assertNames(`${PREFIX}第1条の規定から本規程第3条の規定まで。`, 3, [1]);
  });

  it("reads words with spaces inside them", () => {
    assertNames("第1条 甲。/第2条 次 に掲げる者。/① 社員。", 1, [2]);
    assertNames(`${PREFIX}第1条の規定か ら第3条の規定まで。`, 3, [1]);
    assertNames(`${PREFIX}本規程/第１条及 び第２条による。`, 4, [0]);
  });

  it("follows a title opened after a reference over every line until it closes", () => {
    const mixed = `${PREFIX}第1条（支給【一般】及び/例外）―第3条を準用する。`;
    assertNames(mixed, 3, [1]);
    assertNames(mixed, 4, [1]);
    const long = `${PREFIX}第1条（支給/対象/者/一覧）から第3条を準用する。`;
    [3, 4, 5, 6].forEach((line) => assertNames(long, line, [1]));
  });

  it("does not read a number as a paragraph while a bracket opened lines before is still open", () => {
    assertNames(`${PREFIX}第1条の者（特に/別表/１ 第2条の者を除く。）は同条に従う。`, 5, [0]);
  });
});

describe("round five", () => {
  const PREFIX = "第1条 甲。/第2条 乙。/第3条 丙。/第4条 ";

  it("names every line from a document whose line breaks may fall inside a sentence", () => {
    assertNames("第1条 甲。/第2条 乙。/第3条 本規程/第二条の一/部を改正する。", 3, [1]);
    assertNames("第1条 甲。/第2条 乙。/第3条 本規程/第二条の3/日以内とする。", 3, [1]);
    const listed = `${PREFIX}次の各号による。/① 本規程/第一条/② 記録。`;
    assertNames(listed, 5, [0]);
    assertNames(listed, 3, [6]);
    assertNames(`${PREFIX}申請は本規程/第1条～第3条による。/２ 前項に従う。`, 5, [3, 4]);
  });

  it("names every line from a document whose numeric branch the reader may have cut short", () => {
    assertNames("第1条 甲。/第1条の2 0 乙。/第2条 第1条の20に従う。", 2, [1]);
  });

  it("reads a connector between two references as a range, whatever lies between", () => {
    assertNames(`${PREFIX}第1条（甲（例外））から本規程第3条までを準用する。`, 3, [1]);
    assertNames(`${PREFIX}第1条括弧書から本規程第3条まで。`, 3, [1]);
    assert.deepEqual(lineDependencies(articlesOf("第1条 甲。/第2条 前条の日から適用する。"))[1], [
      { from: 0, to: 0 },
    ]);
  });

  it("follows a title inside quotes and a title after a title", () => {
    const quoted = `${PREFIX}文言「本規程第1条（支給/対象）から本規程第3条まで」を削る。`;
    const twice = `${PREFIX}第1条（支給）（特/例）から本規程第3条までを準用する。`;
    [quoted, twice].forEach((text) => {
      assertNames(text, 3, [1]);
      assertNames(text, 4, [1]);
    });
  });

  it("reads a ただし after a 。 on the line as leaning on the lines before", () => {
    assertNames(
      "第1条 甲。/第2条 対象は次の者とする。/① 乙。/② 役員。ただし、いずれも休職者を除く。",
      3,
      [2],
    );
  });

  it("counts square brackets when deciding whether a number starts a paragraph", () => {
    assertNames(`${PREFIX}第1条の者［別表/１ 第2条の者を除く。］は同条による。`, 4, [0]);
  });

  it("sees no cut after an item that ends in an ordinary word with 号 in it", () => {
    const text =
      "第1条 甲。/第2条 乙。/第3条 登録事項は次のとおり。/① 氏名/② 登録番号/第4条 申請。";
    assert.deepEqual([...unprovenSides(articlesOf(text))], []);
    assert.deepEqual(
      [...unprovenSides(articlesOf("第1条 甲。/第2条 次の各号。/① 第1号/第2項による。"))],
      [2, 3],
    );
  });
});

describe("a line split anywhere inside a sentence", () => {
  const BASES = [
    "第1条 甲。/第2条 乙。/第3条 第1条から第2条までを準用する。/２ 前項に従う。",
    "第1条 甲。/第2条 次の各号による。/① 第1条の者/② 記録。ただし、前条を除く。",
    "第1条 甲。/第1条の2 乙。/第2条 第1条の2に従う。/第3条 前条による。",
  ];
  const lengthOf = (text: string): number => Array.from(text).length;
  const splitAt = (lines: string[], line: number, at: number): string =>
    lines
      .flatMap((text, index) => {
        if (index !== line) return [text];
        const characters = Array.from(text);
        return [characters.slice(0, at).join(""), characters.slice(at).join("")];
      })
      .join("/");

  // An item may end without 。 (① 氏名), so a split inside an item is left to the head rules.
  const ITEM = /^[①-⑳]/u;

  it("makes every line that refers to anything name every line", () => {
    BASES.forEach((base) => {
      const lines = base.split("/");
      lines.forEach((text, line) => {
        if (ITEM.test(text)) return;
        Array.from({ length: lengthOf(text) - 2 }, (_, index) => index + 1).forEach((at) => {
          const split = splitAt(lines, line, at);
          const articles = articlesOf(split);
          const whole = { from: 0, to: articles.length - 1 };
          lineDependencies(articles).forEach((spans, index) => {
            if (spans.length > 0) assert.deepEqual(spans, [whole], `${split} @${index}`);
          });
        });
      });
    });
  });
});

describe("items, which may end without a full stop", () => {
  const LIST = "第1条 甲。/第2条 乙。/第3条 丙。/第4条 次の各号を準用する。/";

  it("follows a title cut inside an item, nested, after a title, or across a title line", () => {
    [
      "① 第1条（支給）（特/例）から本規程第3条まで",
      "① 第1条（支給（一般）/対象）から本規程第3条まで",
      "① 第1条（支給/（対象）/）から本規程第3条まで",
    ].forEach((item) => {
      const text = `${LIST}${item}/② 記録`;
      assert.ok(unprovenSides(articlesOf(text)).has(4), text);
      assertNames(text, 4, [1]);
    });
    const titleLine = `${LIST}① 第1条（支給/（対象）/）から本規程第3条まで/② 記録`;
    assert.ok(unprovenSides(articlesOf(titleLine)).has(6), titleLine);
  });

  it("reads a number after a 。 inside square brackets as running on", () => {
    assertNames(
      "第1条 甲。/第2条 乙。/第3条 第1条の者［別表。/１ 第2条の者を除く。］は同条による。",
      3,
      [0],
    );
  });
});

describe("round six", () => {
  const PREFIX = "第1条 甲。/第2条 乙。/第3条 丙。/第4条 ";

  it("reads a label after an item that runs on as the rest of the item", () => {
    assertNames(`${PREFIX}次の各号による。/① 本規程/第一条`, 5, [0]);
    const paragraph = `${PREFIX}次の各号による。/① 本規程/第一条［支給］に従う。/② 記録。/２ 前項に従う。`;
    assertNames(paragraph, 5, [0]);
    assertNames(paragraph, 3, [4, 5, 6]);
    assertNames(paragraph, 7, [3, 4, 5, 6]);
    assertNames(`${PREFIX}申請の根拠は本規程/第一条［支給］とする。`, 4, [0]);
  });

  it("reads a range an item splits, whatever brackets or law name the break falls by", () => {
    [
      "支給する。/① 第1条/［支給］から本規程第3条まで。",
      "支給する。/① 第1条〔支給/対象〕から本規程第3条まで。",
      "適用する。/① 第1条括弧書から本規程/第3条まで。",
    ].forEach((tail) => {
      const text = `${PREFIX}${tail}`;
      assertNames(text, 4, [1]);
      assertNames(text, 5, [1]);
    });
  });

  it("reads a range past a full stop inside brackets, and leaves a deadline narrow", () => {
    assertNames(`${PREFIX}第1条（甲（例外）を除く。）から本規程第3条まで。`, 3, [1]);
    const deadline = lineDependencies(
      articlesOf(`${PREFIX}申請日から30日以内に第1条の届出をする。`),
    );
    assert.deepEqual(deadline[3], [{ from: 0, to: 0 }]);
  });

  it("reads a proviso in brackets after the last item as leaning on the items", () => {
    assertNames(`${PREFIX}支給する。/① 社員。/② 役員（ただし、いずれも常勤に限る。）`, 5, [4]);
  });

  it("does not count a list marker as a closing bracket, and counts every paired bracket", () => {
    assertNames(
      `${PREFIX}第1条の者（次の者を除く。1）学生。/２ 第2条の者。）は同条に従う。`,
      4,
      [0],
    );
    assertNames(`${PREFIX}第1条の者｢別表。/１ 第2条の者を除く。｣は同条に従う。`, 4, [0]);
  });
});

describe("round six, one rule at a time", () => {
  it("counts an item that runs on into a plain line as a break inside a sentence", () => {
    const loose = (text: string): boolean => hasLooseBreak(articlesOf(text));
    assert.equal(loose("第1条 次の各号。/① 第1条の者は/届け出る。"), true);
    assert.equal(loose("第1条 次の各号。/① 氏名/② 住所/第2条 届け出る。"), false);
    assert.equal(loose("第1条 次の各号。/① 氏名/２ 前項の者。"), false);
  });

  it("sees a cut word at any paired bracket after 条", () => {
    const text = "第1条 甲。/第2条 乙。/第3条 次の各号。/① 第1条/［支給］から本規程第3条まで。";
    assert.ok(unprovenSides(articlesOf(text)).has(3));
  });

  it("doubts a head after an item that runs on, or whose words follow a mention", () => {
    assert.deepEqual(headsOf("第1条 次の各号。/① 本規程/第2条 甲を定める。"), ["第1条", "第2条?"]);
    [
      "第1条 甲。/第一条～第三条を準用する。",
      "第1条 甲。/第一条まで準用する。",
      "第1条 甲。/第一条［支給］に従う。",
      "第1条 甲。/第一条",
    ].forEach((text) => assert.deepEqual(headsOf(text), ["第1条", "第1条?"], text));
  });
});

describe("round seven", () => {
  const PREFIX = "第1条 甲。/第2条 乙。/第3条 丙。/第4条 ";

  it("reads a range written inside brackets", () => {
    assertNames(`${PREFIX}適用する（第1条括弧書から本規程第3条までを除く。）。`, 3, [1]);
    assertNames(`${PREFIX}適用する（第1条（甲を除く。）から本規程第3条までを除く。）。`, 3, [1]);
  });

  it("reads a proviso after any opening bracket or a comma as leaning on the items", () => {
    assertNames(
      `${PREFIX}支給する。/① 社員。/② 役員［ただし、いずれも常勤に限る。］。/第5条 報告する。`,
      5,
      [3, 4],
    );
    assertNames(`${PREFIX}支給する。/① 社員。/② 役員、ただし、いずれも常勤に限る。`, 5, [3, 4]);
  });
});
