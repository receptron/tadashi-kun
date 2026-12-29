import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PERMISSION_LIMITS, permissionClashes } from "../src/core/permissionClashes.js";
import type { Formalization, Literal, Permission, Rule } from "../src/core/schema.js";
import { quietAssumptions } from "../src/core/scenes.js";
import { analyze } from "../src/core/solve.js";
import { createRandom, lit, randomFormalization, rule, seedFromEnv } from "./helpers.js";

const CASES = 300;
const SMALL_VISITS = [0, 1, 2, 3, 5];

const randomPermissions = (random: () => number, formalization: Formalization): Permission[] => {
  const ids = formalization.predicates.map((predicate) => predicate.id);
  const literal = (): Literal => lit(ids[Math.floor(random() * ids.length)] ?? "A", random() < 0.5);
  return Array.from({ length: 1 + Math.floor(random() * 3) }, (__, index) => ({
    id: `permission${index + 1}`,
    article: "第1条",
    source: "してもよい。",
    when: random() < 0.5 ? [] : [literal()],
    permits: literal(),
  }));
};

// The act in the scene must be possible without rules, the scene alone possible under the rules,
// and the act in it not: checked with the ordinary analysis, not the scene search the check uses.
const conflictsIn = (formalization: Formalization, literals: Literal[]): number =>
  analyze({
    ...formalization,
    assumptions: [{ id: "scene", description: "場面", literals }],
  }).conflicts.length;

const generated = (seed: number) => {
  const random = createRandom(seed);
  return Array.from({ length: CASES }, () => {
    const formalization = randomFormalization(random);
    return { formalization, permissions: randomPermissions(random, formalization) };
  });
};

describe("permissionClashes over generated rules and permissions", () => {
  it("reports only scenes the rules allow, where they rule the permitted act out", () => {
    const seed = seedFromEnv();
    console.log(`permissionClashes properties seed: ${seed}`);
    generated(seed).forEach(({ formalization, permissions }) => {
      permissionClashes(formalization, analyze(formalization), permissions).clashes.forEach(
        (clash) => {
          const scene = clash.assumption.literals;
          const acting = [...scene, clash.permission.permits];
          assert.equal(conflictsIn({ ...formalization, rules: [] }, acting), 0, `seed ${seed}`);
          assert.equal(conflictsIn(formalization, scene), 0, `seed ${seed}`);
          assert.equal(conflictsIn(formalization, acting), 1, `seed ${seed}`);
        },
      );
    });
  });

  it("leaves unexamined exactly the permissions with no scene the rules allow and the act fits", () => {
    const seed = seedFromEnv();
    const seen = { examined: 0, unexamined: 0 };
    generated(seed).forEach(({ formalization, permissions }) => {
      const analysis = analyze(formalization);
      const examinable = (permission: Permission): boolean =>
        quietAssumptions(analysis).some((base) => {
          const scene = [...base.literals, ...permission.when];
          const acting = [...scene, permission.permits];
          return (
            conflictsIn({ ...formalization, rules: [] }, acting) === 0 &&
            conflictsIn(formalization, scene) === 0
          );
        });
      const result = permissionClashes(formalization, analysis, permissions);
      const expected = permissions.filter((permission) => !examinable(permission));
      assert.deepEqual(result.unexamined, expected, `seed ${seed}`);
      seen.unexamined += expected.length;
      seen.examined += permissions.length - expected.length;
    });
    assert.ok(seen.unexamined > 0 && seen.examined > 0, `seed ${seed}`);
  });

  it("finds with a smaller visit limit the first of the same clashes, and counts the rest", () => {
    const seed = seedFromEnv();
    generated(seed).forEach(({ formalization, permissions }) => {
      const analysis = analyze(formalization);
      const run = (visits: number) =>
        permissionClashes(formalization, analysis, permissions, { ...PERMISSION_LIMITS, visits });
      const full = run(PERMISSION_LIMITS.visits);
      const candidates = run(0).unvisited;
      assert.equal(full.unvisited, 0, `seed ${seed}`);
      SMALL_VISITS.forEach((visits) => {
        const cut = run(visits);
        assert.deepEqual(cut.clashes, full.clashes.slice(0, cut.clashes.length), `seed ${seed}`);
        assert.equal(cut.unvisited, Math.max(0, candidates - visits), `seed ${seed}`);
      });
    });
  });
});

// Counts every read of a rule's condition, the step any building of a scene has to take.
const counted = (base: Rule, reads: { count: number }): Rule => ({
  ...base,
  get when() {
    reads.count += 1;
    return base.when;
  },
});

describe("permissionClashes preparation", () => {
  it("does not grow with permissions times rules when nothing is visited", () => {
    const readsFor = (permissionCount: number): number => {
      const reads = { count: 0 };
      const rules = Array.from({ length: 30 }, (__, index) =>
        counted(rule(`rule${index}`, [lit(`T${index}`)], "all", [lit("P", true)]), reads),
      );
      const formalization: Formalization = {
        entity: "社員",
        predicates: ["P", ...rules.map((__, index) => `T${index}`)].map((id) => ({
          id,
          label: id,
        })),
        rules,
        assumptions: [],
        limitations: [],
      };
      const analysis = analyze(formalization);
      const permissions = Array.from({ length: permissionCount }, (__, index) => ({
        id: `permission${index}`,
        article: "第1条",
        source: "してもよい。",
        when: [],
        permits: lit("P"),
      }));
      reads.count = 0;
      const result = permissionClashes(formalization, analysis, permissions, {
        ...PERMISSION_LIMITS,
        visits: 0,
      });
      assert.equal(result.unvisited, permissionCount * 31);
      return reads.count;
    };
    assert.equal(readsFor(40), readsFor(1));
  });
});
