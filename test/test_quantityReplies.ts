import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { z } from "zod";
import type { Article } from "../src/core/articles.js";
import { buildFormalizePrompt, type Prompt } from "../src/core/prompts.js";
import { savedFromReply } from "../src/core/replyShape.js";
import { analyze } from "../src/core/solve.js";
import {
  formalizationReplySchema,
  type Formalization,
  type FormalizationReply,
} from "../src/core/schema.js";
import { wholeSection } from "../src/core/splitPlaces.js";
import { formalizeRound, wholeAttempt } from "../src/node/formalizeRound.js";
import type { GenerateJson } from "../src/node/llm.js";
import { createRandom, lit, randomFormalization, rule, seedFromEnv } from "./helpers.js";
import { deps, fakeIo } from "./pipelineFakes.js";
import { compared, comparedFormalization, randomComparedFormalization } from "./quantityHelpers.js";
import { replyOf, strictReply } from "./strictReply.js";

const GENERATED = 300;

const eachGenerated = (
  make: (random: () => number) => Formalization,
  check: (formalization: Formalization, where: string) => void,
): void => {
  const seed = seedFromEnv();
  console.log(`TADASHI_TEST_SEED=${seed}`);
  const random = createRandom(seed);
  Array.from({ length: GENERATED }, () => make(random)).forEach((formalization, index) =>
    check(formalization, `seed ${seed}, case ${index}`),
  );
};

const throughReply = (formalization: Formalization): Formalization =>
  savedFromReply(formalizationReplySchema.parse(replyOf(formalization)));

describe("a formula reply turned into the saved shape", () => {
  it("keeps a formula without quantities byte for byte", () => {
    eachGenerated(randomFormalization, (formalization, where) =>
      assert.equal(
        JSON.stringify(throughReply(formalization)),
        JSON.stringify(formalization),
        where,
      ),
    );
  });

  it("keeps every quantity and comparison", () => {
    eachGenerated(randomComparedFormalization, (formalization, where) =>
      assert.deepEqual(throughReply(formalization), formalization, where),
    );
  });

  it("leaves out an empty quantity list and a null comparison only", () => {
    const reply: FormalizationReply = {
      entity: "出張",
      quantities: [],
      predicates: [{ id: "A", label: "a", comparison: null }],
      rules: [],
      assumptions: [],
      limitations: [],
    };
    const saved = savedFromReply(reply);
    assert.ok(!("quantities" in saved));
    assert.ok(!("comparison" in (saved.predicates[0] ?? {})));
  });
});

const ARTICLES: Article[] = [
  { label: "第1条", text: "交通費が3万円を超える出張は、事前に申請する。" },
];
const OVER = compared("Over", ">", 30000);
const COMPARED = comparedFormalization(
  ["Apply"],
  [OVER],
  [{ ...rule("rule1", [lit("Over")], "all", [lit("Apply")]), article: "第1条" }],
);

const replying = (replies: unknown[], prompts: Prompt[]): GenerateJson =>
  (async <Schema extends z.ZodType>(schema: Schema, prompt: Prompt): Promise<z.infer<Schema>> => {
    prompts.push(prompt);
    const reply = replies.shift();
    if (reply === undefined) throw new Error("偽の言語モデルに答えが用意されていません");
    return strictReply(schema, reply);
  }) satisfies GenerateJson;

const formalizedFrom = async (replies: unknown[]) => {
  const prompts: Prompt[] = [];
  const io = fakeIo();
  const generate = replying(replies, prompts);
  const attempt = wholeAttempt(ARTICLES, [], io, wholeSection(ARTICLES));
  const formalization = await formalizeRound(attempt, deps({ io }), generate, [], 1);
  return { formalization, prompts };
};

