import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { mergePermissionReplies, type PermissionBlock } from "../src/core/permissionExtraction.js";
import { PERMISSION_NOTICES, PERMISSIONS_HEADING } from "../src/core/permissionReport.js";
import { savedPermissions } from "../src/core/savedPermissions.js";
import { roleProblemsOf } from "../src/core/sentDescriptions.js";
import type { Formalization, Literal, Unrepresented } from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import type { State } from "../src/core/state.js";
import { createRandom, lit, rule, seedFromEnv } from "./helpers.js";
import { fullReply, type WrittenReply } from "./permissionReplies.js";
import { mayWorkRemotely, run, stateOf, TEXT, withBlock } from "./permissionsStepFakes.js";
import { comparedFormalization, compared, randomComparedFormalization } from "./quantityHelpers.js";

const OVER = "FareOver30000";
const UNREPRESENTED = PERMISSION_NOTICES.unrepresented;

// 第1条 forbids working remotely on any trip over 30000 yen.
const withRule: Formalization = comparedFormalization(
  ["Remote"],
  [compared(OVER, ">", 30000)],
  [{ ...rule("rule1", [lit(OVER)], "all", [lit("Remote", true)]), article: "第1条" }],
);

const ROUND_TRIP: Formalization = {
  ...withRule,
  quantities: [{ id: "Fare", label: "往復 交通費", unit: "円" }],
  predicates: [...withRule.predicates, { id: "Copy", label: "往復交通費>30000円" }],
};

const smallFare: Unrepresented = {
  article: "第2条",
  source: "交通費が1万円以下なら、在宅勤務をしてもよい。",
  reason: "1万円以下という比較が、送られた述語にありません",
};

const permitting = (when: Literal[], id = "permission1") => ({ ...mayWorkRemotely, id, when });

const checkWith = (formalization: Formalization, reply: WrittenReply, state?: State) =>
  run(
    "check",
    state ?? stateOf({ formalization }),
    { analysis: analyze(formalization) },
    { replies: [reply] },
  );

const ESCAPE = String.fromCodePoint(0x1b);

const reportOf = (lines: string[]): string[] => lines.slice(lines.indexOf(PERMISSIONS_HEADING));

const markerLines = (...items: Unrepresented[]): string[] => [
  `  ${UNREPRESENTED}`,
  ...items.flatMap((item) => [`    ${item.article}「${item.source}」`, `      ${item.reason}`]),
];

const savedWith = (formalization: Formalization, block: PermissionBlock): State =>
  withBlock(stateOf({ formalization }), block);

describe("a sent formula copied without its spaces into a sent condition", () => {
  // The quantity's name, as written, has a space the copy lacks; only the formula finds it.
  it("is set aside, not taken for a plain property", async () => {
    const result = await checkWith(ROUND_TRIP, {
      predicates: [],
      permissions: [permitting([lit("Copy")])],
    });
    const block = result.saves[0]?.block;
    assert.deepEqual(block?.permissions, [], result.output);
    assert.equal(block?.unrepresented?.length, 1, JSON.stringify(block));
    assert.ok(
      block?.unrepresented?.[0]?.reason.includes("量「往復 交通費 > 30000円」"),
      result.output,
    );
    assert.ok(result.output.includes(UNREPRESENTED), result.output);
  });
});

describe("a reading with one permission set aside", () => {
  const reply = {
    predicates: [{ id: "Receipt", label: "交通費の領収書がある" }],
    permissions: [
      permitting([lit("Receipt")], "permission1"),
      permitting([lit(OVER)], "permission2"),
    ],
  };

  it("saves and searches the rest, and names the one set aside with its rule", async () => {
    const result = await checkWith(withRule, reply);
    const block = result.saves[0]?.block;
    assert.deepEqual(
      block?.permissions.map((permission) => permission.id),
      ["permission2"],
    );
    assert.ok(block?.unrepresented?.[0]?.reason.startsWith("許可 permission1 の条件"));
    const report = reportOf(result.lines);
    assert.ok(
      report.some((line) => line.includes("（permission2）")),
      result.output,
    );
    assert.ok(
      report.some((line) => line.includes(UNREPRESENTED)),
      result.output,
    );
    assert.ok(
      report.some((line) => line.includes(`${mayWorkRemotely.article}「`)),
      result.output,
    );
  });

  it("keeps a property only the set-aside permission used, as declared", async () => {
    const result = await checkWith(withRule, reply);
    assert.deepEqual(result.saves[0]?.block.predicates, reply.predicates);
  });
});

describe("what the model itself could not represent", () => {
  it("is saved beside the permissions, in its section", async () => {
    const result = await checkWith(withRule, {
      predicates: [],
      permissions: [permitting([lit(OVER)])],
      unrepresented: [smallFare],
    });
    assert.deepEqual(result.saves[0]?.block.unrepresented, [smallFare], result.output);
    assert.ok(result.output.includes(smallFare.reason), result.output);
  });

  it("refuses the whole reading when it names an article outside the section", () => {
    const outside = { ...smallFare, article: "第9条" };
    const merged = mergePermissionReplies(
      withRule,
      [splitArticles(TEXT)],
      [fullReply({ predicates: [], permissions: [], unrepresented: [outside] })],
    );
    assert.ok(
      !merged.ok && merged.problems.some((line) => line.includes("この区切りにない条文（第9条）")),
      JSON.stringify(merged),
    );
  });

  it("is told on its own when nothing was represented", async () => {
    const result = await checkWith(withRule, {
      predicates: [],
      permissions: [],
      unrepresented: [smallFare],
    });
    assert.ok(!result.output.includes(PERMISSION_NOTICES.empty), result.output);
    assert.ok(result.output.includes(UNREPRESENTED), result.output);
  });
});

