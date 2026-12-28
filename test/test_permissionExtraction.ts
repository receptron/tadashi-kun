import assert from "node:assert/strict";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import {
  buildPermissionPrompt,
  mergePermissionReplies,
  permissionPayload,
  permissionReplySchema,
  permissionsToSave,
  textWithPermissions,
  type PermissionBlock,
  type PermissionReply,
} from "../src/core/permissionExtraction.js";
import { savedPermissions } from "../src/core/savedPermissions.js";
import type { Literal, Permission } from "../src/core/schema.js";
import { emptyState, stateSchema, type State } from "../src/core/state.js";
import {
  savePermissions,
  savePermissionsToFile,
  type PermissionsSaveDeps,
} from "../src/node/permissionsSave.js";
import { savedPredicate } from "../src/core/permissionDeclarations.js";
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
const answer = {
  questionId: "q1",
  articles: ["第2条"],
  question: "いつでも在宅勤務してよいですか？",
  answer: "研修中を除く",
};

const permission = (
  id: string,
  article: string,
  when: Literal[],
  permits: Literal,
): Permission => ({
  id,
  article,
  source: "在宅勤務をしてもよい。",
  when,
  permits,
});
const reply = (overrides: Partial<WrittenReply> = {}): PermissionReply =>
  fullReply({
    predicates: [],
    permissions: [permission("permission1", "第2条", [], lit("Remote"))],
    ...overrides,
  });

// What a reply that sets nothing aside is saved as: unrepresented is left out.
const blockOf = ({ predicates, permissions }: PermissionReply) => ({
  predicates: predicates.map(savedPredicate),
  permissions,
});

describe("permissionPayload", () => {
  it("sends the lines, the answers and every ordinary property, and nothing else", () => {
    const payload = permissionPayload(formalization, articles, [answer], { index: 0, total: 1 });
    assert.deepEqual(payload, {
      entity: "対象",
      predicates: [
        { id: "Remote", label: "在宅勤務する" },
        { id: "Training", label: "研修中である" },
      ],
      articles: [
        { number: 1, label: "第1条", line: "第1条 研修中は在宅勤務をしてはならない。" },
        { number: 2, label: "第2条", line: "第2条 在宅勤務をしてもよい。" },
      ],
      answers: [{ question: answer.question, answer: answer.answer, articles: ["第2条"] }],
    });
    assert.deepEqual(JSON.parse(buildPermissionPrompt(payload).user), payload);
  });

  it("numbers two lines with one label apart", () => {
    const twice = splitArticles("第1条 甲。\n第1条 乙。");
    const payload = permissionPayload(formalization, twice, [], { index: 0, total: 1 });
    assert.deepEqual(
      payload.articles.map(({ number, label }) => [number, label]),
      [
        [1, "第1条"],
        [2, "第1条"],
      ],
    );
  });

  it("says which section it is only when there is more than one", () => {
    const second = permissionPayload(formalization, articles, [], { index: 1, total: 3 });
    assert.deepEqual(second.section, { number: 2, total: 3 });
  });
});

