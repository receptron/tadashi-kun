import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PERMISSION_LIMITS, permissionClashes } from "../src/core/permissionClashes.js";
import { describePermissionClashes } from "../src/core/permissionReport.js";
import {
  permissionSchema,
  ruleSchema,
  type Formalization,
  type Literal,
  type Permission,
  type Rule,
} from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import { MAX_SEARCH_PREDICATES } from "../src/core/search.js";
import { formalizationOf, lit, pigeonsWhenA, predicatesOf, rule } from "./helpers.js";

const PREDICATES = ["Remote", "Training", "Report", "Day", "Apply", "Q", "Exempt"];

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
  limits: Partial<typeof PERMISSION_LIMITS> = {},
) => {
  const formalization: Formalization = formalizationOf(PREDICATES, rules, assumptions);
  return permissionClashes(formalization, analyze(formalization), permissions, {
    ...PERMISSION_LIMITS,
    ...limits,
  });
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
});

describe("permissionClashes reports once", () => {
  it("the same rules once for each permission they deny", () => {
    const onDays = permission("permission3", [lit("Day")], lit("Remote"));
    assert.deepEqual(found(check([trainingStaysIn], [mayWorkRemotely, onDays])), [
      { permission: "permission1", scene: ["Training"], ruleIds: ["rule2"] },
      { permission: "permission3", scene: ["Day", "Training"], ruleIds: ["rule2"] },
    ]);
  });

  it("each set of rules once per permission, across assumptions, in the first scene", () => {
    const result = check([trainingStaysIn], [mayWorkRemotely], [[lit("Day")], [lit("Day", true)]]);
    assert.deepEqual(found(result), [
      { permission: "permission1", scene: ["Day", "Training"], ruleIds: ["rule2"] },
    ]);
  });

  it("two different sets of rules denying one permission, each once", () => {
    const dayStaysIn = rule("rule3", [lit("Day")], "all", [lit("Remote", true)]);
    assert.deepEqual(found(check([trainingStaysIn, dayStaysIn], [mayWorkRemotely])), [
      { permission: "permission1", scene: ["Training"], ruleIds: ["rule2"] },
      { permission: "permission1", scene: ["Day"], ruleIds: ["rule3"] },
    ]);
  });

  it("a rule with the act in its condition and the opposite in its conclusion", () => {
    const selfDenying = rule("rule1", [lit("Training"), lit("Remote")], "all", [
      lit("Remote", true),
    ]);
    assert.deepEqual(found(check([selfDenying], [mayWorkRemotely])), [
      { permission: "permission1", scene: ["Training"], ruleIds: ["rule1"] },
    ]);
    const orQ = rule("rule1", [lit("Training"), lit("Remote")], "any", [
      lit("Remote", true),
      lit("Q"),
    ]);
    const neverQ = rule("rule2", [], "all", [lit("Q", true)]);
    assert.deepEqual(found(check([orQ, neverQ], [mayWorkRemotely])), [
      { permission: "permission1", scene: ["Training"], ruleIds: ["rule1", "rule2"] },
    ]);
  });

  it("a rule with the opposite of a permission not to act in its condition", () => {
    const mayStayIn = permission("permission4", [], lit("Remote", true));
    const mustNotStayInTraining = rule("rule1", [lit("Training"), lit("Remote", true)], "any", []);
    assert.deepEqual(found(check([mustNotStayInTraining], [mayStayIn])), [
      { permission: "permission4", scene: ["Training"], ruleIds: ["rule1"] },
    ]);
  });

  it("an obligation to do one of two things, when the other is ruled out", () => {
    const mayStayIn = permission("permission4", [], lit("Remote", true));
    const remoteOrQ = rule("rule1", [lit("Training")], "any", [lit("Remote"), lit("Q")]);
    const neverQ = rule("rule2", [], "all", [lit("Q", true)]);
    assert.deepEqual(found(check([remoteOrQ, neverQ], [mayStayIn])), [
      { permission: "permission4", scene: ["Training"], ruleIds: ["rule1", "rule2"] },
    ]);
    assert.deepEqual(found(check([remoteOrQ], [mayStayIn])), []);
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

  it("an obligation to do what is permitted", () => {
    const trainingGoesRemote = rule("rule1", [lit("Training")], "all", [lit("Remote")]);
    assert.deepEqual(found(check([trainingGoesRemote], [mayWorkRemotely])), []);
  });

  it("a prohibition whose exception is the permission's own condition", () => {
    const unlessExempt = rule("rule1", [lit("Exempt", true)], "all", [lit("Remote", true)]);
    const whenExempt = permission("permission5", [lit("Exempt")], lit("Remote"));
    assert.deepEqual(found(check([unlessExempt], [whenExempt])), []);
  });

  it("a rule that leaves another way out", () => {
    const remoteOrReport = rule("rule1", [], "any", [lit("Remote", true), lit("Report")]);
    assert.deepEqual(found(check([remoteOrReport], [mayWorkRemotely])), []);
  });

  it("only the assumptions the rules already contradict, not the others", () => {
    const trainingAlwaysIn = rule("rule3", [lit("Training")], "all", [lit("Remote")]);
    const dayStaysIn = rule("rule4", [lit("Day")], "all", [lit("Remote", true)]);
    const rules = [trainingStaysIn, trainingAlwaysIn, dayStaysIn];
    assert.deepEqual(found(check(rules, [mayWorkRemotely], [[lit("Training")], [lit("Day")]])), [
      { permission: "permission1", scene: ["Day"], ruleIds: ["rule4"] },
    ]);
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
    const result = check([trainingStaysIn, trainingAlwaysIn], [mayWorkRemotely], assumptions, {
      scenes: 3,
    });
    assert.equal(result.unsearched, 0);
  });

  it("counts the scenes past the limit instead of searching them, each scene once", () => {
    const result = check([trainingStaysIn], [mayWorkRemotely], [], { scenes: 0 });
    assert.deepEqual([result.clashes, result.unsearched, result.tooLarge], [[], 2, 0]);
    assert.deepEqual(result.unexamined, []);
    const twice = { ...mayWorkRemotely, id: "permission6" };
    assert.equal(
      check([trainingStaysIn], [mayWorkRemotely, twice], [], { scenes: 0 }).unsearched,
      2,
    );
  });

  it("counts the taking of the act past the limit, and reports nothing for it", () => {
    const neverRemote = rule("rule1", [], "all", [lit("Remote", true)]);
    const result = check([neverRemote], [mayWorkRemotely], [], { scenes: 1 });
    assert.deepEqual([result.clashes, result.unsearched], [[], 1]);
  });

  it("spends nothing on a permission whose own condition rules the act out", () => {
    const notWhenRemote = permission("permission8", [lit("Remote", true)], lit("Remote"));
    const result = check([trainingStaysIn], [notWhenRemote], [], { scenes: 0 });
    assert.deepEqual([result.clashes, result.unsearched], [[], 0]);
  });

  it("stops at the visit limit and counts the candidates it did not build", () => {
    const many = Array.from({ length: 5 }, (__, index) =>
      permission(`permission${index + 10}`, [], lit("Remote")),
    );
    const result = check([trainingStaysIn], many, [], { visits: 4 });
    // Each permission has two candidates: its own scene and the training scene.
    assert.deepEqual([result.unvisited, result.clashes.length], [6, 2]);
    assert.deepEqual(result.unexamined, many.slice(2));
    assert.equal(check([trainingStaysIn], many).unvisited, 0);
  });

  it("counts a rule that both has the act in its condition and denies it as one candidate", () => {
    const selfDenying = rule("rule1", [lit("Training"), lit("Remote")], "all", [
      lit("Remote", true),
    ]);
    // Its own scene and the rule's scene: two candidates, so a limit of two leaves none.
    const result = check([selfDenying], [mayWorkRemotely], [], { visits: 2 });
    assert.deepEqual([result.unvisited, result.clashes.length], [0, 1]);
  });
});

describe("permissionClashes on scenes too large to search", () => {
  it("counts a scene too large to search and goes on to the next permission", () => {
    const rules = [...pigeonsWhenA(), trainingStaysIn];
    const ids = [...predicatesOf(rules), "Free"];
    const formalization = formalizationOf(ids, rules, []);
    const whenA = permission("permission7", [lit("A")], lit("Free"));
    const result = permissionClashes(formalization, analyze(formalization), [
      whenA,
      mayWorkRemotely,
    ]);
    assert.deepEqual(
      [result.clashes.map((clash) => clash.permission.id), result.unsearched, result.tooLarge],
      [["permission1"], 0, 1],
    );
    assert.deepEqual(result.unexamined, []);
  });

  it("counts the taking of the act as too large when it goes past the search's predicates", () => {
    const many = Array.from({ length: MAX_SEARCH_PREDICATES }, (__, index) => `W${index}`);
    const formalization = formalizationOf([...many, "Free"], [], []);
    const whenMany = permission(
      "permission9",
      many.map((id) => lit(id)),
      lit("Free"),
    );
    const result = permissionClashes(formalization, analyze(formalization), [whenMany]);
    assert.deepEqual([result.clashes, result.tooLarge], [[], 1]);
  });

  it("leaves the formulas and the analysis as they were", () => {
    const formalization = formalizationOf(PREDICATES, [trainingStaysIn], [[lit("Day")]]);
    const analysis = analyze(formalization);
    const before = structuredClone({ formalization, analysis });
    permissionClashes(formalization, analysis, [mayWorkRemotely]);
    assert.deepEqual({ formalization, analysis }, before);
  });
});

describe("permissionSchema", () => {
  it("keeps a permission not to act, and takes no conclusion", () => {
    const parsed = permissionSchema.parse({
      ...permission("permission4", [lit("Day")], lit("Apply", true)),
      then: { kind: "all", literals: [] },
    });
    assert.deepEqual(parsed, permission("permission4", [lit("Day")], lit("Apply", true)));
    assert.equal(ruleSchema.safeParse(parsed).success, false);
  });
});

describe("permissionClashes report", () => {
  it("does not say nothing was found when the look was cut short", () => {
    const formalization = formalizationOf(PREDICATES, [trainingStaysIn], []);
    const lines = (unsearched: number, tooLarge: number, unvisited: number) =>
      describePermissionClashes(formalization, {
        clashes: [],
        unsearched,
        tooLarge,
        unvisited,
        unexamined: [],
        examinedCount: 1,
      });
    const undecided = "  調べきれなかったため、ぶつかりの有無は判断できません。";
    assert.deepEqual(lines(0, 0, 0).slice(2), [
      "  調べた場面では、規則とぶつかる許可は見つかりませんでした。",
      "  許可の条件と、許可された行いを直接妨げる規則の条件から場面を作って調べました。規則をたどった先の条件を加えて初めて許可が打ち消される場合は、見つからないことがあります。",
    ]);
    assert.deepEqual(lines(2, 0, 0).slice(2), [
      undecided,
      "  場面が多いため、2 個の場面は調べていません。",
    ]);
    assert.deepEqual(lines(0, 1, 0).slice(2), [
      undecided,
      "  1 個の場面は、調べきれる大きさを超えたため、調べきれていません。",
    ]);
    assert.deepEqual(lines(0, 0, 4).slice(2), [
      undecided,
      "  場面の候補が多いため、残りの延べ 4 個の候補は見ていません。",
    ]);
  });

  it("still counts what it left out beside a warning", () => {
    const formalization = formalizationOf(PREDICATES, [trainingStaysIn], []);
    const found = permissionClashes(formalization, analyze(formalization), [mayWorkRemotely]);
    const lines = describePermissionClashes(formalization, { ...found, unsearched: 2 });
    assert.equal(lines[2], "  許可 1: 第1条（permission1）「在宅勤務してもよい。」");
    assert.equal(lines.at(-1), "  場面が多いため、2 個の場面は調べていません。");
  });

  it("names the permission, the scene and the rules in the warning", () => {
    const unrelated = rule("rule9", [lit("Day")], "all", [lit("Apply")]);
    const formalization = formalizationOf(PREDICATES, [unrelated, trainingStaysIn], []);
    const result = permissionClashes(formalization, analyze(formalization), [mayWorkRemotely]);
    assert.deepEqual(describePermissionClashes(formalization, result), [
      "",
      "許可と禁止のぶつかり（--permissions。警告で、結果と終了値には数えません）:",
      "  許可 1: 第1条（permission1）「在宅勤務してもよい。」",
      "    場面（「Training」が成り立つ対象が、少なくとも一つある。）では、この許可で認められたこと（「Remote」が成り立つ）が、次の規則のためにできません。",
      "    rule2（rule2）: 対象について「Training」が成り立つならば、「Remote」が成り立たない。",
    ]);
  });
});

// 「第1条 出張は、日帰りのものも含め、事前に申請しなければならない。」「第2条 日帰りの出張は、申請しなくてよい。」
describe("a permission written as a rule hides its own clash", () => {
  const applyAlways = rule("rule1", [], "all", [lit("Apply")]);
  const mayNotApplyOnDayTrips = permission("permission1", [lit("Day")], lit("Apply", true));
  const dayAndNot = [[lit("Day")], [lit("Day", true)]];

  it("finds the clash when only the duty is a rule", () => {
    assert.deepEqual(found(check([applyAlways], [mayNotApplyOnDayTrips], dayAndNot)), [
      { permission: "permission1", scene: ["Day"], ruleIds: ["rule1"] },
    ]);
    assert.deepEqual(check([applyAlways], [mayNotApplyOnDayTrips], dayAndNot).unexamined, []);
  });

  it("finds none when the permission is a rule too: day trips already conflict, and are skipped", () => {
    const noApplyOnDayTrips = rule("rule2", [lit("Day")], "all", [lit("Apply", true)]);
    const rules = [applyAlways, noApplyOnDayTrips];
    assert.equal(analyze(formalizationOf(PREDICATES, rules, dayAndNot)).conflicts.length, 1);
    const result = check(rules, [mayNotApplyOnDayTrips], dayAndNot);
    assert.deepEqual(found(result), []);
    assert.deepEqual([result.unsearched, result.tooLarge, result.unvisited], [0, 0, 0]);
    assert.deepEqual(result.unexamined, [mayNotApplyOnDayTrips]);
  });

  it("says the permission could not be searched, instead of only that nothing was found", () => {
    const noApplyOnDayTrips = rule("rule2", [lit("Day")], "all", [lit("Apply", true)]);
    const formalization = formalizationOf(PREDICATES, [applyAlways, noApplyOnDayTrips], dayAndNot);
    const result = check([applyAlways, noApplyOnDayTrips], [mayNotApplyOnDayTrips], dayAndNot);
    assert.deepEqual(describePermissionClashes(formalization, result).slice(2), [
      "  次の許可は、調べられる場面がなかったため、ぶつかりを調べていません。許可が当てはまる場面で規則どうしがすでにぶつかっている、許可が当てはまる場面が前提にない、許可の条件や前提が許可された行いと両立しない、のどれかです。",
      "    第1条（permission1）「在宅勤務してもよい。」",
    ]);
    const cut = { ...result, unvisited: 1 };
    assert.equal(
      describePermissionClashes(formalization, cut).some((line) => line.includes("調べられる場面")),
      false,
    );
  });

  it("keeps saying nothing was found beside the list when another permission was searched", () => {
    const noApplyOnDayTrips = rule("rule2", [lit("Day")], "all", [lit("Apply", true)]);
    const rules = [applyAlways, noApplyOnDayTrips];
    const formalization = formalizationOf(PREDICATES, rules, dayAndNot);
    const mayReport = permission("permission3", [lit("Day", true)], lit("Report"));
    const result = check(rules, [mayNotApplyOnDayTrips, mayReport], dayAndNot);
    assert.deepEqual(result.unexamined, [mayNotApplyOnDayTrips]);
    const lines = describePermissionClashes(formalization, result);
    assert.equal(lines[2], "  調べた場面では、規則とぶつかる許可は見つかりませんでした。");
    assert.equal(lines.at(-1), "    第1条（permission1）「在宅勤務してもよい。」");
  });

  it("leaves unexamined a permission whose act no assumption allows, with no rule at all", () => {
    const result = check([], [mayWorkRemotely], [[lit("Remote", true)]]);
    assert.deepEqual([result.unexamined, result.examinedCount], [[mayWorkRemotely], 0]);
  });

  it("does not count a permission whose own condition rules the act out as searched", () => {
    const selfDenying = permission("permission2", [lit("Apply")], lit("Apply", true));
    assert.deepEqual(check([applyAlways], [selfDenying], dayAndNot).unexamined, [selfDenying]);
  });
});
