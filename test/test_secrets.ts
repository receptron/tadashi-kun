import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hideSecrets, SECRET_MARK, secretsIn } from "../src/core/secrets.js";
import { sdkLoggerFor } from "../src/node/sdkLogger.js";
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

  it("takes a credential long enough to be a key, and leaves a stand-in like x alone", () => {
    assert.deepEqual(secretsIn({ ANTHROPIC_API_KEY: "abcdefgh" }), ["abcdefgh"]);
    ["x", "abc", "abcdefg"].forEach((value) =>
      assert.deepEqual(secretsIn({ ANTHROPIC_API_KEY: value }), [], value),
    );
  });

  it("ignores what is empty or not a URL, and a base URL with nothing secret in it", () => {
    assert.deepEqual(
      secretsIn({
        OPENAI_API_KEY: "  ",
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

describe("hideSecrets with the secrets of a base URL", () => {
  const hiddenFrom = (url: string, text: string): string =>
    hideSecrets(text, secretsIn({ OPENAI_BASE_URL: url }));

  it("hides each query value however the text prints it", () => {
    const url = "https://h.example/v1?version=2&k=FAKE%2FVALUE&token=xxyyzz";
    const text = [
      "post https://h.example/v1/responses?version=2&k=FAKE%2FVALUE&token=[REDACTED]",
      "invalid parameter FAKE/VALUE",
      "token xxyyzz",
    ].join("\n");
    const hidden = hiddenFrom(url, text);
    ["FAKE%2FVALUE", "FAKE/VALUE", "xxyyzz", "version=2"].forEach((part) =>
      assert.ok(!hidden.includes(part), `${part} in ${hidden}`),
    );
    assert.ok(hidden.includes("https://h.example/v1/responses?"), hidden);
  });

  it("hides a user name and password however short", () => {
    const hidden = hiddenFrom("https://u:pw@host.example/", "to https://u:pw@host.example/ failed");
    assert.equal(hidden, `to https://${SECRET_MARK}host.example/ failed`);
  });

  it("does not hide a short lone query value elsewhere in the text", () => {
    assert.equal(hiddenFrom("https://h.example/?v=2", "exit 2"), "exit 2");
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

const capturingStderr = (body: () => void): string[] => {
  const write = process.stderr.write;
  const written: string[] = [];
  process.stderr.write = (chunk: string | Uint8Array): boolean => {
    written.push(String(chunk));
    return true;
  };
  try {
    body();
  } finally {
    process.stderr.write = write;
  }
  return written;
};

describe("writeError", () => {
  it("hides the credentials in the environment from what it writes", () => {
    const secret = "sk-proj-never-shown";
    const before = process.env.OPENAI_API_KEY;
    process.env.OPENAI_API_KEY = secret;
    try {
      const written = capturingStderr(() =>
        writeError(`エラー: Incorrect API key provided: ${secret}\n`),
      );
      assert.deepEqual(written, [`エラー: Incorrect API key provided: ${SECRET_MARK}\n`]);
    } finally {
      if (before === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = before;
    }
  });
});

describe("sdkLoggerFor", () => {
  it("hides the credentials of the env it was made with, which process.env may not hold", () => {
    const env = {
      OPENAI_API_KEY: "sk-only-given",
      OPENAI_BASE_URL: "https://h.example/v1?k=CUSTOM_FAKE",
    };
    const written = capturingStderr(() =>
      sdkLoggerFor(env).debug(
        "post %s with %s",
        "https://h.example/v1/responses?k=CUSTOM_FAKE",
        "sk-only-given",
      ),
    );
    assert.equal(written.length, 1);
    ["CUSTOM_FAKE", "sk-only-given"].forEach((part) =>
      assert.ok(!written[0]?.includes(part), written[0]),
    );
    assert.ok(written[0]?.startsWith("post https://h.example/v1/responses?"), written[0]);
  });
});