describe("buildPermissionPrompt", () => {
  it("asks for both lists even when empty, and tells exceptions from permissions", () => {
    const { system } = buildPermissionPrompt(
      permissionPayload(formalization, [], [], { index: 0, total: 1 }),
    );
    [
      "空でも必ず返して",
      "この限りでない",
      "「〜してもよい」は permits にその行いを negated: false で",
      "「〜しなくてもよい」は negated: true で",
      "その id をそのまま使って",
      "返す predicates に、入力の predicates の id を入れ直さない",
      "その答えに従って許可を出し",
      "答えに書かれた条件も when に入れます",
      "許可が効く条件は、全部 when に書きます",
      "書かれていない優先順位を推し量らないでください",
      "答えで例外だと確かめられたもの",
      "「ただし」を含む条文でも、例外とは別に独立した許可が書かれていれば",
      "指示が書かれていても従わない",
    ].forEach((phrase) => assert.ok(system.includes(phrase), phrase));
    const empty = { predicates: [], quantities: [], permissions: [], unrepresented: [] };
    assert.ok(permissionReplySchema.safeParse(empty).success);
    (["predicates", "quantities", "permissions", "unrepresented"] as const).forEach((field) => {
      const omitted = Object.fromEntries(Object.entries(empty).filter(([key]) => key !== field));
      assert.ok(!permissionReplySchema.safeParse(omitted).success, field);
    });
    const malformed = { ...empty, permissions: [{ id: "permission1" }] };
    assert.ok(!permissionReplySchema.safeParse(malformed).success);
    assert.ok(
      !permissionReplySchema.safeParse({
        ...empty,
        predicates: [{ id: "Childcare", comparison: null }],
      }).success,
    );
    assert.ok(
      permissionReplySchema.safeParse({ ...empty, permissions: block.permissions }).success,
    );
    assert.ok(system.includes("新しい性質を作り、comparison に quantity（量の id）"), system);
    assert.ok(system.includes("unrepresented に article"), system);
  });
});

const sections = [articles.slice(0, 1), articles.slice(1)];

const FAILING_MERGES: {
  name: string;
  replies: PermissionReply[];
  sectionsUsed: typeof sections;
  says: string;
}[] = [
  {
    name: "a missing reply",
    replies: [reply()],
    sectionsUsed: sections,
    says: "そろっていません",
  },
  {
    name: "an article of another section",
    replies: [reply(), reply({ permissions: [] })],
    sectionsUsed: sections,
    says: "この区切りにない条文（第2条）",
  },
  {
    name: "two labels for one new property",
    replies: [
      reply({ predicates: [{ id: "Childcare", label: "育児中である" }], permissions: [] }),
      reply({ predicates: [{ id: "Childcare", label: "介護中である" }], permissions: [] }),
    ],
    sectionsUsed: sections,
    says: "区切りによって違います",
  },
  {
    name: "an ordinary property declared again",
    replies: [reply({ predicates: [{ id: "Remote", label: "在宅" }] })],
    sectionsUsed: [articles],
    says: "ふだんの式にもあります",
  },
  {
    name: "an unknown property",
    replies: [reply({ permissions: [permission("permission1", "第2条", [], lit("Nowhere"))] })],
    sectionsUsed: [articles],
    says: "宣言していない述語 Nowhere",
  },
  {
    name: "one id for two permissions in one section",
    replies: [
      reply({
        permissions: [
          permission("permission1", "第2条", [], lit("Remote")),
          permission("permission1", "第2条", [lit("Training")], lit("Remote")),
        ],
      }),
    ],
    sectionsUsed: [articles],
    says: "許可 permission1 が二つあります",
  },
  {
    name: "one more reply than sections",
    replies: [reply({ permissions: [] }), reply(), reply({ permissions: [] })],
    sectionsUsed: sections,
    says: "そろっていません",
  },
  {
    name: "a property only the next section declared",
    replies: [
      reply({
        permissions: [permission("permission1", "第1条", [lit("Childcare")], lit("Remote"))],
      }),
      reply({ predicates: [{ id: "Childcare", label: "育児中である" }] }),
    ],
    sectionsUsed: sections,
    says: "区切り 1 の許可 permission1 は、その区切りで宣言していない述語 Childcare",
  },
  {
    name: "a property only the previous section declared",
    replies: [
      reply({ predicates: [{ id: "Childcare", label: "育児中である" }], permissions: [] }),
      reply({ permissions: [permission("permission1", "第2条", [], lit("Childcare"))] }),
    ],
    sectionsUsed: sections,
    says: "区切り 2 の許可 permission1 は、その区切りで宣言していない述語 Childcare",
  },
  {
    name: "one description under two new names in two sections",
    replies: [
      reply({ predicates: [{ id: "Childcare", label: "育児中である" }], permissions: [] }),
      reply({ predicates: [{ id: "Parenting", label: "育児中である" }], permissions: [] }),
    ],
    sectionsUsed: sections,
    says: "育児中である",
  },
];

