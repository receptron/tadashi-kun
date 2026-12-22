import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  hideSecrets,
  SECRET_MARK,
  secretsIn,
  SENT_UNHIDDEN_NOTICE,
  sentUnhiddenNotice,
} from "../src/core/secrets.js";
import { shownArticleLines } from "../src/node/articleShow.js";
import { sdkLoggerFor } from "../src/node/sdkLogger.js";
import { writeError, writeOut } from "../src/node/terminalWrite.js";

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
    assert.deepEqual(secrets, ["us@er:pa 55@", "us@er", "pa 55", "key=abcd", "abcd"]);
    ["host.example", "/v1", "frag"].forEach((part) =>
      assert.ok(!secrets.some((secret) => secret.includes(part)), part),
    );
  });
});

describe("secretsIn, from what the SDKs read beside the keys", () => {
  it("takes the Codex key, and a bearer token alone as well as with its scheme", () => {
    assert.deepEqual(secretsIn({ CODEX_API_KEY: "codex-key-1" }), ["codex-key-1"]);
    assert.equal(
      hideSecrets(
        "dummy-ambient-key",
        secretsIn({ ANTHROPIC_CUSTOM_HEADERS: "Authorization: Bearer dummy-ambient-key" }),
      ),
      SECRET_MARK,
    );
  });

  it("hides the whole text, and throws nothing, when a secret is too long to look for", () => {
    const huge = "Q".repeat(8192);
    assert.equal(hideSecrets(`hello ${huge}`, [huge]), SECRET_MARK);
    assert.equal(
      hideSecrets("hello", secretsIn({ OPENAI_CUSTOM_HEADERS: `X-Key: ${huge}` })),
      SECRET_MARK,
    );
  });

  it("takes custom header values long enough to be keys", () => {
    assert.deepEqual(
      secretsIn({
        OPENAI_CUSTOM_HEADERS: "X-Gateway-Key: dummy-ambient-key\nX-Short: 1\nno colon",
      }),
      ["dummy-ambient-key"],
    );
    assert.deepEqual(secretsIn({ ANTHROPIC_CUSTOM_HEADERS: "Authorization: Bearer tok-12345" }), [
      "Bearer tok-12345",
      "tok-12345",
    ]);
  });

  it("also takes the query as the URL parser reads it", () => {
    assert.ok(
      secretsIn({ OPENAI_BASE_URL: "https://h.example/v1?a=MY\nFAKEKEY" }).includes("a=MYFAKEKEY"),
    );
  });
});

