import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hideSecrets, SECRET_MARK, secretsIn } from "../src/core/secrets.js";
import { writeError } from "../src/node/terminalWrite.js";

describe("secretsIn", () => {
  it("collects every credential the CLI may be given", () => {
    const env = {
      ANTHROPIC_API_KEY: "sk-ant-one",
      ANTHROPIC_AUTH_TOKEN: "token-two",
      CLAUDE_CODE_OAUTH_TOKEN: "oauth-three",
      OPENAI_API_KEY: " sk-proj-four ",
    };
    assert.deepEqual(secretsIn(env), ["sk-ant-one", "token-two", "oauth-three", "sk-proj-four"]);
  });

  it("takes the user name, password and query of a base URL, not where it points", () => {
    const secrets = secretsIn({
      OPENAI_BASE_URL: "https://us%40er:pa%2055@host.example/v1?key=abcd#frag",
    });
    ["us%40er", "us@er", "pa%2055", "pa 55", "key=abcd"].forEach((part) =>
      assert.ok(secrets.includes(part), part),
    );
    ["host.example", "/v1", "frag"].forEach((part) =>
      assert.ok(!secrets.some((secret) => secret.includes(part)), part),
    );
  });

  it("also takes the query as it was written, before the URL parser encodes it", () => {
    assert.ok(secretsIn({ OPENAI_BASE_URL: "http://h.example/v1?k=a b" }).includes("k=a b"));
  });

  it("ignores what is empty, too short to be a key, or not a URL", () => {
    assert.deepEqual(
      secretsIn({
        OPENAI_API_KEY: "  ",
        ANTHROPIC_API_KEY: "abc",
        OPENAI_BASE_URL: "not a url",
        ANTHROPIC_BASE_URL: "https://host.example/v1",
        HOME: "/home/someone",
      }),
      [],
    );
    assert.deepEqual(secretsIn({}), []);
  });

  it("does not throw on a broken escape in a URL", () => {
    assert.ok(secretsIn({ OPENAI_BASE_URL: "https://a%E0b:pw%ZZxy@h.example/" }).includes("a%E0b"));
  });
});

describe("hideSecrets", () => {
  it("hides every copy of every secret", () => {
    const text = "Incorrect API key provided: sk-FAKE-1234. Again sk-FAKE-1234 at /v1?k=QUERY";
    const hidden = hideSecrets(text, ["sk-FAKE-1234", "k=QUERY"]);
    assert.equal(
      hidden,
      `Incorrect API key provided: ${SECRET_MARK}. Again ${SECRET_MARK} at /v1?${SECRET_MARK}`,
    );
  });

  it("hides the longer of two overlapping secrets whole", () => {
    assert.equal(hideSecrets("x sk-abcdef y", ["abcd", "sk-abcdef"]), `x ${SECRET_MARK} y`);
  });

  it("leaves text without secrets as it was", () => {
    ["", "普通のエラー", "sk-"].forEach((text) =>
      assert.equal(hideSecrets(text, ["sk-secret"]), text),
    );
    assert.equal(hideSecrets("abc", []), "abc");
  });
});

describe("writeError", () => {
  it("hides the credentials in the environment from what it writes", () => {
    const secret = "sk-proj-never-shown";
    const before = process.env.OPENAI_API_KEY;
    const write = process.stderr.write;
    const written: string[] = [];
    process.env.OPENAI_API_KEY = secret;
    process.stderr.write = (chunk: string | Uint8Array): boolean => {
      written.push(String(chunk));
      return true;
    };
    try {
      writeError(`エラー: Incorrect API key provided: ${secret}\n`);
    } finally {
      process.stderr.write = write;
      if (before === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = before;
    }
    assert.deepEqual(written, [`エラー: Incorrect API key provided: ${SECRET_MARK}\n`]);
  });
});