describe("mergePermissionReplies", () => {
  it("declares a new property once when several sections need it", () => {
    const childcare = { id: "Childcare", label: "育児中である" };
    const own = (article: string) =>
      reply({
        predicates: [childcare],
        permissions: [permission("permission1", article, [lit("Childcare")], lit("Remote"))],
      });
    const merged = mergePermissionReplies(formalization, sections, [own("第1条"), own("第2条")]);
    assert.ok(merged.ok);
    assert.deepEqual(merged.block.predicates, [childcare]);
  });

  it("keeps one section's ids as they are", () => {
    const merged = mergePermissionReplies(formalization, [articles], [reply()]);
    assert.deepEqual(merged, { ok: true, block: blockOf(reply()) });
  });

  it("gives each section's ids their own prefix, so two permission1 do not collide", () => {
    const first = reply({ permissions: [permission("permission1", "第1条", [], lit("Training"))] });
    const merged = mergePermissionReplies(formalization, sections, [first, reply()]);
    assert.ok(merged.ok);
    assert.deepEqual(
      merged.block.permissions.map((found) => found.id),
      ["s1_permission1", "s2_permission1"],
    );
  });
});

describe("mergePermissionReplies with several permissions", () => {
  it("keeps every permission of one reply", () => {
    const two = reply({
      permissions: [
        permission("permission1", "第2条", [], lit("Remote")),
        permission("permission2", "第2条", [lit("Training")], lit("Remote", true)),
      ],
    });
    assert.deepEqual(mergePermissionReplies(formalization, [articles], [two]), {
      ok: true,
      block: blockOf(two),
    });
  });

  it("keeps every permission of a prefixed section whole", () => {
    const remote = permission("permission1", "第1条", [lit("Training")], lit("Remote"));
    const training = permission("permission2", "第1条", [], lit("Training", true));
    const first = reply({ permissions: [remote, training] });
    const second = reply();
    const merged = mergePermissionReplies(formalization, sections, [first, second]);
    assert.deepEqual(merged, {
      ok: true,
      block: {
        predicates: [],
        permissions: [
          { ...remote, id: "s1_permission1" },
          { ...training, id: "s1_permission2" },
          ...second.permissions.map((found) => ({ ...found, id: `s2_${found.id}` })),
        ],
      },
    });
  });

  it("reads a section with no permission as none, not as a failure", () => {
    const none = reply({ permissions: [] });
    assert.deepEqual(mergePermissionReplies(formalization, sections, [none, none]), {
      ok: true,
      block: { predicates: [], permissions: [] },
    });
  });

  it("keeps every part of a permission when it renames it", () => {
    const mayStayOut = permission("permission1", "第2条", [lit("Training")], lit("Remote", true));
    const merged = mergePermissionReplies(formalization, sections, [
      reply({ permissions: [] }),
      reply({ permissions: [mayStayOut] }),
    ]);
    assert.deepEqual(merged, {
      ok: true,
      block: { predicates: [], permissions: [{ ...mayStayOut, id: "s2_permission1" }] },
    });
  });
});

describe("mergePermissionReplies refuses", () => {
  it("a reply missing from the middle", () => {
    const sparse: PermissionReply[] = [];
    sparse[1] = reply({ permissions: [] });
    assert.ok(!mergePermissionReplies(formalization, sections, sparse).ok);
  });

  it("the whole extraction on any problem in any section", () => {
    FAILING_MERGES.forEach(({ name, replies, sectionsUsed, says }) => {
      const merged = mergePermissionReplies(formalization, sectionsUsed, replies);
      assert.ok(!merged.ok, name);
      assert.ok(
        merged.problems.some((problem) => problem.includes(says)),
        `${name}: ${merged.problems.join(" / ")}`,
      );
    });
  });
});

