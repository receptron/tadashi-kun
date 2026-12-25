import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { permissionClashes } from "../src/core/permissionClashes.js";
import { describePermissionClashes } from "../src/core/permissionReport.js";
import type { Formalization, Literal, Permission, Rule } from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import { formalizationOf, lit, rule } from "./helpers.js";

const PREDICATES = ["Remote", "Training", "Report", "Day", "Apply", "Q"];

const permission = (id: string, when: Literal[], permits: Literal): Permission => ({
  id,
  article: "第1条",
  source: "在宅勤務してもよい。",
  when,
  permits,
});
const mayWorkRemotely = permission("permission1", [], lit("Remote"));

const check = (
  rules: Rule[],
  permissions: Permission[],
  assumptions: Literal[][] = [],
  limit?: number,
) => {
  const formalization: Formalization = formalizationOf(PREDICATES, rules, assumptions);
  return permissionClashes(formalization, analyze(formalization), permissions, limit);
};
const found = (result: ReturnType<typeof check>) =>
  result.clashes.map((clash) => ({
    permission: clash.permission.id,
    scene: clash.assumption.literals.map(
      (literal) => `${literal.negated ? "¬" : ""}${literal.predicate}`,
    ),
    ruleIds: clash.ruleIds,
  }));

const trainingStaysIn = rule("rule2", [lit("Training")], "all", [lit("Remote", true)]);

describe("permissionClashes finds", () => {
  it("a broad permission meeting a narrower prohibition, in the prohibition's scene", () => {
    assert.deepEqual(found(check([trainingStaysIn], [mayWorkRemotely])), [
      { permission: "permission1", scene: ["Training"], ruleIds: ["rule2"] },
    ]);
  });

  it("a permission not to act meeting an obligation", () => {
    const dayApplies = rule("rule1", [lit("Day")], "all", [lit("Apply")]);
    const mayNotApply = permission("permission2", [lit("Day")], lit("Apply", true));
    assert.deepEqual(found(check([dayApplies], [mayNotApply])), [
      { permission: "permission2", scene: ["Day"], ruleIds: ["rule1"] },
    ]);
  });

  it("a prohibition reached through another rule", () => {
    const remoteReports = rule("rule1", [lit("Remote")], "all", [lit("Q")]);
    const neverQ = rule("rule2", [lit("Q")], "any", []);
    assert.deepEqual(found(check([remoteReports, neverQ], [mayWorkRemotely])), [
      { permission: "permission1", scene: [], ruleIds: ["rule1", "rule2"] },
    ]);
  });

  it("a prohibition that has the act in its condition, in the rest of that condition", () => {
    const dayAnyway = rule("rule1", [lit("Day")], "any", [lit("Remote"), lit("Report")]);
    const dayTrains = rule("rule2", [lit("Day")], "all", [lit("Training")]);
    const noRemoteTraining = rule("rule3", [lit("Training"), lit("Remote")], "any", []);
    assert.deepEqual(found(check([dayAnyway, dayTrains, noRemoteTraining], [mayWorkRemotely])), [
      { permission: "permission1", scene: ["Training"], ruleIds: ["rule3"] },
    ]);
  });

  it("the same rules once for each permission they deny", () => {
    const onDays = permission("permission3", [lit("Day")], lit("Remote"));
    assert.deepEqual(
      found(check([trainingStaysIn], [mayWorkRemotely, onDays])).map((each) => each.permission),
      ["permission1", "permission3"],
    );
  });

  it("each set of rules once per permission, across assumptions", () => {
    const result = check([trainingStaysIn], [mayWorkRemotely], [[lit("Day")], [lit("Day", true)]]);
    assert.equal(result.clashes.length, 1);
  });
});

describe("permissionClashes leaves out", () => {
  it("a permission the rules never deny", () => {
    const remoteReports = rule("rule1", [lit("Remote")], "all", [lit("Report")]);
    assert.deepEqual(found(check([remoteReports], [mayWorkRemotely])), []);
    assert.deepEqual(found(check([], [mayWorkRemotely])), []);
  });

  it("a scene that itself says the act is not taken", () => {
    assert.deepEqual(
      found(check([trainingStaysIn], [mayWorkRemotely], [[lit("Remote", true)]])),
      [],
    );
  });

  it("a scene the rules do not allow at all", () => {
    const noDays = rule("rule1", [], "all", [lit("Day", true)]);
    const onDays = permission("permission3", [lit("Day")], lit("Remote"));
    const dayStaysIn = rule("rule2", [lit("Day")], "all", [lit("Remote", true)]);
    assert.deepEqual(found(check([noDays, dayStaysIn], [onDays])), []);
  });

  it("a rule that leaves another way out", () => {
    const remoteOrReport = rule("rule1", [], "any", [lit("Remote", true), lit("Report")]);
    assert.deepEqual(found(check([remoteOrReport], [mayWorkRemotely])), []);
  });

  it("assumptions the rules already contradict", () => {
    const trainingAlwaysIn = rule("rule3", [lit("Training")], "all", [lit("Remote")]);
    const result = check(
      [trainingStaysIn, trainingAlwaysIn],
      [mayWorkRemotely],
      [[lit("Training")]],
    );
    assert.equal(
      analyze(formalizationOf(PREDICATES, [trainingStaysIn, trainingAlwaysIn], [[lit("Training")]]))
        .conflicts.length,
      1,
    );
    assert.deepEqual(found(result), []);
  });
});

describe("permissionClashes limits and report", () => {
  it("spends no searches on assumptions the rules already contradict", () => {
    const trainingAlwaysIn = rule("rule3", [lit("Training")], "all", [lit("Remote")]);
    const assumptions = [[lit("Training")], [lit("Day")]];
    // The quiet assumption needs three searches: its scene, the act in it, and the training scene.
    const result = check([trainingStaysIn, trainingAlwaysIn], [mayWorkRemotely], assumptions, 3);
    assert.equal(result.unsearched, 0);
  });

  it("counts the scenes past the limit instead of searching them", () => {
    const result = check([trainingStaysIn], [mayWorkRemotely], [], 0);
    assert.deepEqual([result.clashes, result.unsearched], [[], 2]);
  });

  it("names the permission, the scene and the rules in the warning", () => {
    const unrelated = rule("rule9", [lit("Day")], "all", [lit("Apply")]);
    const formalization = formalizationOf(PREDICATES, [unrelated, trainingStaysIn], []);
    const result = permissionClashes(formalization, analyze(formalization), [mayWorkRemotely]);
    assert.deepEqual(describePermissionClashes(formalization, result), [
      "",
      "許可と禁止のぶつかり（--permissions。警告で、結果と終了値には数えません）:",
      "  許可 1: 第1条（permission1）「在宅勤務してもよい。」",
      "    場面（「Training」が成り立つ対象が、少なくとも一つある。）では、許された「「Remote」が成り立つ」ことが、次の式のために成り立ちません。",
      "    rule2（rule2）: 対象について「Training」が成り立つならば、「Remote」が成り立たない。",
    ]);
  });
});
