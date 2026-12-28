import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Article } from "../src/core/articles.js";
import type { Carried } from "../src/core/carryOver.js";
import { buildFormalizePrompt } from "../src/core/prompts.js";
import { readingsConsentLines } from "../src/core/readingQuestions.js";
import { recheckLines } from "../src/core/recheckPreview.js";
import type { Formalization } from "../src/core/schema.js";
import { wholeSection } from "../src/core/splitPlaces.js";
import { validateFormalization } from "../src/core/validate.js";
import { createReadings, type ReadingTask } from "../src/node/readingsStep.js";
import { formalizationOf, lit, rule } from "./helpers.js";
import { fakeIo } from "./pipelineFakes.js";
import { compared, comparedFormalization } from "./quantityHelpers.js";

const COMPARED = comparedFormalization(
  ["Apply"],
  [compared("Over", ">", 30000)],
  [rule("rule1", [lit("Over")], "all", [lit("Apply")])],
);
const PLAIN = formalizationOf(["Apply"], [rule("rule1", [], "all", [lit("Apply")])]);
// Declares a quantity no predicate compares yet; the handover still sends its name and unit.
const QUANTITY_ONLY: Formalization = {
  ...PLAIN,
  quantities: [{ id: "Fare", label: "交通費", unit: "円" }],
};
const REDO: Article[] = [{ label: "第2条", text: "出張は申請する。" }];

// What a person must be told leaves the machine, written here rather than taken from the code.
const RECHECK_DETAILS =
  /量の名前と単位も送ります。量の比較があれば、比較の量・比べ方・値と、比較を条件に持つ規則の番号・条件・結論も送ります/;
const READINGS_DETAILS =
  /先の区切りで量を決めたときは量の名前と単位を、量の比較があれば比較の量・比べ方・値と、比較を条件に持つ規則の番号・条件・結論も送ります。/;
const ESTIMATE = /あとの区切りの分は、今決まっている述語までで数えています/;

const carried = (formalization: Formalization, redo: Article[]): Carried => ({
  answers: [],
  formalization,
  redo,
  removed: [],
});

const recheckText = (formalization: Formalization, redo: Article[]): string =>
  recheckLines(carried(formalization, redo)).join("\n");

describe("the changed-only recheck preview", () => {
  it("says the carried comparisons and the rules they condition are sent", () => {
    assert.match(recheckText(COMPARED, REDO), RECHECK_DETAILS);
  });

  it("says so for a formula that only declares a quantity", () => {
    assert.deepEqual(validateFormalization(QUANTITY_ONLY), []);
    assert.match(recheckText(QUANTITY_ONLY, REDO), RECHECK_DETAILS);
  });

  it("says nothing more for a formula without quantities", () => {
    assert.doesNotMatch(recheckText(PLAIN, REDO), RECHECK_DETAILS);
  });

  it("says nothing more when nothing is sent", () => {
    const text = recheckText(COMPARED, []);
    assert.doesNotMatch(text, RECHECK_DETAILS);
    assert.match(text, /確かめ直す行はないので、条文は言語モデルに送りません。/);
  });
});

describe("the readings consent and earlier comparisons", () => {
  const plan = { count: 2, chars: 10, yes: false };

  it("mentions them, with the estimate, when there are later sections", () => {
    const text = readingsConsentLines({ ...plan, sections: 2, carriesQuantities: false }).join(
      "\n",
    );
    assert.match(text, READINGS_DETAILS);
    assert.match(text, ESTIMATE);
  });

  it("mentions them without the estimate when the last section carries them", () => {
    const text = readingsConsentLines({ ...plan, sections: 1, carriesQuantities: true }).join("\n");
    assert.match(text, READINGS_DETAILS);
    assert.doesNotMatch(text, ESTIMATE);
  });

  it("does not mention them for a single section carrying nothing", () => {
    const text = readingsConsentLines({ ...plan, sections: 1, carriesQuantities: false }).join(
      "\n",
    );
    assert.doesNotMatch(text, READINGS_DETAILS);
  });
});

const ARTICLES: Article[] = [{ label: "第2条", text: "交通費が3万円以下の出張は、申請しない。" }];

const lastSectionTask = (known: Formalization | null): ReadingTask => ({
  articles: ARTICLES,
  known,
  answers: { section: [], all: [] },
  section: wholeSection(ARTICLES),
  later: { count: 0, requests: () => [] },
  first: PLAIN,
  corrections: [],
  attempt: {
    request: (feedback) => buildFormalizePrompt(ARTICLES, [], feedback),
    problems: () => [],
  },
  generate: async () => {
    throw new Error("送らないはずです");
  },
  redo: async () => PLAIN,
});

const consentText = async (known: Formalization | null): Promise<string> => {
  const io = fakeIo({ confirms: [false], inputs: [] });
  await createReadings({ io, count: 2, yes: false }).compare(lastSectionTask(known));
  return io.lines.join("\n");
};

describe("the readings consent asked in the last section", () => {
  it("mentions the comparisons of a resumed run whose earlier section decided them", async () => {
    assert.match(await consentText(COMPARED), READINGS_DETAILS);
  });

  it("mentions them when the earlier section only declared a quantity", async () => {
    assert.match(await consentText(QUANTITY_ONLY), READINGS_DETAILS);
  });

  it("does not mention them in a fresh single section", async () => {
    assert.doesNotMatch(await consentText(null), READINGS_DETAILS);
  });
});
