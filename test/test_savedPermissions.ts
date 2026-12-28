import assert from "node:assert/strict";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  permissionBasisDigest,
  permissionProblems,
  savedPermissions,
  UNREADABLE_PERMISSIONS,
  type CurrentWork,
  type PermissionBasis,
  type SavedPermissions,
} from "../src/core/savedPermissions.js";
import type { Literal, Permission } from "../src/core/schema.js";
import { emptyState, stateSchema } from "../src/core/state.js";
import { runCli } from "./cliRun.js";
import { inTempDir } from "./cliFakes.js";
import { examplePath, formalizationOf, lit, rule } from "./helpers.js";

const assumption = { id: "assume1", description: "研修中", literals: [lit("Training")] };
const formalization = formalizationOf(
  ["Remote", "Training"],
  [rule("rule1", [lit("Training")], "all", [lit("Remote", true)])],
);
const answer = {
  questionId: "q1",
  articles: ["第1条"],
  question: "研修中も在宅勤務できますか？",
  answer: "できない",
};
const basis: PermissionBasis = {
  sourceDigest: "source-v1:abc",
  answers: [answer],
  formalization: { ...formalization, assumptions: [assumption], limitations: ["数量は表せない"] },
};

const flippedRule = rule("rule1", [lit("Training")], "all", [lit("Remote")]);

const permission = (id: string, when: Literal[], permits: Literal): Permission => ({
  id,
  article: "第1条",
  source: "在宅勤務してもよい。",
  when,
  permits,
});
const mayWorkRemotely = permission("permission1", [], lit("Remote"));

const saved = (overrides: Partial<SavedPermissions> = {}): SavedPermissions => ({
  version: 1,
  basisDigest: permissionBasisDigest(basis),
  predicates: [],
  permissions: [mayWorkRemotely],
  ...overrides,
});

describe("savedPermissions", () => {
  it("uses permissions read from the same text, answers and formulas", () => {
    const childcare = { id: "Childcare", label: "育児中である" };
    const own = saved({
      predicates: [childcare],
      permissions: [permission("permission2", [lit("Childcare")], lit("Remote"))],
    });
    assert.deepEqual(savedPermissions(own, basis), {
      kind: "usable",
      predicates: [...basis.formalization.predicates, childcare],
      quantities: [],
      permissions: own.permissions,
      unrepresented: [],
    });
  });

  it("tells none read apart from none found", () => {
    assert.deepEqual(savedPermissions(undefined, basis), { kind: "absent" });
    assert.deepEqual(savedPermissions(saved({ permissions: [] }), basis), {
      kind: "usable",
      predicates: basis.formalization.predicates,
      quantities: [],
      permissions: [],
      unrepresented: [],
    });
  });

  it("does not use permissions once anything they were read from changed", () => {
    const formulas = basis.formalization;
    const changes: CurrentWork[] = [
      { ...basis, sourceDigest: "source-v1:other" },
      { ...basis, sourceDigest: undefined },
      { ...basis, answers: [] },
      { ...basis, answers: [{ ...answer, answer: "例外としてできる" }] },
      { ...basis, answers: [{ ...answer, question: "研修中は？" }] },
      { ...basis, answers: [{ ...answer, questionId: "q2" }] },
      { ...basis, answers: [{ ...answer, articles: ["第2条"] }] },
      { ...basis, answers: [{ ...answer, articles: [] }] },
      { ...basis, formalization: { ...formulas, entity: "社員" } },
      { ...basis, formalization: { ...formulas, rules: [] } },
      { ...basis, formalization: { ...formulas, rules: [flippedRule] } },
      { ...basis, formalization: { ...formulas, assumptions: [] } },
      { ...basis, formalization: { ...formulas, limitations: [] } },
      {
        ...basis,
        formalization: {
          ...formulas,
          predicates: [{ id: "Remote", label: "出社しない" }, ...formulas.predicates.slice(1)],
        },
      },
    ];
    changes.forEach((changed) => {
      assert.deepEqual(savedPermissions(saved(), changed), { kind: "stale" });
    });
  });
});

