import assert from "node:assert/strict";
import { describe, it } from "node:test";
import OpenAI from "openai";
import { z } from "zod";
import {
  apiFailureMessage,
  OPENAI_CONNECTION_ADVICE,
  UNREADABLE_ANSWER_MESSAGE,
  type ApiFailureKind,
} from "../src/core/apiFailure.js";
import { createOpenAiGenerator } from "../src/node/llmOpenAi.js";
import { classifyOpenAiError } from "../src/node/openAiErrors.js";

const schema = z.object({ answer: z.number(), note: z.string() });
const PROMPT = { system: "指示", user: "本文" };
const KEY = { OPENAI_API_KEY: "sk-test" };

type Sent = { url: string; body: Record<string, unknown>; authorization: string | null };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const message = (content: object[]) => ({
  type: "message",
  id: "msg_1",
  status: "completed",
  role: "assistant",
  content,
});

const responseBody = (output: object[], status = "completed", reason: string | null = null) => ({
  id: "resp_1",
  object: "response",
  created_at: 0,
  status,
  model: "m",
  output,
  incomplete_details: reason === null ? null : { reason },
});

const textReply = (text: string) =>
  responseBody([message([{ type: "output_text", text, annotations: [] }])]);

// A fetch that answers every request with one body and keeps what was sent.
const fakeFetch = (reply: object, status = 200) => {
  const sent: Sent[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const body: unknown = JSON.parse(typeof init?.body === "string" ? init.body : "{}");
    sent.push({
      url: String(input),
      body: isRecord(body) ? body : {},
      authorization: new Headers(init?.headers).get("authorization"),
    });
    return new Response(JSON.stringify(reply), {
      status,
      headers: { "content-type": "application/json" },
    });
  };
  return { sent, fetch };
};

const generate = (reply: object, env: Record<string, string> = KEY, status = 200) => {
  const fake = fakeFetch(reply, status);
  const run = () => createOpenAiGenerator("m-1", { env, fetch: fake.fetch })(schema, PROMPT);
  return { ...fake, run };
};

const GOOD = '{"answer":1,"note":"y"}';
const TEN_MINUTES_MS = 10 * 60 * 1000;
const REAL_WAIT_LIMIT_MS = 10 * 1000;

const restore = (name: string, value: string | undefined): void => {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
};

describe("createOpenAiGenerator", () => {
  it("returns the answer that matches the schema", async () => {
    const { run } = generate(textReply('{"answer":42,"note":"x"}'));
    assert.deepEqual(await run(), { answer: 42, note: "x" });
  });

  it("sends the instructions, the text, a strict schema and high reasoning", async () => {
    const { run, sent } = generate(textReply('{"answer":1,"note":"y"}'));
    await run();
    const [request] = sent;
    assert.match(request?.url ?? "", /^https:\/\/api\.openai\.com\/v1\/responses/);
    const body = request?.body ?? {};
    assert.equal(body.model, "m-1");
    assert.equal(body.instructions, "指示");
    assert.equal(body.input, "本文");
    assert.deepEqual(body.reasoning, { effort: "high" });
    const text = body.text;
    const format = isRecord(text) && isRecord(text.format) ? text.format : {};
    assert.equal(format.type, "json_schema");
    assert.equal(format.strict, true);
  });

  it("sends to OPENAI_BASE_URL without OpenAI's reasoning setting", async () => {
    const { run, sent } = generate(textReply('{"answer":1,"note":"y"}'), {
      ...KEY,
      OPENAI_BASE_URL: "http://localhost:9/v1",
    });
    await run();
    assert.match(sent[0]?.url ?? "", /^http:\/\/localhost:9\/v1\/responses/);
    assert.equal("reasoning" in (sent[0]?.body ?? {}), false);
  });
});

describe("createOpenAiGenerator, when the answer is not usable", () => {
  it("says the model refused, with its reason", async () => {
    const { run } = generate(responseBody([message([{ type: "refusal", refusal: "できません" }])]));
    await assert.rejects(run, /言語モデルが回答を断りました: できません/);
  });

  it("says the answer was cut short", async () => {
    const { run } = generate(responseBody([], "incomplete", "max_output_tokens"));
    await assert.rejects(run, /途中で終わりました（max_output_tokens）/);
  });

  it("says it could not read an answer outside the schema, not that the call failed", async () => {
    await Promise.all(
      ["{}", '{"answer":"x","note":"y"}', "{not json", "", `[${GOOD}]`].map((text) =>
        assert.rejects(generate(textReply(text)).run, { message: UNREADABLE_ANSWER_MESSAGE }),
      ),
    );
    await Promise.all(
      [
        responseBody([]),
        {},
        { output: null },
        { object: "response", output: [{ type: "message" }] },
        { object: "response", output: [null] },
        {
          incomplete_details: null,
          object: "response",
          output: [{ type: "message", content: [{ type: "output_text" }] }],
        },
      ].map((reply) => assert.rejects(generate(reply).run, { message: UNREADABLE_ANSWER_MESSAGE })),
    );
  });
});

