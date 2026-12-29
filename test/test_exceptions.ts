import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildFormalizePrompt } from "../src/core/prompts.js";
import type { Literal, Rule } from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import { formalizationOf, lit, rule } from "./helpers.js";

describe("the formalize prompt on exceptions", () => {
  const { system } = buildFormalizePrompt([], []);

  it("takes an exception only when it is written or the author answered so", () => {
    assert.match(
      system,
      /例外は、条文に明記されているとき（[^）]*前条の規定にかかわらず[^）]*）か、書いた人の答えや読み直しの指摘で例外だと決まったときだけ/,
    );
    assert.match(
      system,
      /明記された例外として、ほかの決まりの義務や禁止を外す許可[^。]*は、許可そのものは式にせず、その条件を外される決まりに例外として入れます/,
    );
    assert.match(
      system,
      /答えのない読み方では、明記されていない優先（狭い決まりが広い決まりに勝つ、後の条文が前の条文に勝つ、など）を足さない/,
    );
  });

  it("says how to put the exception into the rule it excepts", () => {
    assert.match(system, /「W かつ E でない なら C」にします/);
    assert.match(system, /E のリテラルそれぞれの negated を反転して作ります/);
    assert.match(
      system,
      /「AかつB」なら、W に「Aでない」を足した式と「Bでない」を足した式の二つに分け、どちらにも W と C をそのまま/,
    );
    assert.match(system, /「AかB」なら、「Aでない」「Bでない」の両方を足します/);
    assert.match(
      system,
      /E を式にできないときは、例外を受ける決まりを式にせず、limitations に書きます/,
    );
  });

  it("keeps added duties, partial exceptions and overlaps apart", () => {
    assert.match(system, /外れる結論だけを別の式に分けて条件を足し、残りの結論はそのまま/);
    assert.match(system, /義務を足すだけの文は例外ではない/);
    assert.match(system, /反対の決まりは作りません/);
    assert.match(
      system,
      /次の対象のうち、あり得るもの（同じ述語が成り立つとも成り立たないとも言う、自分と食い違う対象でないもの）を assumptions に足して/,
    );
    assert.match(
      system,
      /例外が元の条件を全部覆うときは、例外を入れた決まりが効く対象はないので足しません/,
    );
    assert.match(system, /結論を分けるのは、それぞれが独立した義務（all）のときだけです/);
    assert.match(
      system,
      /選択肢（any）の一部を外すときは、例外に当たらない場合の選択肢をそのまま残し、例外に当たる場合は残った選択肢だけを求めます/,
    );
  });
});

describe("the formalize prompt on parenthetical inclusions", () => {
  const { system } = buildFormalizePrompt([], []);

  it("reads a parenthetical inclusion as adding to what the bracket qualifies", () => {
    assert.match(
      system,
      /括弧書きの「（…を含む。）」「（…の場合を含む。）」は、括弧が補う語句の範囲にその場合を入れる書き方です/,
    );
    assert.match(
      system,
      /決まりの条件を補う括弧なら、含むと書かれた場合も決まりの条件に当てはまるものとして式にし、その場合を外す条件にしないでください/,
    );
    assert.match(system, /例外の条件を補う括弧なら、その場合を例外の範囲に入れます/);
    assert.match(
      system,
      /一つの括弧に「Aを除き、Bを含む」と両方あるときは、Aを除く対象（決まり全体か、Bだけか）を文脈から判断し、Bを除外条件にしないでください/,
    );
  });
});

const CASE_PREDICATES = ["A", "B"];

// Every assignment of A and B, as assumptions assume1..assume4.
const EVERY_CASE: Literal[][] = [
  [lit("A"), lit("B")],
  [lit("A"), lit("B", true)],
  [lit("A", true), lit("B")],
  [lit("A", true), lit("B", true)],
];

// The rules oblige Paid exactly where a rule forcing ¬Paid everywhere conflicts.
const obligedCases = (rules: Rule[], cases: Literal[][]): string[] => {
  const forbid = rule("forbid", [], "all", [lit("Paid", true)]);
  const formalization = formalizationOf([...CASE_PREDICATES, "Paid"], [...rules, forbid], cases);
  return analyze(formalization).conflicts.map((conflict) => conflict.assumption.id);
};