describe("formalizing with comparisons", () => {
  it("saves the comparison and the quantity a reply wrote", async () => {
    const { formalization } = await formalizedFrom([COMPARED]);
    assert.deepEqual(formalization, COMPARED);
  });

  it("sends a value out of the exact range back to be fixed", async () => {
    const outOfRange = replyOf(COMPARED);
    const tooLarge = {
      ...outOfRange,
      predicates: outOfRange.predicates.map((predicate) =>
        predicate.comparison === null
          ? predicate
          : {
              ...predicate,
              comparison: { ...predicate.comparison, value: Number.MAX_SAFE_INTEGER },
            },
      ),
    };
    const { formalization, prompts } = await formalizedFrom([tooLarge, COMPARED]);
    assert.deepEqual(formalization, COMPARED);
    assert.match(prompts[1]?.user ?? "", /正確に扱える範囲の整数ではありません/);
  });
});

describe("the formalize request and comparisons", () => {
  it("tells the model how to write a comparison and what to leave in limitations", () => {
    const { system } = buildFormalizePrompt(ARTICLES, []);
    assert.match(system, /comparison: その性質が一つの量と整数の比較なら/);
    assert.match(system, /「3万円」は 30000/);
    assert.match(system, /合計（「交通費と宿泊費の合計が」）.*limitations に書きます/);
    assert.match(system, /比較の述語は、rules と assumptions にだけ使います/);
    assert.match(
      system,
      /両方の条件を同時に満たす値があるとき（「3万円以上」と「3万円以下」のように、境目の一つの値だけで重なるときも含みます）は、例外がなくても、両方の決まりの条件を全部満たす対象を assumptions に足してください。両方の条件を同時に満たす値がないとき（「3万円を超える」と「3万円以下」）は足しません。/,
    );
  });

  it("hands a later section the quantities and comparisons decided before it", () => {
    const { user } = buildFormalizePrompt(ARTICLES, [], [], {
      position: { index: 1, total: 2 },
      kind: "regulation",
      known: COMPARED,
    });
    assert.match(user, /- Over: Fare > 30000（Fare > 30000）/);
    assert.match(user, /- Fare: 交通費（単位: 円）/);
  });

  it("hands over no quantity lines when none were decided", () => {
    const { user } = buildFormalizePrompt(ARTICLES, [], [], {
      position: { index: 1, total: 2 },
      kind: "regulation",
      known: {
        entity: "出張",
        predicates: [{ id: "Apply", label: "申請する" }],
        rules: [],
        assumptions: [],
        limitations: [],
      },
    });
    assert.doesNotMatch(user, /^量（/m);
  });
});

// Each assumption is searched on its own, so a conflict where two comparisons overlap is found only
// when one assumption meets both conditions: why the request asks for that assumption.
describe("overlapping comparisons need an assumption that meets both", () => {
  const overlapping = (from: number, to: number, quantity: string) => {
    const atLeast = compared("AtLeast", ">=", from, quantity);
    const atMost = compared("AtMost", "<=", to, quantity);
    const rules = [
      rule("rule1", [lit("AtLeast")], "all", [lit("Approve")]),
      rule("rule2", [lit("AtMost")], "all", [lit("Approve", true)]),
    ];
    const separate = [[lit("AtLeast")], [lit("AtMost")]];
    return {
      separate: comparedFormalization(["Approve"], [atLeast, atMost], rules, separate),
      joint: comparedFormalization(["Approve"], [atLeast, atMost], rules, [
        ...separate,
        [lit("AtLeast"), lit("AtMost")],
      ]),
    };
  };

  it("misses the conflict at one shared amount until both conditions share an assumption", () => {
    const { separate, joint } = overlapping(30000, 30000, "Fare");
    assert.equal(analyze(separate).conflicts.length, 0);
    assert.equal(analyze(joint).conflicts.length, 1);
  });

  it("misses the conflict over a range of days until both conditions share an assumption", () => {
    const { separate, joint } = overlapping(7, 10, "Days");
    assert.equal(analyze(separate).conflicts.length, 0);
    assert.equal(analyze(joint).conflicts.length, 1);
  });
});
