import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { vocabularyDigest } from "../src/core/exampleCache.js";
import {
  permissionProblems,
  savedPermissions,
  savedPermissionsSchema,
  type SavedPermissions,
} from "../src/core/savedPermissions.js";
import type { Literal, Permission } from "../src/core/schema.js";
import { emptyState, stateSchema } from "../src/core/state.js";
import { formalizationOf, lit, rule } from "./helpers.js";

const DIGEST = "source-v1:abc";
const formalization = formalizationOf(
  ["Remote", "Training"],
  [rule("rule1", [lit("Training")], "all", [lit("Remote", true)])],
);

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
  sourceDigest: DIGEST,
  vocabularyDigest: vocabularyDigest(formalization),
  predicates: [],
  permissions: [mayWorkRemotely],
  ...overrides,
});

describe("savedPermissions", () => {
  it("uses permissions read from the same text and the same predicates", () => {
    const childcare = { id: "Childcare", label: "育児中である" };
    const own = saved({
      predicates: [childcare],
      permissions: [permission("permission2", [lit("Childcare")], lit("Remote"))],
    });
    assert.deepEqual(savedPermissions(own, formalization, DIGEST), {
      kind: "usable",
      predicates: [...formalization.predicates, childcare],
      permissions: own.permissions,
    });
  });

  it("tells none read apart from none found", () => {
    assert.deepEqual(savedPermissions(undefined, formalization, DIGEST), { kind: "absent" });
    assert.deepEqual(savedPermissions(saved({ permissions: [] }), formalization, DIGEST), {
      kind: "usable",
      predicates: formalization.predicates,
      permissions: [],
    });
  });

  it("does not use permissions once the text or the predicates changed", () => {
    const stale = { kind: "stale" };
    assert.deepEqual(savedPermissions(saved(), formalization, "source-v1:other"), stale);
    assert.deepEqual(savedPermissions(saved(), formalization, undefined), stale);
    const relabeled = {
      ...formalization,
      predicates: [{ id: "Remote", label: "出社しない" }, ...formalization.predicates.slice(1)],
    };
    assert.deepEqual(savedPermissions(saved(), relabeled, DIGEST), stale);
    assert.deepEqual(
      savedPermissions(saved(), { ...formalization, entity: "社員" }, DIGEST),
      stale,
    );
  });

  it("does not use permissions with problems, and says what they are", () => {
    const result = savedPermissions(
      saved({ permissions: [mayWorkRemotely, mayWorkRemotely] }),
      formalization,
      DIGEST,
    );
    assert.deepEqual(result, { kind: "invalid", problems: ["許可 permission1 が二つあります"] });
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
      "許可 permission1 が二つあります",
      "述語 Unknown がどこにもありません",
      "述語 Elsewhere がどこにもありません",
      "許可 permission1 の条件が食い違っています",
    ]);
  });

  it("has nothing to say about well-formed permissions", () => {
    assert.deepEqual(permissionProblems(formalization, saved()), []);
  });
});

describe("the saved permissions in the state file", () => {
  it("reads a save without them, and keeps them when present", () => {
    const old = { ...emptyState("規程.txt"), formalization };
    assert.equal(stateSchema.parse(old).permissions, undefined);
    const withPermissions = stateSchema.parse({ ...old, permissions: saved() });
    assert.deepEqual(withPermissions.permissions, saved());
  });

  it("refuses a permission that carries a conclusion's shape in place of permits", () => {
    const broken = { ...saved(), permissions: [{ ...mayWorkRemotely, permits: undefined }] };
    assert.equal(savedPermissionsSchema.safeParse(broken).success, false);
    assert.equal(savedPermissionsSchema.safeParse({ ...saved(), version: 2 }).success, false);
  });
});
