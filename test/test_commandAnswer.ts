import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import { parseAnswerText } from "../src/core/claudeOutput.js";
import { answerWithRetry, commandPrompt } from "../src/node/commandAnswer.js";

const schema = z.object({ answer: z.number() });

type Asked = { retryHints: (string | null)[] };

// Hands out the answers in order, reading each the way the claude command's answer is read.
const answering = (answers: string[], asked: Asked) => async (retryHint: string | null) => {
  asked.retryHints.push(retryHint);
  return parseAnswerText(schema, answers[asked.retryHints.length - 1] ?? "");
};

const giveUp = (error: string) => new Error(`諦めました: ${error}`);

describe("answerWithRetry with the JSON-only rule", () => {
  it("asks once more when prose with a stray brace wraps the answer, and uses the second", async () => {
    const asked: Asked = { retryHints: [] };
    const answers = ['記号 { は使えません。答え: {"answer":1}', '{"answer":2}'];
    assert.deepEqual(await answerWithRetry(answering(answers, asked), giveUp), { answer: 2 });
    assert.equal(asked.retryHints.length, 2);
    assert.equal(asked.retryHints[0], null);
    assert.equal(asked.retryHints[1], "答えを JSON として読めませんでした。");
  });

  it("stops after two unreadable answers and says why", async () => {
    const asked: Asked = { retryHints: [] };
    const answers = ["例: {} のあとに答え", "答えは書けません"];
    await assert.rejects(
      answerWithRetry(answering(answers, asked), giveUp),
      /諦めました: 答えに JSON が見つかりません/u,
    );
    assert.equal(asked.retryHints.length, 2);
  });

  it("uses an answer that is one JSON object whole at once, braces and fences inside or not", async () => {
    const asked: Asked = { retryHints: [] };
    const whole = '{"answer":3,"note":"``` と { と } は文字です"}';
    const answer = await answerWithRetry(
      answering([`\`\`\`json\n${whole}\n\`\`\``], asked),
      giveUp,
    );
    assert.deepEqual(answer, { answer: 3 });
    assert.equal(asked.retryHints.length, 1);
  });
});

describe("commandPrompt", () => {
  const prompt = { system: "指示", user: "問い" };

  it("asks for JSON alone, with the schema", () => {
    const text = commandPrompt(schema, prompt, null);
    assert.match(text, /JSON だけを返してください/u);
    assert.ok(text.includes(JSON.stringify(z.toJSONSchema(schema))), text);
    assert.ok(!text.includes("前回の答え"), text);
  });

  it("names why the previous answer was refused when asking again", () => {
    assert.match(
      commandPrompt(schema, prompt, "答えに JSON が見つかりませんでした。"),
      /前回の答えは次の理由で受け付けられませんでした。直して返してください: 答えに JSON が見つかりませんでした。/u,
    );
  });
});

const MARK = "目印ZQX";

// Asks through answerWithRetry and commandPrompt, recording every prompt that would be sent.
const sentPrompts = async (answers: string[]) => {
  const prompts: string[] = [];
  const failed = await answerWithRetry(async (retryHint) => {
    prompts.push(commandPrompt(schema, { system: "指示", user: "問い" }, retryHint));
    return parseAnswerText(schema, answers[prompts.length - 1] ?? "");
  }, giveUp).catch((error: unknown) => (error instanceof Error ? error.message : String(error)));
  return { prompts, failed };
};

describe("answerWithRetry never sends the refused answer back", () => {
  const unreadable = [
    {
      name: "unreadable JSON",
      answer: `{"answer": ${MARK}}`,
      hint: "答えを JSON として読めませんでした。",
    },
    {
      name: "a value that does not fit",
      answer: `{"answer": "${MARK}"}`,
      hint: "答えが JSON スキーマに合いませんでした。",
    },
    {
      name: "a key that does not fit",
      answer: `{"${MARK}": 1}`,
      hint: "答えが JSON スキーマに合いませんでした。",
    },
    { name: "no JSON", answer: `${MARK} だけ`, hint: "答えに JSON が見つかりませんでした。" },
  ];
  unreadable.forEach(({ name, answer, hint }) => {
    it(`for ${name}: the second prompt has a fixed reason, and the error shown keeps the detail`, async () => {
      const { prompts, failed } = await sentPrompts([answer, answer]);
      assert.equal(prompts.length, 2);
      assert.ok(prompts[1]?.endsWith(`直して返してください: ${hint}`), prompts[1]);
      prompts.forEach((sent) => assert.ok(!sent.includes(MARK), sent));
      const parsed = parseAnswerText(schema, answer);
      assert.equal(failed, giveUp(parsed.ok ? "" : parsed.error).message);
    });
  });

  it("still shows the parser's own words when it stops", async () => {
    const { failed } = await sentPrompts(['{"answer": oops}', '{"answer": oops}']);
    assert.match(String(failed), /諦めました: JSON として読めません: .*oops/u);
  });
});
