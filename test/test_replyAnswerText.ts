import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { z } from "zod";
import { UNREADABLE_ANSWER_MESSAGE } from "../src/core/apiFailure.js";
import {
  parseClaudeOutput,
  parseClaudeStructuredOutput,
  parseWholeAnswer,
  type ParseResult,
} from "../src/core/claudeOutput.js";
import { exampleGenerationSchema } from "../src/core/exampleReply.js";
import { permissionReplySchema } from "../src/core/permissionExtraction.js";
import { formalizationReplySchema } from "../src/core/schema.js";
import { answerWithRetry } from "../src/node/commandAnswer.js";
import { answerTextProblem } from "../src/core/savedJson.js";
import { askAnthropic, askOpenAi } from "./rawReplyFakes.js";

// Every reply here is written as text: a JS object cannot hold a repeated name.
const OVER =
  '{"id":"Over","label":"交通費が3万円を超える","comparison":{"quantity":"Fare","operator":">","value":30000}}';
const OVER_THEN_NULL =
  '{"id":"Over","label":"交通費が3万円を超える","comparison":{"quantity":"Fare","operator":">","value":30000},"comparison":null}';
const GUARDED_WHEN = '"when":[{"predicate":"Over","negated":false}]';
const ESCAPED_WHEN = '"wh\\u0065n":[]';

const formula = (over: string, when: string): string =>
  `{"entity":"出張","quantities":[{"id":"Fare","label":"交通費","unit":"円"}],"predicates":[{"id":"Apply","label":"申請する","comparison":null},${over}],"rules":[{"id":"rule1","article":"第1条","source":"申請する。",${when},"then":{"kind":"all","literals":[{"predicate":"Apply","negated":false}]}}],"assumptions":[],"limitations":[]}`;

const permissions = (when: string, permits: string): string =>
  `{"predicates":[],"quantities":[],"permissions":[{"id":"permission1","article":"第3条","source":"申請しなくてよい。",${when},"permits":${permits}}],"unrepresented":[]}`;

const PERMITS = '{"predicate":"Apply","negated":true}';
const PERMITS_BOTH_WAYS = '{"predicate":"Apply","negated":true,"negated":false}';

const CLEAN_FORMULA = formula(OVER, GUARDED_WHEN);
const CLEAN_PERMISSIONS = permissions(GUARDED_WHEN, PERMITS);

type Reader = <Schema extends z.ZodType>(
  schema: Schema,
  raw: string,
) => ParseResult<z.infer<Schema>>;

const READERS: [string, Reader][] = [
  [
    "claude result text",
    (schema, raw) => parseClaudeOutput(schema, `{"result":${JSON.stringify(raw)}}`),
  ],
  [
    "claude structured output",
    (schema, raw) => {
      const read = parseClaudeStructuredOutput(
        schema,
        `{"type":"result","structured_output":${raw}}`,
      );
      return "refused" in read ? { ok: false, error: read.refused, retryHint: "" } : read;
    },
  ],
  ["codex and openai answer text", (schema, raw) => parseWholeAnswer(schema, raw)],
];

const REFUSED: [string, z.ZodType, string][] = [
  [
    "a rule's condition written twice, once escaped",
    formalizationReplySchema,
    formula(OVER, `${GUARDED_WHEN},${ESCAPED_WHEN}`),
  ],
  [
    "a comparison followed by null",
    formalizationReplySchema,
    formula(OVER_THEN_NULL, GUARDED_WHEN),
  ],
  [
    "a permission's condition written twice, once escaped",
    permissionReplySchema,
    permissions(`${GUARDED_WHEN},${ESCAPED_WHEN}`, PERMITS),
  ],
  [
    "a permit negated both ways",
    permissionReplySchema,
    permissions(GUARDED_WHEN, PERMITS_BOTH_WAYS),
  ],
];

describe("a reply whose text repeats a name in one object", () => {
  READERS.forEach(([path, read]) => {
    it(`reads clean replies on the ${path} path`, () => {
      assert.ok(read(formalizationReplySchema, CLEAN_FORMULA).ok);
      assert.ok(read(permissionReplySchema, CLEAN_PERMISSIONS).ok);
    });

    REFUSED.forEach(([what, schema, raw]) => {
      it(`is refused on the ${path} path: ${what}`, () => {
        const result = read(schema, raw);
        assert.equal(result.ok, false);
        assert.match(result.ok ? "" : result.error, /が二度あります/);
      });
    });
  });

  (
    [
      ["OpenAI", askOpenAi],
      ["Anthropic", askAnthropic],
    ] as const
  ).forEach(([name, ask]) => {
    it(`stops a permit negated both ways from ${name}, and reads the clean one`, async () => {
      const twice = permissions(GUARDED_WHEN, PERMITS_BOTH_WAYS);
      await assert.rejects(ask(permissionReplySchema, twice), {
        message: UNREADABLE_ANSWER_MESSAGE,
      });
      const clean = await ask(permissionReplySchema, CLEAN_PERMISSIONS);
      assert.equal(clean.permissions[0]?.permits.negated, true);
    });
  });
});

const resultText = <Schema extends z.ZodType>(schema: Schema, text: string) =>
  parseClaudeOutput(schema, `{"result":${JSON.stringify(text)}}`);