describe("exception shapes, solved over every case", () => {
  it("leaves out only the case the exception names", () => {
    const rules = [rule("rule1", [lit("A", true)], "all", [lit("Paid")])];
    assert.deepEqual(obligedCases(rules, EVERY_CASE), ["assume3", "assume4"]);
  });

  it("flips an exception that is already negative", () => {
    const rules = [rule("rule1", [lit("A")], "all", [lit("Paid")])];
    assert.deepEqual(obligedCases(rules, EVERY_CASE), ["assume1", "assume2"]);
  });

  it("splits an exception on A and B so only the case with both is left out", () => {
    const rules = [
      rule("rule1a", [lit("A", true)], "all", [lit("Paid")]),
      rule("rule1b", [lit("B", true)], "all", [lit("Paid")]),
    ];
    assert.deepEqual(obligedCases(rules, EVERY_CASE), ["assume2", "assume3", "assume4"]);
  });

  it("leaves out every case with A or B for an exception on A or B", () => {
    const rules = [rule("rule1", [lit("A", true), lit("B", true)], "all", [lit("Paid")])];
    assert.deepEqual(obligedCases(rules, EVERY_CASE), ["assume4"]);
  });

  it("keeps the rule's own condition beside the exception", () => {
    const rules = [rule("rule1", [lit("B"), lit("A", true)], "all", [lit("Paid")])];
    assert.deepEqual(obligedCases(rules, EVERY_CASE), ["assume3"]);
  });
});

describe("conflicts around exceptions", () => {
  const PREDICATES = ["A", "B", "Paid"];

  it("finds no conflict once the excepted rule leaves the exception out", () => {
    const paid = rule("rule1", [lit("A", true)], "all", [lit("Paid")]);
    const unpaid = rule("rule2", [lit("A")], "all", [lit("Paid", true)]);
    const formalization = formalizationOf(
      PREDICATES,
      [paid, unpaid],
      [[lit("A")], [lit("A", true)]],
    );
    assert.deepEqual(analyze(formalization).conflicts, []);
  });

  it("still finds the conflict when the narrower rule was not written as an exception", () => {
    const paid = rule("rule1", [], "all", [lit("Paid")]);
    const unpaid = rule("rule2", [lit("A")], "all", [lit("Paid", true)]);
    const formalization = formalizationOf(
      PREDICATES,
      [paid, unpaid],
      [[lit("A")], [lit("A", true)]],
    );
    assert.deepEqual(
      analyze(formalization).conflicts.map((conflict) => conflict.assumption.id),
      ["assume1"],
    );
  });

  it("finds two overlapping exceptions in conflict only with a case meeting both", () => {
    const rules = [
      rule("rule1", [lit("A", true), lit("B", true)], "all", [lit("Paid")]),
      rule("rule2", [lit("A")], "all", [lit("Paid")]),
      rule("rule3", [lit("B")], "all", [lit("Paid", true)]),
    ];
    const separate = [[lit("A")], [lit("A", true)], [lit("B")], [lit("B", true)]];
    assert.deepEqual(analyze(formalizationOf(PREDICATES, rules, separate)).conflicts, []);
    const both = [...separate, [lit("A"), lit("B")]];
    assert.deepEqual(
      analyze(formalizationOf(PREDICATES, rules, both)).conflicts.map(
        (conflict) => conflict.assumption.id,
      ),
      ["assume5"],
    );
  });

  it("finds a conflict outside two exceptions only with a case meeting neither", () => {
    const rules = [
      rule("rule1", [lit("A", true), lit("B", true)], "all", [lit("Paid")]),
      rule("rule2", [], "all", [lit("Paid", true)]),
    ];
    const each = [[lit("A")], [lit("A", true)], [lit("B")], [lit("B", true)], [lit("A"), lit("B")]];
    assert.deepEqual(analyze(formalizationOf(PREDICATES, rules, each)).conflicts, []);
    const neither = [...each, [lit("A", true), lit("B", true)]];
    assert.deepEqual(
      analyze(formalizationOf(PREDICATES, rules, neither)).conflicts.map(
        (conflict) => conflict.assumption.id,
      ),
      ["assume6"],
    );
  });
});