describe("createOpenAiGenerator, when the answer did not finish", () => {
  it("does not take a message that did not finish, even when its text fits", async () => {
    const unfinished = { ...message([{ type: "output_text", text: GOOD, annotations: [] }]) };
    await Promise.all(
      ["incomplete", "in_progress"].map((status) =>
        assert.rejects(
          generate(responseBody([{ ...unfinished, status }])).run,
          new RegExp(`途中で終わりました（${status}）`),
        ),
      ),
    );
    const withoutOverallStatus = {
      id: "resp_1",
      object: "response",
      created_at: 0,
      model: "m",
      output: [{ ...unfinished, status: "incomplete" }],
    };
    await assert.rejects(generate(withoutOverallStatus).run, /途中で終わりました（incomplete）/);
  });

  it("reads its address and key only from the env it was given", async () => {
    const before = { url: process.env.OPENAI_BASE_URL, key: process.env.OPENAI_API_KEY };
    process.env.OPENAI_BASE_URL = "http://localhost:9/v1";
    process.env.OPENAI_API_KEY = "sk-from-process";
    try {
      const { run, sent } = generate(textReply(GOOD));
      await run();
      assert.match(sent[0]?.url ?? "", /^https:\/\/api\.openai\.com\/v1\/responses/);
      assert.equal(sent[0]?.authorization, "Bearer sk-test");
      assert.throws(
        () => createOpenAiGenerator("m", { env: {} }),
        /^Error: OPENAI_API_KEY が設定されていません/,
      );
    } finally {
      restore("OPENAI_BASE_URL", before.url);
      restore("OPENAI_API_KEY", before.key);
    }
  });
});

describe("createOpenAiGenerator, when the request fails", () => {
  it("names the OpenAI API and keeps its reason", async () => {
    const { run } = generate({ error: { message: "Incorrect API key", type: "x" } }, KEY, 401);
    await assert.rejects(run, (error: Error) => {
      assert.match(
        error.message,
        /^OpenAI API（m-1）の呼び出しに失敗しました: .*Incorrect API key/,
      );
      assert.match(error.message, /OPENAI_API_KEY/);
      assert.ok(!error.message.includes("sk-test"), error.message);
      return true;
    });
  });
});

const statusError = (status: number, text: string) =>
  OpenAI.APIError.generate(status, { error: { message: text } }, text, new Headers());

describe("classifyOpenAiError", () => {
  const cases: [string, unknown, ApiFailureKind][] = [
    ["connection", new OpenAI.APIConnectionError({ message: "refused" }), "connection"],
    ["timeout", new OpenAI.APIConnectionTimeoutError(), "connection"],
    ["401", statusError(401, "x"), "credentials"],
    ["403", statusError(403, "x"), "rejected"],
    ["429", statusError(429, "x"), "rate-limit"],
    ["400", statusError(400, "x"), "rejected"],
    ["500", statusError(500, "x"), "server"],
    ["503", statusError(503, "x"), "server"],
    ["plain error", new Error("x"), "unknown"],
    ["not an error", "x", "unknown"],
  ];
  cases.forEach(([name, error, kind]) => {
    it(name, () => assert.equal(classifyOpenAiError(error).kind, kind));
  });

  it("gives OpenAI's address advice for a connection failure", () => {
    const text = apiFailureMessage(
      "m",
      classifyOpenAiError(new OpenAI.APIConnectionError({ message: "refused" })),
      "openai",
    );
    assert.ok(text.includes(OPENAI_CONNECTION_ADVICE), text);
    assert.ok(!text.includes("ANTHROPIC"), text);
  });
});