describe("a reply written as an array in claude's result text", () => {
  it("is refused when something sits beside the answer", () => {
    const read = resultText(
      formalizationReplySchema,
      `[${formula(OVER, '"when":[]')},["when","Fare",">",30000]]`,
    );
    assert.equal(read.ok, false);
    const fenced = resultText(
      permissionReplySchema,
      `\`\`\`json\n[${permissions('"when":[]', PERMITS)},["when"]]\n\`\`\``,
    );
    assert.equal(fenced.ok, false);
  });

  it("is read when the answer is the only element", () => {
    assert.ok(resultText(formalizationReplySchema, `[${CLEAN_FORMULA}]`).ok);
  });
});

const FENCE = "```";
const SIBLING = '["when","Fare",">",30000]';
const UNGUARDED: [string, z.ZodType, string][] = [
  ["formula", formalizationReplySchema, formula(OVER, '"when":[]')],
  ["permission", permissionReplySchema, permissions('"when":[]', PERMITS)],
];

// Each wraps an answer with an empty condition so that something else can be read as its guard.
const WRAPPED: [string, (answer: string) => string][] = [
  ["nested in a further array", (answer) => `[[${answer},${SIBLING}]]`],
  ["after prose", (answer) => `答えです: [${answer},${SIBLING}]`],
  ["in an inline fence", (answer) => `答えです: ${FENCE}json [${answer},${SIBLING}]${FENCE}`],
  ["in a fenced block", (answer) => `${FENCE}json\n[${answer},${SIBLING}]\n${FENCE}`],
  [
    "between backticks quoted in strings",
    (answer) => `[{"before":"${FENCE}json","answer":${answer},"after":"${FENCE}"}]`,
  ],
  [
    "between backticks quoted in an object's strings",
    (answer) => `{"before":"${FENCE}json","answer":${answer},"after":"${FENCE}"}`,
  ],
];

describe("the one JSON value of a gated answer in claude's result text", () => {
  UNGUARDED.forEach(([kind, schema, answer]) => {
    WRAPPED.forEach(([how, wrap]) => {
      it(`refuses a ${kind} reply ${how}`, () => {
        assert.equal(resultText(schema, wrap(answer)).ok, false);
      });
    });
  });

  it("reads back a lone formula whose limitations quote triple backticks", () => {
    const quoting = CLEAN_FORMULA.replace(
      '"limitations":[]',
      `"limitations":["${FENCE}json {\\"x\\":[1]} ${FENCE}"]`,
    );
    const read = resultText(formalizationReplySchema, `[${quoting}]`);
    assert.ok(read.ok);
    assert.deepEqual(read.value, JSON.parse(quoting));
  });

  it("reads back a lone permission reply whose source quotes triple backticks", () => {
    const quoting = CLEAN_PERMISSIONS.replace("申請しなくてよい。", `${FENCE}{\\"x\\":1}${FENCE}`);
    const read = resultText(permissionReplySchema, `[${quoting}]`);
    assert.ok(read.ok);
    assert.deepEqual(read.value, JSON.parse(quoting));
  });
});

// An example reply is not judged on its text: a refusal beside a sibling repeating a name is kept,
// and nothing is asked again that could turn the refusal into a translation.
const EXAMPLE_REFUSAL =
  '{"examples":[{"id":"e1","unsupported":["承認"],"premise":[],"expected":[]},{"id":"e1","premise":[],"premise":[]}]}';
const EXAMPLE_TRANSLATED =
  '{"examples":[{"id":"e1","premise":[{"predicate":"Applied","negated":false}],"expected":[{"index":0,"literal":{"predicate":"Applied","negated":false}}],"unsupported":[]}]}';

const EXAMPLE_READERS: [string, (raw: string) => ParseResult<unknown>][] = [
  ["codex answer text", (raw) => parseWholeAnswer(exampleGenerationSchema(["e1"]), raw)],
  [
    "claude result text",
    (raw) =>
      parseClaudeOutput(exampleGenerationSchema(["e1"]), `{"result":${JSON.stringify(raw)}}`),
  ],
];

describe("an example reply with a refusal and a sibling repeating a name", () => {
  EXAMPLE_READERS.forEach(([path, read]) => {
    it(`keeps the refusal in one call on the ${path} path`, async () => {
      const answers = [EXAMPLE_REFUSAL, EXAMPLE_TRANSLATED];
      const calls = { count: 0 };
      const value = await answerWithRetry(
        async () => {
          calls.count += 1;
          return read(answers.shift() ?? "");
        },
        (error) => new Error(error),
      );
      assert.equal(calls.count, 1);
      assert.deepEqual(value, {
        examples: [{ id: "e1", premise: [], expected: [], unsupported: ["承認"] }],
      });
    });
  });
});

describe("the root a gated answer's text may have", () => {
  it("is one object, or an array holding just that object", () => {
    assert.equal(answerTextProblem("{}"), undefined);
    assert.equal(answerTextProblem("[{}]"), undefined);
    ["[[{}]]", '["x"]', "[]", "[{},{}]", "3"].forEach((text) =>
      assert.notEqual(answerTextProblem(text), undefined, text),
    );
  });

  it("is found after prose when it is an array holding the answer", () => {
    assert.ok(resultText(formalizationReplySchema, `答えです: [${CLEAN_FORMULA}]`).ok);
    assert.ok(
      resultText(permissionReplySchema, `答えです:\n[${CLEAN_PERMISSIONS}]\n以上です。`).ok,
    );
  });
});