describe("savedPermissions refuses", () => {
  it("permissions with problems, and says what they are", () => {
    const result = savedPermissions(
      saved({ permissions: [mayWorkRemotely, mayWorkRemotely] }),
      basis,
    );
    assert.deepEqual(result, { kind: "invalid", problems: ["許可 permission1 が二つあります"] });
  });

  it("a saved block it cannot read, without failing", () => {
    const unreadable = { kind: "invalid", problems: [UNREADABLE_PERMISSIONS] };
    const noPermits = { ...saved(), permissions: [{ ...mayWorkRemotely, permits: undefined }] };
    assert.deepEqual(savedPermissions(noPermits, basis), unreadable);
    assert.deepEqual(savedPermissions({ ...saved(), version: 2 }, basis), unreadable);
    assert.deepEqual(savedPermissions(null, basis), unreadable);
  });
});

const ALIASES = 50;
const ALIAS_PROBLEM = (label: string) =>
  `述語の説明「${label}」が二つの名前に付いています。同じ性質なら一つの名前にまとめ、違う性質なら説明を分けてください`;

describe("permissionProblems", () => {
  it("finds every kind of problem, each once", () => {
    const problems = permissionProblems(
      formalization,
      saved({
        predicates: [
          { id: "Remote", label: "在宅である" },
          { id: "Childcare", label: "育児中である" },
          { id: "Childcare", label: "育児中である" },
          { id: "Remote2", label: " Remote " },
        ],
        permissions: [
          permission("permission1", [lit("Unknown"), lit("Unknown")], lit("Elsewhere")),
          permission("permission1", [lit("Training"), lit("Training", true)], lit("Remote")),
        ],
      }),
    );
    assert.deepEqual(problems, [
      "述語 Remote は、ふだんの式にもあります",
      "述語 Childcare が二つあります",
      ALIAS_PROBLEM("育児中である"),
      "述語の説明「Remote」が二つの名前に付いています。同じ性質なら一つの名前にまとめ、違う性質なら説明を分けてください",
      "許可 permission1 が二つあります",
      "述語 Unknown がどこにもありません",
      "述語 Elsewhere がどこにもありません",
      "許可 permission1 の条件が食い違っています",
    ]);
  });

  it("finds one description under two names, in either vocabulary, once per description", () => {
    const aliases = Array.from({ length: ALIASES }, (_, index) => ({
      id: `Parenting${index}`,
      label: index % 2 === 0 ? "育児中である" : " 育児中である ",
    }));
    const ownOnly = permissionProblems(formalization, saved({ predicates: aliases }));
    assert.deepEqual(ownOnly, [ALIAS_PROBLEM("育児中である")]);
    const ordinaryAlias = {
      ...formalization,
      predicates: [...formalization.predicates, { id: "Remote2", label: "Remote" }],
    };
    assert.deepEqual(permissionProblems(ordinaryAlias, saved()), [ALIAS_PROBLEM("Remote")]);
  });

  it("has nothing to say about well-formed permissions", () => {
    const childcare = { id: "Childcare", label: "育児中である" };
    const wellFormed = saved({
      predicates: [childcare],
      permissions: [
        permission("permission1", [lit("Training", true)], lit("Remote")),
        permission("permission2", [lit("Training"), lit("Training")], lit("Childcare")),
      ],
    });
    assert.deepEqual(permissionProblems(formalization, wellFormed), []);
  });
});

const BUNDLED = "出張規程-修正版";

describe("the saved permissions in the state file", () => {
  it("reads a save without them, and keeps whatever is there", () => {
    const old = { ...emptyState("規程.txt"), formalization };
    assert.equal(stateSchema.parse(old).permissions, undefined);
    const broken = { ...saved(), version: 2 };
    assert.deepEqual(stateSchema.parse({ ...old, permissions: broken }).permissions, broken);
  });

  it("uses them again after the answer file is written and read back", () => {
    const state = {
      ...emptyState("規程.txt"),
      sourceDigest: basis.sourceDigest,
      answers: [answer],
      formalization: basis.formalization,
      permissions: saved(),
    };
    const reloaded = stateSchema.parse(JSON.parse(JSON.stringify(state)));
    assert.equal(
      savedPermissions(reloaded.permissions, {
        sourceDigest: reloaded.sourceDigest,
        answers: reloaded.answers,
        formalization: reloaded.formalization ?? formalization,
      }).kind,
      "usable",
    );
  });

  it("does not change an ordinary run when they cannot be read", () => {
    inTempDir((dir) => {
      const source = path.join(dir, `${BUNDLED}.txt`);
      const stateFile = path.join(dir, `${BUNDLED}.tadashi.json`);
      copyFileSync(examplePath(`${BUNDLED}.txt`), source);
      copyFileSync(examplePath(`${BUNDLED}.tadashi.json`), stateFile);
      const plain = runCli("verify", source, "--no-lean");
      assert.equal(plain.status, 0, plain.stderr);
      const state: unknown = JSON.parse(readFileSync(stateFile, "utf8"));
      assert.ok(typeof state === "object" && state !== null);
      writeFileSync(stateFile, JSON.stringify({ ...state, permissions: { version: 2 } }));
      const result = runCli("verify", source, "--no-lean");
      assert.equal(result.status, plain.status, result.stderr);
      assert.equal(result.stdout, plain.stdout);
    });
  });
});

