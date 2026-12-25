import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { carryOver } from "../src/core/carryOver.js";
import { lineDependencies, type Span } from "../src/core/lineDependencies.js";
import { hasUntriedBranch, unreadableReference } from "../src/core/lineMentions.js";
import { savedFor } from "./savedWork.js";

// Lines are written with / between them, so each case reads as one line of text.
const dependenciesOf = (text: string): Span[][] =>
  lineDependencies(splitArticles(text.split("/").join("\n")));
// Whether an answer saved on one line, its words naming others, is kept after 部長 becomes 課長.
const answerKept = (text: string, on: string, words: string): boolean => {
  const before = text.split("/").join("\n");
  const work = {
    ...savedFor(before),
    answers: [{ questionId: "q1", articles: [on], question: "どうなりますか？", answer: words }],
  };
  const result = carryOver(work, splitArticles(before.replace("部長", "課長")));
  assert.ok(result.ok, result.ok ? "" : result.reason);
  return result.carried.answers.length > 0;
};
const reaches = (spans: Span[] | undefined, target: number): boolean =>
  (spans ?? []).some((span) => span.from <= target && target <= span.to);

describe("a branch head that may be words after a mention", () => {
  it("reads 第３条の２ 要件 as 第3条の2つの要件 too", () => {
    const dependencies = dependenciesOf(
      "第3条 住所と年齢を要件とする。/第３条の２ 要件を満たす者に限る。/２ 前項による。/第4条 保存する。",
    );
    assert.ok(reaches(dependencies[1], 0));
    assert.ok(reaches(dependencies[2], 0));
  });

  it("does so after a title line too, which may title the words rather than an article", () => {
    const dependencies = dependenciesOf(
      "第3条 住所と年齢を要件とする。/（特例）/第３条の２ 要件のうち一方を満たせば足りる。/２ 前項による。/第4条 保存する。",
    );
    assert.ok(reaches(dependencies[3], 0));
  });

  it("does so when no 第3条 is written, as the line may still carry on the article before", () => {
    const dependencies = dependenciesOf(
      "第2条 申請者は次の基準を満たすものとする。/第３条の２ 要件を満たす者に限る。/２ 前項による。/第4条 第2条を準用する。",
    );
    assert.ok(reaches(dependencies[2], 0));
    assert.ok(reaches(dependencies[3], 2));
  });
});

describe("words the reader has no reading for name every line", () => {
  it("a branch run together with a paragraph longer than the branches tried", () => {
    const dependencies = dependenciesOf(
      "第1条 甲。/第1条の123 乙。/第2条 第1条の百二十三２項を準用する。/第3条 保存する。",
    );
    assert.ok(reaches(dependencies[2], 1));
    // In another section, 第1条 does not run over it.
    const apart = dependenciesOf(
      "第1条 甲。/第2条 第1条の百二十三２項を準用する。/附則/第1条の123 乙。",
    );
    assert.ok(reaches(apart[1], 3));
  });

  it("次 with a number or 各 (次二条, 次各条, 次二項目)", () => {
    ["次二条例外規定", "次各条例外規定", "次二項目"].forEach((words) => {
      const dependencies = dependenciesOf(
        `第1条 甲。/第2条 乙。/第3条 ${words}による。/第4条 丙。`,
      );
      assert.ok(reaches(dependencies[2], 3), words);
    });
  });

  it("a line named by its number (本規程の１行目)", () => {
    const dependencies = dependenciesOf(
      "第1条 甲。/第2条 乙。/第3条 本規程の１行目による。/第4条 申請する。",
    );
    assert.ok(reaches(dependencies[2], 0));
  });
});

describe("a head cut across lines", () => {
  it("counts its number among the numbers written twice", () => {
    const dependencies = dependenciesOf("第1条 甲。/第2条 該当者は除く。/第/2条 対象者を定める。");
    assert.ok(reaches(dependencies[1], 3));
  });
});

describe("branches run together with a paragraph", () => {
  it("are all tried up to the longest branch, and beyond it the words are not read", () => {
    assert.equal(hasUntriedBranch("第1条の1232項"), false);
    assert.equal(hasUntriedBranch("第1条の12342項"), true);
    assert.equal(hasUntriedBranch("第1条の百二十三２項"), true);
    assert.equal(hasUntriedBranch("第1条の百二十号"), false);
    assert.equal(unreadableReference("第1条の百二十三２項を準用する。"), true);
    assert.equal(unreadableReference("第1条の1232項を準用する。"), false);
  });
});