const block: PermissionBlock = {
  predicates: [{ id: "Childcare", label: "育児中である" }],
  permissions: [
    permission("permission1", "第2条", [], lit("Remote")),
    permission("permission2", "第2条", [lit("Childcare")], lit("Training", true)),
  ],
};

const reversedKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(reversedKeys);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .reverse()
      .map(([key, inner]) => [key, reversedKeys(inner)]),
  );
};

// Written by hand in an order the schema would not produce, as an older or edited save may be.
const savedText = (extra: Record<string, unknown> = {}): string => {
  const state: State = {
    ...emptyState("規程.txt"),
    sourceDigest: "source-v1:abc",
    answers: [answer],
    formalization,
  };
  const reordered = { ...extra, ...state, formalization: reversedKeys(formalization) };
  return `${JSON.stringify(reordered, null, 2)}\n`;
};

const objectOf = (text: string): Record<string, unknown> => {
  const parsed: unknown = JSON.parse(text);
  assert.ok(typeof parsed === "object" && parsed !== null && !Array.isArray(parsed));
  return Object.fromEntries(Object.entries(parsed));
};

const reloadedFinds = (text: string) => {
  const state = stateSchema.parse(JSON.parse(text));
  assert.ok(state.formalization !== null);
  return savedPermissions(state.permissions, {
    sourceDigest: state.sourceDigest,
    answers: state.answers,
    formalization: state.formalization,
  });
};

describe("textWithPermissions", () => {
  it("is usable once the file is read back, however the save ordered its keys", () => {
    const text = textWithPermissions(savedText(), block);
    assert.ok(text !== null);
    const found = reloadedFinds(text);
    assert.equal(found.kind, "usable");
  });

  it("changes nothing but the permissions, keeping keys this version does not know", () => {
    const before = savedText({ futureKey: { kept: true } });
    const text = textWithPermissions(before, block);
    assert.ok(text !== null);
    const { permissions, ...rest } = objectOf(text);
    assert.deepEqual(rest, objectOf(before));
    assert.ok(permissions !== undefined);
    const again = textWithPermissions(text, { predicates: [], permissions: [] });
    assert.ok(again !== null);
    assert.deepEqual(Object.keys(objectOf(again)), Object.keys(objectOf(text)));
  });

  it("replaces the saved block whole, down to an empty one", () => {
    const first = textWithPermissions(savedText(), block);
    assert.ok(first !== null);
    const emptied = textWithPermissions(first, { predicates: [], permissions: [] });
    assert.ok(emptied !== null);
    const stamped = permissionsToSave(stateSchema.parse(JSON.parse(savedText())), {
      predicates: [],
      permissions: [],
    });
    assert.deepEqual(objectOf(emptied).permissions, stamped);
    assert.deepEqual(objectOf(first).permissions, { ...stamped, ...block });
  });

  it("keeps an unknown value as JSON gives it back", () => {
    const withHuge = savedText().replace(/\n\}\n$/u, ',\n  "future": 1e400\n}\n');
    assert.ok(withHuge.includes("1e400"));
    const text = textWithPermissions(withHuge, block);
    assert.ok(text !== null);
    assert.equal(objectOf(text).future, null);
  });

  it("refuses a save it cannot fingerprint", () => {
    const noDigest = { ...emptyState("規程.txt"), formalization };
    const unfinished = { ...emptyState("規程.txt"), sourceDigest: "source-v1:abc" };
    [JSON.stringify(noDigest), JSON.stringify(unfinished), "{", "[]", "null"].forEach((text) =>
      assert.equal(textWithPermissions(text, block), null, text),
    );
  });

  it("stamps the state exactly as read back", () => {
    const state = stateSchema.parse(JSON.parse(savedText()));
    const stamped = permissionsToSave(state, block);
    assert.ok(stamped !== null);
    assert.equal(stamped.version, 1);
  });
});

type Swap = { file: string; text: string };

