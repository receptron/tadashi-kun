import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { z } from "zod";
import type { Article } from "../src/core/articles.js";
import { buildFormalizePrompt, type Prompt } from "../src/core/prompts.js";
import { savedFromReply } from "../src/core/replyShape.js";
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
