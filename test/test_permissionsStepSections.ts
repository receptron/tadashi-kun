import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { PERMISSIONS_HEADING } from "../src/core/permissionReport.js";
import type { Permission } from "../src/core/schema.js";
import { splitSections } from "../src/core/sections.js";
import { PERMISSIONS_SEND_QUESTION } from "../src/node/permissionsExtract.js";
import { lit } from "./helpers.js";
import { mayWorkRemotely, notice, run, stateOf, withBlock } from "./permissionsStepFakes.js";

const longText = (body: string): string => body.repeat(300);
const longArticles = (count: number) =>
  splitArticles(
    [
      `第1条 ${longText("研修中は在宅勤務をしてはならない。")}`,
      `第2条 ${longText("在宅勤務をしてもよい。")}`,
      `第3条 ${longText("報告は月に一度する。")}`,
    ]
      .slice(0, count)
      .join("\n"),
  );

const EMPTY = { predicates: [], permissions: [] };
const childcare = { id: "Childcare", label: "育児中である" };
const inSection1: Permission = {
  ...mayWorkRemotely,
  article: "第1条",
  when: [lit("Childcare")],
};
const inSection2: Permission = { ...mayWorkRemotely, article: "第2条" };

describe("permissionsStep stops as soon as what came back cannot be saved", () => {
  it("after a first reply that reuses an ordinary property's name", async () => {
    assert.equal(splitSections(longArticles(2)).length, 2);
    const replies = [{ predicates: [{ id: "Remote", label: "別の説明" }], permissions: [] }, EMPTY];
    const result = await run("check", stateOf(), { articles: longArticles(2) }, { replies });
    assert.equal(result.sent.length, 1);
    assert.equal(result.saves.length, 0);
    assert.deepEqual(result.lines.slice(-2), [
      `  ${notice("failed")}`,
      "    述語 Remote は、ふだんの式にもあります",
    ]);
  });

  it("after two replies that describe one new property differently", async () => {
    assert.equal(splitSections(longArticles(3)).length, 3);
    const replies = [
      { predicates: [childcare], permissions: [] },
      { predicates: [{ id: "Childcare", label: "子育て中である" }], permissions: [] },
      EMPTY,
    ];
    const result = await run("check", stateOf(), { articles: longArticles(3) }, { replies });
    assert.equal(result.sent.length, 2);
    assert.equal(result.saves.length, 0);
    assert.ok(result.output.includes(notice("failed")));
  });
});

describe("permissionsStep reading several sections", () => {
  const replies = [
    { predicates: [childcare], permissions: [inSection1] },
    { predicates: [], permissions: [inSection2] },
  ];

  it("asks once, before anything is sent", async () => {
    const result = await run("check", stateOf(), { articles: longArticles(2) }, { replies });
    const confirms = result.events.filter((event) => event.startsWith("confirm:"));
    assert.deepEqual(confirms, [`confirm:${PERMISSIONS_SEND_QUESTION}`]);
    const asked = result.events.indexOf(confirms[0] ?? "");
    const firstSend = result.events.findIndex((event) => event.startsWith("send:"));
    assert.ok(asked >= 0 && asked < firstSend);
  });

  it("saves every section's permissions and new properties, usable when read again", async () => {
    const result = await run("check", stateOf(), { articles: longArticles(2) }, { replies });
    const block = result.saves[0]?.block;
    assert.deepEqual(block, {
      predicates: [childcare],
      permissions: [
        { ...inSection1, id: "s1_permission1" },
        { ...inSection2, id: "s2_permission1" },
      ],
    });
    assert.ok(block !== undefined);
    const again = await run("verify", withBlock(stateOf(), block));
    assert.deepEqual(again.sent, []);
    const report = again.lines.slice(again.lines.indexOf(PERMISSIONS_HEADING));
    ["s1_permission1", "s2_permission1", "育児中である"].forEach((part) =>
      assert.ok(
        report.some((line) => line.includes(part)),
        part,
      ),
    );
  });
});