describe("an excepted rule beside an ordinary conditional rule", () => {
  const PREDICATES = ["Private", "Day", "Paid"];
  const rules = [
    rule("rule1", [lit("Private", true)], "all", [lit("Paid")]),
    rule("rule2", [lit("Day")], "all", [lit("Paid", true)]),
  ];
  const each = [[lit("Private")], [lit("Private", true)], [lit("Day")], [lit("Day", true)]];

  it("finds the conflict only with a case where both rules apply", () => {
    assert.deepEqual(analyze(formalizationOf(PREDICATES, rules, each)).conflicts, []);
    const both = [...each, [lit("Private", true), lit("Day")]];
    assert.deepEqual(
      analyze(formalizationOf(PREDICATES, rules, both)).conflicts.map(
        (conflict) => conflict.assumption.id,
      ),
      ["assume5"],
    );
  });
});

describe("a partial exception to a choice", () => {
  const PREDICATES = ["Overseas", "Post", "Online"];
  const cases = [[lit("Overseas")], [lit("Overseas", true)]];
  const domesticNoOnline = rule("rule2", [lit("Overseas", true)], "all", [lit("Online", true)]);

  it("keeps the choice outside the exception, so no conflict appears", () => {
    const rules = [
      rule("rule1a", [lit("Overseas", true)], "any", [lit("Post"), lit("Online")]),
      rule("rule1b", [lit("Overseas")], "all", [lit("Online")]),
      domesticNoOnline,
    ];
    assert.deepEqual(analyze(formalizationOf(PREDICATES, rules, cases)).conflicts, []);
    const noOnline = rule("probe", [], "all", [lit("Online", true)]);
    assert.deepEqual(
      analyze(formalizationOf(PREDICATES, [...rules, noOnline], cases)).conflicts.map(
        (conflict) => conflict.assumption.id,
      ),
      ["assume1"],
    );
  });

  it("keeps the domestic choice: forbidding both conflicts, forbidding only post does not", () => {
    const choiceRules = [
      rule("rule1a", [lit("Overseas", true)], "any", [lit("Post"), lit("Online")]),
      rule("rule1b", [lit("Overseas")], "all", [lit("Online")]),
    ];
    const noPost = rule("probePost", [], "all", [lit("Post", true)]);
    const domesticNoOnlineProbe = rule("probeOnline", [lit("Overseas", true)], "all", [
      lit("Online", true),
    ]);
    const conflictIds = (rules: Rule[]) =>
      analyze(formalizationOf(PREDICATES, rules, cases)).conflicts.map(
        (conflict) => conflict.assumption.id,
      );
    assert.deepEqual(conflictIds([...choiceRules, noPost, domesticNoOnlineProbe]), ["assume2"]);
    assert.deepEqual(conflictIds([...choiceRules, noPost]), []);
  });

  it("would invent a conflict if the choice were split into separate duties", () => {
    const rules = [
      rule("rule1a", [lit("Overseas", true)], "all", [lit("Post")]),
      rule("rule1b", [], "all", [lit("Online")]),
      domesticNoOnline,
    ];
    assert.deepEqual(
      analyze(formalizationOf(PREDICATES, rules, cases)).conflicts.map(
        (conflict) => conflict.assumption.id,
      ),
      ["assume2"],
    );
  });
});

describe("the formalize prompt on conditions folded into an act", () => {
  const { system } = buildFormalizePrompt([], []);

  it("keeps one predicate per act and puts the condition in when", () => {
    assert.match(system, /同じ行いは、条件が違っても同じ述語の id で表してください/);
    assert.match(
      system,
      /行いの述語の説明には、決まりが効く条件を入れず、条件は別の述語にして when に入れます/,
    );
    assert.match(system, /「在宅勤務する（交通費が3万円を超える場合）」のような述語は作りません/);
  });
});
