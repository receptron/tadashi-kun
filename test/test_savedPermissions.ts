import assert from "node:assert/strict";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  permissionBasisDigest,
  permissionProblems,
  savedPermissions,
  UNREADABLE_PERMISSIONS,
  type PermissionBasis,
  type SavedPermissions,
} from "../src/core/savedPermissions.js";
import type { Literal, Permission } from "../src/core/schema.js";
import { emptyState, stateSchema } from "../src/core/state.js";
import { runCli } from "./cliRun.js";
import { inTempDir } from "./cliFakes.js";
import { examplePath, formalizationOf, lit, rule } from "./helpers.js";

const formalization = formalizationOf(
  ["Remote", "Training"],
  [rule("rule1", [lit("Training")], "all", [lit("Remote", true)])],
);
const answer = { questionId: "q1", question: "研修中も在宅勤務できますか？", answer: "できない" };
const basis: PermissionBasis = {
  sourceDigest: "source-v1:abc",
  answers: [answer],
  formalization,
};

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
      predicates: [...formalization.predicates, childcare],
      permissions: own.permissions,
    });
  });

  it("tells none read apart from none found", () => {
    assert.deepEqual(savedPermissions(undefined, basis), { kind: "absent" });
    assert.deepEqual(savedPermissions(saved({ permissions: [] }), basis), {
      kind: "usable",
      predicates: formalization.predicates,
      permissions: [],
    });
  });

  it("does not use permissions once anything they were read from changed", () => {
    const changes: PermissionBasis[] = [
      { ...basis, sourceDigest: "source-v1:other" },
      { ...basis, sourceDigest: undefined },
      { ...basis, answers: [] },
      { ...basis, answers: [{ ...answer, answer: "例外としてできる" }] },
      { ...basis, answers: [{ ...answer, question: "研修中は？" }] },
      { ...basis, formalization: { ...formalization, entity: "社員" } },
      { ...basis, formalization: { ...formalization, rules: [] } },
      {
        ...basis,
        formalization: {
          ...formalization,
          predicates: [{ id: "Remote", label: "出社しない" }, ...formalization.predicates.slice(1)],
        },
      },
    ];
    changes.forEach((changed) => {
      assert.deepEqual(savedPermissions(saved(), changed), { kind: "stale" });
    });
  });

  it("does not use permissions with problems, and says what they are", () => {
    const result = savedPermissions(
      saved({ permissions: [mayWorkRemotely, mayWorkRemotely] }),
      basis,
    );
    assert.deepEqual(result, { kind: "invalid", problems: ["許可 permission1 が二つあります"] });
  });

  it("reports a saved block it cannot read instead of failing", () => {
    const unreadable = { kind: "invalid", problems: [UNREADABLE_PERMISSIONS] };
    const noPermits = { ...saved(), permissions: [{ ...mayWorkRemotely, permits: undefined }] };
    assert.deepEqual(savedPermissions(noPermits, basis), unreadable);
    assert.deepEqual(savedPermissions({ ...saved(), version: 2 }, basis), unreadable);
    assert.deepEqual(savedPermissions(null, basis), unreadable);
  });
});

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
      "述語 Remote2 は、述語 Remote と同じ説明です",
      "許可 permission1 が二つあります",
      "述語 Unknown がどこにもありません",
      "述語 Elsewhere がどこにもありません",
      "許可 permission1 の条件が食い違っています",
    ]);
  });

  it("finds two permission-only predicates with the same description", () => {
    const problems = permissionProblems(
      formalization,
      saved({
        predicates: [
          { id: "Childcare", label: "育児中である" },
          { id: "Parenting", label: "育児中である " },
        ],
      }),
    );
    assert.deepEqual(problems, ["述語 Parenting は、述語 Childcare と同じ説明です"]);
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
    assert.deepEqual(stateSchema.parse({ ...old, permissions: saved() }).permissions, saved());
    const broken = { ...saved(), version: 2 };
    assert.deepEqual(stateSchema.parse({ ...old, permissions: broken }).permissions, broken);
  });

  it("does not change an ordinary run when they cannot be read", () => {
    inTempDir((dir) => {
      const source = path.join(dir, `${BUNDLED}.txt`);
      const stateFile = path.join(dir, `${BUNDLED}.tadashi.json`);
      copyFileSync(examplePath(`${BUNDLED}.txt`), source);
      copyFileSync(examplePath(`${BUNDLED}.tadashi.json`), stateFile);
      const plain = runCli("verify", source, "--no-lean");
      const state: unknown = JSON.parse(readFileSync(stateFile, "utf8"));
      assert.ok(typeof state === "object" && state !== null);
      writeFileSync(stateFile, JSON.stringify({ ...state, permissions: { version: 2 } }));
      const result = runCli("verify", source, "--no-lean");
      assert.equal(result.status, plain.status, result.stderr);
      assert.equal(result.stdout, plain.stdout);
    });
  });
});