const DEEP = 20000;
const nested = (depth: number): unknown =>
  Array.from({ length: depth }).reduce<unknown>((inner) => [inner], 0);

describe("the saved permissions kept in the answer file", () => {
  it("are replaced when absurdly deep, so the file can still be written", () => {
    const old = { ...emptyState("規程.txt"), formalization };
    const deepInside = { version: 2, shallow: [1], extra: { more: nested(DEEP) } };
    [nested(DEEP), deepInside].forEach((deep) => {
      const parsed = stateSchema.parse({ ...old, permissions: deep });
      assert.equal(parsed.permissions, null);
      assert.doesNotThrow(() => JSON.stringify(parsed, null, 2));
    });
    const parsed = stateSchema.parse({ ...old, permissions: nested(DEEP) });
    assert.deepEqual(savedPermissions(parsed.permissions, { ...basis }).kind, "invalid");
    const later = { version: 2, permissions: [[["形の決まっていない先の版"]]] };
    assert.deepEqual(stateSchema.parse({ ...old, permissions: later }).permissions, later);
  });
});

// Written from a parsed answer file by this version; a change to how the key is made must fail here.
const PINNED_KEY = "permissions-basis-v1:a59776ca94b51";
const twoOfEach = stateSchema.parse({
  ...emptyState("規程.txt"),
  sourceDigest: "source-v1:pinned",
  answers: [answer, { ...answer, questionId: "q2", articles: ["第2条"], answer: "はい" }],
  formalization: {
    ...basis.formalization,
    rules: [...formalization.rules, rule("rule2", [lit("Remote")], "all", [lit("Training", true)])],
  },
});
const pinnedWork = {
  sourceDigest: twoOfEach.sourceDigest,
  answers: twoOfEach.answers,
  formalization: twoOfEach.formalization ?? formalization,
};
const mayStayOut = permission("permission2", [lit("Remote")], lit("Training", true));

describe("a key made by this version", () => {
  it("keeps working after the file is written and read back", () => {
    const block = saved({ basisDigest: PINNED_KEY, permissions: [mayWorkRemotely, mayStayOut] });
    const reloaded = stateSchema.parse(
      JSON.parse(JSON.stringify({ ...twoOfEach, permissions: block })),
    );
    assert.deepEqual(savedPermissions(reloaded.permissions, pinnedWork), {
      kind: "usable",
      predicates: pinnedWork.formalization.predicates,
      quantities: [],
      permissions: [mayWorkRemotely, mayStayOut],
      unrepresented: [],
    });
  });

  it("goes stale when only the second answer or only the second rule changes", () => {
    const block = saved({ basisDigest: PINNED_KEY });
    const [firstAnswer, secondAnswer] = pinnedWork.answers;
    const [firstRule, secondRule] = pinnedWork.formalization.rules;
    assert.ok(firstAnswer && secondAnswer && firstRule && secondRule);
    const changed: CurrentWork[] = [
      { ...pinnedWork, answers: [firstAnswer, { ...secondAnswer, answer: "いいえ" }] },
      {
        ...pinnedWork,
        formalization: {
          ...pinnedWork.formalization,
          rules: [firstRule, { ...secondRule, when: [] }],
        },
      },
    ];
    changed.forEach((work) => {
      assert.deepEqual(savedPermissions(block, work), { kind: "stale" });
    });
  });
});