describe("secretsIn, from a base URL's query", () => {
  it("takes each query value decoded, whether it was written encoded or not", () => {
    [
      "http://h.example/v1?k=a b",
      "http://h.example/v1?k=a%20b",
      "http://h.example/v1?k=a+b",
    ].forEach((url) => assert.ok(secretsIn({ OPENAI_BASE_URL: url }).includes("k=a b"), url));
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

describe("secretsIn, a query value holding a broken escape", () => {
  it("hides the value as a server would echo it, with the good escapes read", () => {
    const env = { OPENAI_BASE_URL: "https://h.example/v1?k=ab%ZZ%41SECRETVALUE" };
    const echoed = new URL(env.OPENAI_BASE_URL).searchParams.get("k") ?? "";
    assert.equal(echoed, "ab%ZZASECRETVALUE");
    const shown = hideSecrets(`server said: ${echoed}`, secretsIn(env));
    assert.ok(!shown.includes("SECRETVALUE"), shown);
    assert.ok(shown.includes(SECRET_MARK), shown);
  });

  it("hides every pair, value and bare name as a server reads them", () => {
    const env = {
      OPENAI_BASE_URL: "https://h.example/v1?k=x%ZZ%41+SECRET&k=y%ZZ%42&%Z%41=2&bare%ZZ%43",
    };
    const shown = hideSecrets(
      "a x%ZZA SECRET b k=y%ZZB c y%ZZB d %ZA=2 e bare%ZZC f",
      secretsIn(env),
    );
    assert.equal(shown, ["a", "b", "c", "d", "e", "f"].join(` ${SECRET_MARK} `));
  });
});

describe("secretsIn, a query name written with an empty value", () => {
  it("hides the pair, and not the name alone", () => {
    const secrets = secretsIn({ OPENAI_BASE_URL: "https://h.example/v1?format=" });
    assert.equal(hideSecrets("unknown format in file", secrets), "unknown format in file");
    assert.equal(hideSecrets("sent format= here", secrets), `sent ${SECRET_MARK} here`);
  });

  it("hides the pair as a server reads its name", () => {
    const secrets = secretsIn({ OPENAI_BASE_URL: "https://h.example/v1?%Z%41=" });
    assert.equal(hideSecrets("got %ZA= here", secrets), `got ${SECRET_MARK} here`);
  });
});

describe("secretsIn, a query name starting with a question mark", () => {
  it("hides the name as a server reads it", () => {
    const secrets = secretsIn({ OPENAI_BASE_URL: "https://h.example/?a&?%Z%41" });
    assert.equal(hideSecrets("echo ?%ZA here", secrets), `echo ${SECRET_MARK} here`);
  });

  it("takes a pair with a value but no name", () => {
    const secrets = secretsIn({ OPENAI_BASE_URL: "https://h.example/v1?=x" });
    assert.deepEqual(secrets, ["=x"]);
    assert.equal(hideSecrets("got =x here", secrets), `got ${SECRET_MARK} here`);
  });

  it("keeps the other pairs beside one with neither a name nor a value", () => {
    assert.deepEqual(secretsIn({ OPENAI_BASE_URL: "https://h.example/v1?a=bcde&=" }), [
      "a=bcde",
      "bcde",
    ]);
  });

  it("does not take a pair with neither a name nor a value", () => {
    ["https://h.example/v1?=", "https://h.example/v1?a=bcde&="].forEach((url) => {
      const secrets = secretsIn({ OPENAI_BASE_URL: url });
      assert.ok(!secrets.includes("="), url);
      assert.equal(hideSecrets("set x=3 here", secrets), "set x=3 here");
    });
  });

  it("does not hide an equals sign alone", () => {
    const secrets = secretsIn({ OPENAI_BASE_URL: "https://h.example/??=" });
    assert.equal(hideSecrets("set x=3 here", secrets), "set x=3 here");
  });
});

describe("secretsIn, keys the SDKs read beside the API keys", () => {
  it("takes the admin key and both webhook secrets", () => {
    const env = {
      OPENAI_ADMIN_KEY: "sk-admin-one",
      OPENAI_WEBHOOK_SECRET: "whsec-two-3",
      ANTHROPIC_WEBHOOK_SIGNING_KEY: "whsign-three",
    };
    assert.deepEqual(secretsIn(env), ["sk-admin-one", "whsec-two-3", "whsign-three"]);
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

  it("hides a value in any encoding a printer may choose", () => {
    const url = "https://h.example/v1?k=FAKE%20SECRET&t=FAKE~TILDE&u=%E8%A6%8F%E5%89%87xy";
    [
      "FAKE SECRET",
      "FAKE+SECRET",
      "FAKE%20SECRET",
      "FAKE~TILDE",
      "FAKE%7ETILDE",
      "FAKE%7eTILDE",
      "規則xy",
      "%e8%a6%8f%e5%89%87xy",
      "k%3DFAKE%20SECRET",
    ].forEach((printed) =>
      assert.equal(hiddenFrom(url, `[${printed}]`), `[${SECRET_MARK}]`, printed),
    );
  });

  it("finds a key the SDK printed percent-encoded", () => {
    const hidden = hideSecrets("key=sk%2Dproj%2Done", secretsIn({ OPENAI_API_KEY: "sk-proj-one" }));
    assert.equal(hidden, `key=${SECRET_MARK}`);
  });

  it("leaves text that only looks close alone", () => {
    const secrets = secretsIn({ OPENAI_BASE_URL: "https://h.example/v1?k=FAKE%20SECRET" });
    ["FAKE_SECRET", "FAKESECRET", "FAKE%2520SECRET"].forEach((text) =>
      assert.equal(hideSecrets(text, secrets), text, text),
    );
  });

  it("hides a long bare query name, and leaves a short one and the text around it alone", () => {
    assert.equal(hiddenFrom("https://h.example/v1?a", "--llm api   --lean"), "--llm api   --lean");
    assert.equal(hiddenFrom("https://h.example/v1?v", "set v=1 and a=2"), "set v=1 and a=2");
    assert.deepEqual(secretsIn({ OPENAI_BASE_URL: "https://h.example/v1?v" }), []);
    assert.equal(hiddenFrom("https://h.example/v1?tokenvalue", "?tokenvalue&"), `?${SECRET_MARK}&`);
  });

  it("hides a user name and password however short", () => {
    const hidden = hiddenFrom("https://u:pw@host.example/", "to https://u:pw@host.example/ failed");
    assert.equal(hidden, `to https://${SECRET_MARK}host.example/ failed`);
  });

  it("does not hide a short lone query value elsewhere in the text", () => {
    assert.equal(hiddenFrom("https://h.example/?v=2", "exit 2"), "exit 2");
  });
});

// Most positions in the repeated stretch start a copy of every secret here. The budget only catches a blow-up; what is
// held is bounded by the text's length, which a timing cannot show.
const DENSE_TEXT_LENGTH = 100000;
const DENSE_SECRET_COUNT = 20;
const DENSE_BUDGET_MS = 5000;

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

  it("hides two secrets that overlap at their ends as one, leaving neither part", () => {
    assert.equal(hideSecrets("x abcdefghXYZW y", ["abcdefgh", "ghXYZW"]), `x ${SECRET_MARK} y`);
    assert.equal(hideSecrets("x xabcdefgh y", ["abcdefgh", "xabcd"]), `x ${SECRET_MARK} y`);
  });

  it("hides copies of one secret that overlap each other", () => {
    assert.equal(hideSecrets("x abababab y", ["ababab"]), `x ${SECRET_MARK} y`);
  });

  it("looks for secrets only in the text as given, not in the marks it puts in", () => {
    assert.equal(
      hideSecrets("abcdefghijkZ", ["abcdefghijk", `${SECRET_MARK}Z`]),
      `${SECRET_MARK}Z`,
    );
  });

  it("hides the longer of two secrets starting at the same place, whichever comes first", () => {
    assert.equal(hideSecrets("x abcdefgh y", ["abcdefgh", "abc"]), `x ${SECRET_MARK} y`);
    assert.equal(hideSecrets("x abcdefgh y", ["abc", "abcdefgh"]), `x ${SECRET_MARK} y`);
  });

  it("ignores an empty secret", () => {
    assert.equal(hideSecrets("abc", [""]), "abc");
    assert.equal(hideSecrets("abc", ["", "b"]), `a${SECRET_MARK}c`);
  });

  it("hides dense overlapping copies of many secrets in a long text as one mark", () => {
    const text = `x ${"a".repeat(DENSE_TEXT_LENGTH)} y`;
    const secrets = Array.from({ length: DENSE_SECRET_COUNT }, (_, at) => "a".repeat(at + 1));
    const started = performance.now();
    assert.equal(hideSecrets(text, secrets), `x ${SECRET_MARK} y`);
    assert.ok(performance.now() - started < DENSE_BUDGET_MS);
  });

  it("hides secrets next to each other separately", () => {
    assert.equal(
      hideSecrets("x sk-one1sk-two2 y", ["sk-one1", "sk-two2"]),
      `x ${SECRET_MARK}${SECRET_MARK} y`,
    );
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

describe("writeOut", () => {
  it("hides a key that comes back inside a model's answer", () => {
    const secret = "sk-proj-in-an-answer";
    const before = process.env.OPENAI_API_KEY;
    const write = process.stdout.write;
    const written: string[] = [];
    process.env.OPENAI_API_KEY = secret;
    process.stdout.write = (chunk: string | Uint8Array): boolean => {
      written.push(String(chunk));
      return true;
    };
    try {
      writeOut(`→ ${secret}\n`);
    } finally {
      process.stdout.write = write;
      if (before === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = before;
    }
    assert.deepEqual(written, [`→ ${SECRET_MARK}\n`]);
  });
});

describe("sdkLoggerFor", () => {
  it("writes the message alone, never the details passed beside it", () => {
    const written = capturingStderr(() =>
      sdkLoggerFor({}).debug("[log_1] sending request", {
        headers: { "x-gateway-key": "dummy-ambient-key" },
      }),
    );
    assert.deepEqual(written, ["[log_1] sending request\n"]);
  });

  it("keeps hiding what the client was made with after the env changes", () => {
    const env: Record<string, string | undefined> = { OPENAI_API_KEY: "sk-only-given" };
    const logger = sdkLoggerFor(env);
    delete env.OPENAI_API_KEY;
    const written = capturingStderr(() => logger.info("post https://h.example/sk-only-given/v1"));
    assert.ok(!written[0]?.includes("sk-only-given"), written[0]);
  });
});

describe("sentUnhiddenNotice", () => {
  it("says hidden text is still sent as written, only when something was hidden", () => {
    assert.deepEqual(sentUnhiddenNotice(["第1条 sk-FAKE-secret を使う"], ["sk-FAKE-secret"]), [
      SENT_UNHIDDEN_NOTICE,
    ]);
    assert.deepEqual(sentUnhiddenNotice(["第1条 何もない"], ["sk-FAKE-secret"]), []);
    assert.deepEqual(sentUnhiddenNotice([], ["sk-FAKE-secret"]), []);
  });
});

describe("shownArticleLines", () => {
  it("adds the notice when an article holds a secret from the environment", () => {
    const before = process.env.CODEX_API_KEY;
    process.env.CODEX_API_KEY = "codex-secret-in-text";
    try {
      const lines = shownArticleLines(
        [{ label: "第1条", text: "codex-secret-in-text を使う" }],
        true,
      );
      assert.equal(lines.at(-1), SENT_UNHIDDEN_NOTICE);
    } finally {
      if (before === undefined) delete process.env.CODEX_API_KEY;
      else process.env.CODEX_API_KEY = before;
    }
  });
});