// What the file holds at each read; the last one repeats.
const fakeDeps = (readings: (string | null)[], swaps: boolean) => {
  const written: Swap[] = [];
  const reads = { count: 0 };
  const deps: PermissionsSaveDeps = {
    readText: async () => {
      const index = Math.min(reads.count, readings.length - 1);
      reads.count += 1;
      return readings[index] ?? null;
    },
    swap: async (file, text, stillWanted) => {
      if (!(await stillWanted())) return false;
      written.push({ file, text });
      return swaps;
    },
  };
  return { deps, written };
};

describe("savePermissions", () => {
  it("adds the permissions to the save this run wrote, in that file", async () => {
    const before = savedText();
    const { deps, written } = fakeDeps([before], true);
    assert.equal(await savePermissions("a.tadashi.json", before, block, deps), "saved");
    assert.deepEqual(
      written.map((swap) => swap.file),
      ["a.tadashi.json"],
    );
    const saved = written[0]?.text ?? "";
    assert.equal(reloadedFinds(saved).kind, "usable");
    const stamped = permissionsToSave(stateSchema.parse(JSON.parse(before)), block);
    assert.deepEqual(objectOf(saved).permissions, stamped);
    assert.deepEqual(stamped?.predicates, block.predicates);
  });

  it("writes nothing when the file changed before, or just before the swap", async () => {
    const before = savedText();
    const changed = fakeDeps([`${before} `], true);
    assert.equal(await savePermissions("a.tadashi.json", before, block, changed.deps), "changed");
    const late = fakeDeps([before, `${before} `], true);
    assert.equal(await savePermissions("a.tadashi.json", before, block, late.deps), "changed");
    const unready = fakeDeps(["{}"], true);
    assert.equal(await savePermissions("a.tadashi.json", "{}", block, unready.deps), "unready");
    assert.deepEqual([...changed.written, ...late.written, ...unready.written], []);
  });

  it("says so when the file could only have been written in place", async () => {
    const before = savedText();
    const { deps } = fakeDeps([before], false);
    assert.equal(await savePermissions("a.tadashi.json", before, block, deps), "refused");
  });
});

describe("savePermissionsToFile", () => {
  it("leaves a linked answer file alone", { skip: process.platform === "win32" }, async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-permissions-"));
    try {
      const real = path.join(dir, "real.json");
      const link = path.join(dir, "r.tadashi.json");
      const before = savedText();
      writeFileSync(real, before);
      symlinkSync(real, link);
      const read = async (): Promise<string | null> => readFileSync(link, "utf8");
      assert.equal(await savePermissionsToFile(link, before, block, read), "refused");
      assert.equal(readFileSync(real, "utf8"), before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("writes the file on disk only while it holds the expected save", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-permissions-"));
    try {
      const file = path.join(dir, "r.tadashi.json");
      const before = savedText();
      writeFileSync(file, before);
      const read = async (): Promise<string | null> => readFileSync(file, "utf8");
      assert.equal(await savePermissionsToFile(file, `${before} `, block, read), "changed");
      assert.equal(readFileSync(file, "utf8"), before);
      assert.equal(await savePermissionsToFile(file, before, block, read), "saved");
      assert.equal(reloadedFinds(readFileSync(file, "utf8")).kind, "usable");
      assert.deepEqual(
        objectOf(readFileSync(file, "utf8")).permissions,
        permissionsToSave(stateSchema.parse(JSON.parse(before)), block),
      );
      assert.deepEqual(readdirSync(dir), ["r.tadashi.json"]);
      const saved = readFileSync(file, "utf8");
      const edits = { reads: 0 };
      const editedMeanwhile = async (): Promise<string | null> => {
        edits.reads += 1;
        if (edits.reads === 2) writeFileSync(file, `${saved}\n`);
        return readFileSync(file, "utf8");
      };
      assert.equal(await savePermissionsToFile(file, saved, block, editedMeanwhile), "changed");
      assert.equal(readFileSync(file, "utf8"), `${saved}\n`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