describe("an answer reads a branch head as the text does", () => {
  const text =
    "第1条 甲。/第2条 申請する。/第3条の2 要件を満たすこと。/２ 部長が承認する。/第4条 保存する。/第5条 報告する。";

  it("takes 第2条 past a branch head, as the lines after it may be 第2条's", () => {
    assert.equal(answerKept(text, "第4条", "第2条第2項と同じ"), false);
    assert.equal(answerKept(text, "第4条", "第2条と同じ"), false);
    assert.equal(answerKept(text, "第5条", "第1条と同じ"), true);
  });
});

describe("a head's own number read with the words after it", () => {
  it("第1条の２行目 and 第1条の12342項 name every line", () => {
    const lines = dependenciesOf(
      "第1条の２行目による。/第2条 部長が承認する。/第3条 保存する。/第4条 報告する。",
    );
    assert.ok(reaches(lines[0], 3));
    const branch = dependenciesOf("第1条の12342項を準用する。/第2条 甲。/第3条 乙。");
    assert.ok(reaches(branch[0], 2));
  });
});

describe("a head cut across lines with a branch after it", () => {
  it("counts the number without the branch too", () => {
    [
      "第2条 該当者は除く。/第/2条の２項を変更する。",
      "第2条 該当者は除く。/第/2条 の2つの要件を満たすこと。",
    ].forEach((text) => assert.ok(reaches(dependenciesOf(text)[0], 2), text));
  });
});

describe("an answer's words written with spaces inside them", () => {
  const text = "第1条 甲。/第2条 部長が承認する。/第3条 保存する。/第4条 報告する。";

  it("are read with the spaces taken out too", () => {
    ["２行 目による", "次 二 十 条例外による", "第1条の12 342項による"].forEach((words) =>
      assert.equal(answerKept(text, "第4条", words), false, words),
    );
    assert.equal(answerKept(text, "第4条", "第3条 による"), true);
  });

  it("次 with a number or 各 is not read in an answer either", () => {
    ["次二条例外規定による", "次各条例外規定による", "次二項目による"].forEach((words) =>
      assert.equal(unreadableReference(words), true, words),
    );
  });
});

// Reading every line from each line it joins, or copying the lines of a number each time it is written,
// made these grow with the square of the lines.
const MANY_LINES = 16000;
const BUDGET_MS = 8000;

const readsInTime = (text: string): void => {
  const articles = splitArticles(text);
  const started = performance.now();
  lineDependencies(articles);
  assert.ok(performance.now() - started < BUDGET_MS);
};

// Collecting what each line of a run starts with grew with the square of the run when it was copied
// for every line, which only a run this long shows.
const LONG_RUN_LINES = 64000;

describe("reading many lines", () => {
  it("run together by breaks that are not proved, in time", () => {
    readsInTime(Array.from({ length: LONG_RUN_LINES }, () => "申請者は書類を提出する").join("\n"));
  });

  it("with one number written many times, in time", () => {
    readsInTime(
      `第1条 甲。\n${Array.from({ length: MANY_LINES }, () => "附則\n第1条 乙。").join("\n")}`,
    );
  });
});

// Each branch head names every article with its number; without leaving out spans another holds, a
// run of branches named each other over and over.
const BRANCHES = 500;

describe("a run of branches of one article", () => {
  it("names the lines each may belong to, each span once", () => {
    const text = [
      "第1条 申請する。",
      ...Array.from({ length: BRANCHES }, (_, index) => `第1条の${index + 2} 申請する。`),
    ].join("/");
    const dependencies = dependenciesOf(text);
    dependencies.slice(1).forEach((spans, index) => {
      assert.ok(reaches(spans, 0), `line ${index + 1}`);
      assert.ok(reaches(spans, BRANCHES), `line ${index + 1}`);
      assert.ok(spans.length <= 2, `line ${index + 1}: ${spans.length}`);
    });
  });
});

describe("a branch of one article in each of many 附則", () => {
  it("names every one of them with few spans", () => {
    const text = Array.from({ length: BRANCHES }, (_, index) => `第1条の${index + 2} 要件。`).join(
      "/附則/",
    );
    const dependencies = dependenciesOf(text);
    const last = dependencies.length - 1;
    dependencies.forEach((spans, line) => {
      if (spans.length === 0) return;
      assert.ok(reaches(spans, 0) && reaches(spans, last), `line ${line}`);
      assert.ok(spans.length <= 2, `line ${line}: ${spans.length}`);
    });
  });
});

describe("前項 on many lines after one branch head", () => {
  it("is read in time", () => {
    readsInTime(`第1条の2 申請する。${"\n前項による。".repeat(LONG_RUN_LINES)}`);
  });
});