describe("createOpenAiGenerator, against what the process and the wire bring", () => {
  it("sends the key it was given even when OPENAI_CUSTOM_HEADERS sets another", async () => {
    const before = process.env.OPENAI_CUSTOM_HEADERS;
    process.env.OPENAI_CUSTOM_HEADERS = "Authorization: Bearer fake-ambient";
    try {
      const { run, sent } = generate(textReply(GOOD));
      await run();
      assert.equal(sent[0]?.authorization, "Bearer sk-test");
    } finally {
      restore("OPENAI_CUSTOM_HEADERS", before);
    }
  });

  it("posts to the path of the address, leaving out a fragment", async () => {
    const { run, sent } = generate(textReply(GOOD), {
      ...KEY,
      OPENAI_BASE_URL: "https://example.invalid/v1#fragment",
    });
    await run();
    assert.equal(new URL(sent[0]?.url ?? "x:").pathname, "/v1/responses");
  });

  it("calls a body cut off in transit a failed call, not an unreadable answer", async () => {
    const fetch: typeof globalThis.fetch = async () =>
      new Response(
        new ReadableStream({
          start: (controller) => controller.error(new TypeError("terminated")),
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    const run = () => createOpenAiGenerator("m-1", { env: KEY, fetch })(schema, PROMPT);
    await assert.rejects(run, (error: Error) => {
      assert.match(error.message, /OpenAI API（m-1）/);
      assert.notEqual(error.message, UNREADABLE_ANSWER_MESSAGE);
      return true;
    });
  });

  it("does not take an answer the server says was cut short, though no status says so", async () => {
    const reply = {
      ...textReply(GOOD),
      status: undefined,
      incomplete_details: { reason: "max_output_tokens" },
    };
    await assert.rejects(generate(reply).run, /途中で終わりました（max_output_tokens）/);
  });

  it("reads only final answers once any message is marked, and all of each", async () => {
    const final = (content: object[] | undefined) => ({
      ...message(content ?? []),
      phase: "final_answer",
      content,
    });
    const piece = { type: "output_text", text: GOOD, annotations: [] };
    await Promise.all(
      [
        [final([piece]), final(undefined)],
        [{ ...message([piece]), phase: "commentary" }, message([piece])],
      ].map((output) =>
        assert.rejects(generate(responseBody(output)).run, { message: UNREADABLE_ANSWER_MESSAGE }),
      ),
    );
  });
});

describe("createOpenAiGenerator, refusing before or after the call", () => {
  it("sends nothing when OPENAI_BASE_URL is set but is not a web address", () => {
    ["#local", "localhost:11434/v1", "ftp://h.example/v1", "http://u:p@localhost:9/v1"].forEach(
      (value) => {
        const { sent, fetch } = fakeFetch(textReply(GOOD));
        assert.throws(
          () => createOpenAiGenerator("m-1", { env: { ...KEY, OPENAI_BASE_URL: value }, fetch }),
          /OPENAI_BASE_URL を接続先の URL として使えません/,
        );
        assert.equal(sent.length, 0, value);
      },
    );
  });

  it("does not take an answer from a response that reports an error", async () => {
    const reply = {
      ...textReply(GOOD),
      status: undefined,
      error: { code: "server_error", message: "failed" },
    };
    await assert.rejects(generate(reply).run, /言語モデルが答えを作れませんでした（server_error）/);
    await generate({ ...textReply(GOOD), error: null }).run();
  });

  it("does not take the rest of an answer when one final message is empty or not text", async () => {
    const final = (content: object[]) => ({ ...message(content), phase: "final_answer" });
    const piece = { type: "output_text", text: GOOD, annotations: [] };
    await Promise.all(
      [[], [{ type: "text", text: "second" }]].map((content) =>
        assert.rejects(generate(responseBody([final([piece]), final(content)])).run, {
          message: UNREADABLE_ANSWER_MESSAGE,
        }),
      ),
    );
  });
});

describe("createOpenAiGenerator, with a body that never finishes", () => {
  // The clock is faked, so a real wait this long means the deadline never fired.
  it(
    "gives up at its own deadline and calls it a failed call",
    { timeout: REAL_WAIT_LIMIT_MS },
    async (t) => {
      t.mock.timers.enable({ apis: ["setTimeout"] });
      const fetch: typeof globalThis.fetch = async (_input, init) =>
        new Response(
          new ReadableStream({
            start: (controller) => {
              controller.enqueue(new TextEncoder().encode("{"));
              init?.signal?.addEventListener("abort", () => controller.error(new Error("aborted")));
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      const pending = createOpenAiGenerator("m-1", { env: KEY, fetch })(schema, PROMPT);
      const settled = assert.rejects(
        pending,
        /OpenAI API（m-1）[\s\S]*分たっても答えが届き終わりませんでした/,
      );
      await new Promise((resolve) => setImmediate(resolve));
      t.mock.timers.tick(TEN_MINUTES_MS + 1);
      await settled;
    },
  );
});

const BODY_MARK = "本文-BODY-MARK-1";

describe("createOpenAiGenerator, with the SDK's own logging on", () => {
  it("shows no query, header or key, even when the env changes after the client is made", async () => {
    const saved = ["OPENAI_LOG", "OPENAI_CUSTOM_HEADERS"].map(
      (name): [string, string | undefined] => [name, process.env[name]],
    );
    process.env.OPENAI_LOG = "debug";
    process.env.OPENAI_CUSTOM_HEADERS = "X-Gateway-Key: dummy-ambient-key";
    const write = process.stderr.write;
    const written: string[] = [];
    process.stderr.write = (chunk: string | Uint8Array): boolean => {
      written.push(String(chunk));
      return true;
    };
    try {
      const env: Record<string, string | undefined> = {
        ...KEY,
        OPENAI_BASE_URL: "https://example.invalid/v1?a=MY\nFAKEKEY&k=DUMMYTOKEN",
        OPENAI_CUSTOM_HEADERS: "X-Given-Key: dummy-given-key",
      };
      const { fetch } = fakeFetch(textReply(GOOD));
      const run = createOpenAiGenerator("m-1", { env, fetch });
      delete env.OPENAI_BASE_URL;
      await run(schema, { system: "指示", user: BODY_MARK });
    } finally {
      process.stderr.write = write;
      saved.forEach(([name, value]) => restore(name, value));
    }
    const text = written.join("");
    assert.match(text, /example\.invalid\/v1\/responses/);
    [
      "MYFAKEKEY",
      "FAKEKEY",
      "DUMMYTOKEN",
      "dummy-ambient-key",
      "dummy-given-key",
      "sk-test",
      BODY_MARK,
    ].forEach((part) => assert.ok(!text.includes(part), `${part} in ${text}`));
  });
});

describe("createOpenAiGenerator, given an env of its own", () => {
  it("sends none of the headers, organization or project that process.env holds", async () => {
    const names = ["OPENAI_CUSTOM_HEADERS", "OPENAI_ORG_ID", "OPENAI_PROJECT_ID"];
    const saved = names.map((name): [string, string | undefined] => [name, process.env[name]]);
    process.env.OPENAI_CUSTOM_HEADERS = "X-Gateway-Key: dummy-ambient-key";
    process.env.OPENAI_ORG_ID = "org-ambient";
    process.env.OPENAI_PROJECT_ID = "proj-ambient";
    const headers: Headers[] = [];
    const fetch: typeof globalThis.fetch = async (_input, init) => {
      headers.push(new Headers(init?.headers));
      return new Response(JSON.stringify(textReply(GOOD)), {
        headers: { "content-type": "application/json" },
      });
    };
    try {
      await createOpenAiGenerator("m-1", { env: KEY, fetch })(schema, PROMPT);
      await createOpenAiGenerator("m-1", {
        env: {
          ...KEY,
          OPENAI_CUSTOM_HEADERS: "X-Gateway-Key: given-key",
          OPENAI_ORG_ID: "org-given",
        },
        fetch,
      })(schema, PROMPT);
    } finally {
      saved.forEach(([name, value]) => restore(name, value));
    }
    const [ownEnv, withHeaders] = headers;
    ["x-gateway-key", "openai-organization", "openai-project"].forEach((name) =>
      assert.equal(ownEnv?.get(name), null, name),
    );
    assert.equal(withHeaders?.get("x-gateway-key"), "given-key");
    assert.equal(withHeaders?.get("openai-organization"), "org-given");
    assert.equal(withHeaders?.get("authorization"), `Bearer ${KEY.OPENAI_API_KEY}`);
  });
});

describe("createOpenAiGenerator, when process.env names the organization in its headers", () => {
  it("still sends the organization and project the caller's env gives", async () => {
    const before = process.env.OPENAI_CUSTOM_HEADERS;
    process.env.OPENAI_CUSTOM_HEADERS =
      "OpenAI-Organization: org-ambient\nopenai-project: proj-ambient";
    const headers: Headers[] = [];
    const fetch: typeof globalThis.fetch = async (_input, init) => {
      headers.push(new Headers(init?.headers));
      return new Response(JSON.stringify(textReply(GOOD)), {
        headers: { "content-type": "application/json" },
      });
    };
    const given = { ...KEY, OPENAI_ORG_ID: "org-given", OPENAI_PROJECT_ID: "proj-given" };
    try {
      await createOpenAiGenerator("m-1", { env: given, fetch })(schema, PROMPT);
      await createOpenAiGenerator("m-1", { env: KEY, fetch })(schema, PROMPT);
    } finally {
      restore("OPENAI_CUSTOM_HEADERS", before);
    }
    const [withIds, without] = headers;
    assert.equal(withIds?.get("openai-organization"), "org-given");
    assert.equal(withIds?.get("openai-project"), "proj-given");
    assert.equal(without?.get("openai-organization"), null);
    assert.equal(without?.get("openai-project"), null);
  });
});
