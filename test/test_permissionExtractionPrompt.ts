import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import {
  buildPermissionPrompt,
  mergePermissionReplies,
  permissionPayload,
} from "../src/core/permissionExtraction.js";
import { permissionChars, permissionConsentLines } from "../src/core/permissionPreview.js";
import type { Literal, Permission } from "../src/core/schema.js";
import { formalizationOf, lit, rule } from "./helpers.js";
import { fullReply, type WrittenReply } from "./permissionReplies.js";

const formalization = {
  ...formalizationOf(
    ["Remote", "Training"],
    [rule("rule1", [lit("Training")], "all", [lit("Remote", true)])],
  ),
  predicates: [
    { id: "Remote", label: "在宅勤務する" },
    { id: "Training", label: "研修中である" },
  ],
};
const articles = splitArticles(
  "第1条 研修中は在宅勤務をしてはならない。\n第2条 在宅勤務をしてもよい。",
);
const sections = [articles.slice(0, 1), articles.slice(1)];

const permission = (
  id: string,
  article: string,
  when: Literal[],
  permits: Literal,
): Permission => ({ id, article, source: "在宅勤務をしてもよい。", when, permits });

const answers = [
  { questionId: "q1", articles: ["第2条"], question: "いつでもよいですか？", answer: "はい" },
  {
    questionId: "q2",
    articles: ["第1条", "第2条"],
    question: "研修中も在宅勤務してよい場合はありますか？",
    answer: "育児中なら",
  },
];

describe("buildPermissionPrompt says what each permission carries", () => {
  it("asks to copy the label and the line, and only for the section's own lines", () => {
    const { system } = buildPermissionPrompt(
      permissionPayload(formalization, [], [], { index: 0, total: 1 }),
    );
    assert.ok(
      system.includes(
        "permissions のそれぞれに、id（permission1 など、英字で始まる英数字と _）、article（もとの条文の label をそのまま）、source（もとの条文の文章を写したもの）、when、permits を書きます。この区切りの articles にある条文の許可だけを出してください。",
      ),
    );
  });

  it("sends two different answers, one naming two lines, exactly as given", () => {
    const payload = permissionPayload(formalization, articles, answers, { index: 0, total: 1 });
    const sent: unknown = JSON.parse(buildPermissionPrompt(payload).user);
    assert.deepEqual(sent, payload);
    assert.deepEqual(payload.answers, [
      { question: "いつでもよいですか？", answer: "はい", articles: ["第2条"] },
      {
        question: "研修中も在宅勤務してよい場合はありますか？",
        answer: "育児中なら",
        articles: ["第1条", "第2条"],
      },
    ]);
  });
});

describe("mergePermissionReplies with new properties", () => {
  it("keeps two different new properties from two sections, as one whole block", () => {
    const childcare = { id: "Childcare", label: "育児中である" };
    const nursing = { id: "Nursing", label: "介護中である" };
    const first: WrittenReply = {
      predicates: [childcare],
      permissions: [permission("permission1", "第1条", [lit("Childcare")], lit("Remote"))],
      unrepresented: [],
    };
    const second: WrittenReply = {
      predicates: [nursing],
      permissions: [permission("permission1", "第2条", [lit("Nursing")], lit("Remote"))],
      unrepresented: [],
    };
    assert.deepEqual(
      mergePermissionReplies(formalization, sections, [first, second].map(fullReply)),
      {
        ok: true,
        block: {
          predicates: [childcare, nursing],
          permissions: [
            permission("s1_permission1", "第1条", [lit("Childcare")], lit("Remote")),
            permission("s2_permission1", "第2条", [lit("Nursing")], lit("Remote")),
          ],
        },
      },
    );
  });
});

describe("permissionConsentLines", () => {
  it("shows every line, answer and property of every request it will send", () => {
    const payloads = sections.map((section, index) =>
      permissionPayload(formalization, section, index === 1 ? answers : [], { index, total: 2 }),
    );
    const shown = permissionConsentLines(payloads).join("\n");
    articles.forEach((article) => assert.ok(shown.includes(article.text), article.text));
    answers.forEach((answer) => assert.ok(shown.includes(answer.question), answer.question));
    formalization.predicates.forEach((predicate) => assert.ok(shown.includes(predicate.label)));
    assert.ok(shown.includes("問い合わせは 2 回の予定です"));
    assert.ok(shown.includes(`合計約 ${permissionChars(payloads)} 文字`));
  });
});
