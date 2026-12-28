import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Carried } from "../src/core/carryOver.js";
import { readingsConsentLines } from "../src/core/readingQuestions.js";
import { CARRIED_COMPARISONS_SENT, recheckLines } from "../src/core/recheckPreview.js";
import { formalizationOf, lit, rule } from "./helpers.js";
import { compared, comparedFormalization } from "./quantityHelpers.js";

const COMPARED = comparedFormalization(
  ["Apply"],
  [compared("Over", ">", 30000)],
  [rule("rule1", [lit("Over")], "all", [lit("Apply")])],
);
const PLAIN = formalizationOf(["Apply"], [rule("rule1", [], "all", [lit("Apply")])]);
const REDO = [{ label: "第2条", text: "出張は申請する。" }];

const carried = (formalization: Carried["formalization"], redo: Carried["redo"]): Carried => ({
  answers: [],
  formalization,
  redo,
  removed: [],
});

describe("the changed-only recheck preview", () => {
  it("says the carried comparisons and the rules they condition are sent", () => {
    assert.ok(recheckLines(carried(COMPARED, REDO)).includes(CARRIED_COMPARISONS_SENT));
  });

  it("says nothing more for a formula without quantities", () => {
    assert.ok(!recheckLines(carried(PLAIN, REDO)).includes(CARRIED_COMPARISONS_SENT));
  });

  it("says nothing more when nothing is sent", () => {
    const lines = recheckLines(carried(COMPARED, []));
    assert.ok(!lines.includes(CARRIED_COMPARISONS_SENT));
    assert.ok(lines.includes("確かめ直す行はないので、条文は言語モデルに送りません。"));
  });
});

const EARLIER =
  /先の区切りで量の比較を決めたときは、量の名前と単位、比較の量・比べ方・値と、比較を条件に持つ規則の番号・条件・結論も送ります。/;

describe("the readings consent and earlier comparisons", () => {
  it("mentions them when there are later sections", () => {
    const lines = readingsConsentLines({ count: 2, sections: 2, chars: 10, yes: false });
    assert.match(lines.join("\n"), EARLIER);
  });

  it("does not mention them for a single section", () => {
    const lines = readingsConsentLines({ count: 2, sections: 1, chars: 10, yes: false });
    assert.doesNotMatch(lines.join("\n"), EARLIER);
  });
});