const marked: PermissionBlock = {
  predicates: [],
  permissions: [permitting([lit(OVER)])],
  unrepresented: [smallFare],
};

describe("a saved reading with permissions set aside", () => {
  it("is used again without asking, and told on every check and verify", async () => {
    const state = savedWith(withRule, marked);
    await Promise.all(
      (["check", "verify"] as const).map(async (command) => {
        const result = await run(command, state, { analysis: analyze(withRule) });
        assert.deepEqual(result.asked, [], command);
        assert.deepEqual(result.sent, [], command);
        assert.ok(result.output.includes(UNREPRESENTED), result.output);
        assert.ok(result.output.includes(smallFare.reason), result.output);
        assert.ok(result.output.includes("（permission1）"), result.output);
      }),
    );
  });

  it("is told after the count of what was represented when formalize reuses it", async () => {
    const result = await run("formalize", savedWith(withRule, marked));
    assert.deepEqual(reportOf(result.lines), [
      PERMISSIONS_HEADING,
      "  保存した許可を、そのまま使えます（式に表せた許可は 1 個）。",
      ...markerLines(smallFare),
    ]);
  });

  it("loads as usable, and an older save without the list as an empty one", () => {
    const basisOf = (state: State) => ({
      sourceDigest: state.sourceDigest,
      answers: state.answers,
      formalization: state.formalization ?? withRule,
    });
    const state = savedWith(withRule, marked);
    const found = savedPermissions(state.permissions, basisOf(state));
    assert.ok(found.kind === "usable" && found.unrepresented.length === 1);
    const older = savedWith(withRule, { predicates: [], permissions: marked.permissions });
    assert.ok(!JSON.stringify(older.permissions).includes("unrepresented"));
    const plain = savedPermissions(older.permissions, basisOf(older));
    assert.ok(plain.kind === "usable" && plain.unrepresented.length === 0);
  });

  it("shows the control characters the model wrote as codes", async () => {
    const broken = { ...smallFare, source: "\u001b[2J条文\r", reason: "一行目\n許可 偽物" };
    const state = savedWith(withRule, { ...marked, unrepresented: [broken] });
    const result = await run("check", state, { analysis: analyze(withRule) });
    result.lines.forEach((line) =>
      assert.ok(!/[\n\r]/u.test(line) && !line.includes(ESCAPE), JSON.stringify(line)),
    );
    assert.ok(result.lines.includes("      一行目<U+000A>許可 偽物"), result.output);
    assert.ok(result.lines.includes("    第2条「<U+001B>[2J条文<U+000D>」"), result.output);
  });
});

const GENERATED_READINGS = 300;
const LABELS = ["部長の承認がある", "交通費の領収書がある", "交通費 > 0円", "在宅勤務する"];

const generatedReading = (random: () => number, formalization: Formalization): WrittenReply => {
  const pick = <T>(items: readonly T[]): T =>
    items[Math.floor(random() * items.length)] ?? items[0];
  const predicates = [{ id: "New", label: pick(LABELS) }];
  const ids = [...formalization.predicates, ...predicates].map((predicate) => predicate.id);
  const literal = (): Literal => lit(pick(ids), random() < 0.5);
  const permissions = Array.from({ length: Math.floor(random() * 4) }, (_unused, index) => ({
    ...mayWorkRemotely,
    id: `permission${index + 1}`,
    when: Array.from({ length: Math.floor(random() * 3) }, literal),
    permits: literal(),
  }));
  return { predicates, permissions };
};

describe("setting aside, over generated readings", () => {
  it("keeps or sets aside every permission, and writes the list only when it is not empty", () => {
    const seed = seedFromEnv();
    console.log(`TADASHI_TEST_SEED=${seed}`);
    const random = createRandom(seed);
    const merges = Array.from({ length: GENERATED_READINGS }).map(() => {
      const formalization = randomComparedFormalization(random);
      const reply = generatedReading(random, formalization);
      const merged = mergePermissionReplies(
        formalization,
        [splitArticles(TEXT)],
        [fullReply(reply)],
      );
      if (!merged.ok) return false;
      const { permissions, unrepresented, predicates } = merged.block;
      const context = `seed ${seed}: ${JSON.stringify([formalization, reply])}`;
      assert.equal(
        permissions.length + (unrepresented?.length ?? 0),
        reply.permissions.length,
        context,
      );
      assert.notDeepEqual(unrepresented, [], context);
      assert.deepEqual(
        roleProblemsOf(formalization, predicates, permissions, formalization),
        [],
        context,
      );
      return true;
    });
    assert.ok(merges.includes(true), `seed ${seed}: no generated reading was merged`);
  });
});
