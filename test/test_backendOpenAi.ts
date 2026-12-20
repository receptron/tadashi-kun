import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  chooseBackend,
  isSafeModelName,
  type BackendRequest,
  type CommandCheck,
} from "../src/core/backend.js";
import { doctorReport, type Prerequisites } from "../src/core/doctor.js";
import { readOpenAiBaseUrl } from "../src/core/openAiBaseUrl.js";

const present =
  (...commands: string[]): CommandCheck =>
  (command) =>
    commands.includes(command);

// Records which commands were asked about, since asking runs them.
const watching = (...commands: string[]) => {
  const asked: string[] = [];
  const check: CommandCheck = (command) => {
    asked.push(command);
    return commands.includes(command);
  };
  return { asked, check };
};

const ANTHROPIC = { ANTHROPIC_API_KEY: "k" };
const OPENAI = { OPENAI_API_KEY: "o" };

describe("chooseBackend with OpenAI", () => {
  it("takes OpenAI under auto only when no Claude is found", () => {
    const cases: [Record<string, string>, string[], string][] = [
      [{ ...ANTHROPIC, ...OPENAI }, ["claude", "codex"], "api"],
      [OPENAI, ["claude", "codex"], "claude"],
      [OPENAI, ["codex"], "openai"],
      [{}, ["codex"], "codex"],
      [{ OPENAI_API_KEY: " \t" }, ["codex"], "codex"],
    ];
    cases.forEach(([env, commands, backend]) =>
      assert.deepEqual(chooseBackend("auto", env, present(...commands)), { ok: true, backend }),
    );
  });

  it("runs no command at all when an Anthropic credential is set", () => {
    const { asked, check } = watching("claude", "codex");
    chooseBackend("auto", { ...ANTHROPIC, ...OPENAI }, check);
    assert.deepEqual(asked, []);
  });

  it("still takes whether claude answers, as callers did before Codex", () => {
    assert.deepEqual(chooseBackend("auto", {}, true), { ok: true, backend: "claude" });
    assert.deepEqual(chooseBackend("claude", {}, true), { ok: true, backend: "claude" });
    assert.equal(chooseBackend("auto", {}, false).ok, false);
    assert.equal(chooseBackend("codex", {}, true).ok, false);
    assert.deepEqual(chooseBackend("auto", OPENAI, false), { ok: true, backend: "openai" });
  });

  it("does not run codex while a Claude is available", () => {
    [
      { env: ANTHROPIC, commands: ["claude", "codex"] },
      { env: {}, commands: ["claude", "codex"] },
      { env: OPENAI, commands: ["codex"] },
    ].forEach(({ env, commands }) => {
      const { asked, check } = watching(...commands);
      chooseBackend("auto", env, check);
      assert.equal(asked.includes("codex"), false, JSON.stringify({ env, asked }));
    });
  });

  it("runs no command for a choice that needs none", () => {
    (["api", "openai"] satisfies BackendRequest[]).forEach((request) => {
      const { asked, check } = watching("claude", "codex");
      chooseBackend(request, OPENAI, check);
      assert.deepEqual(asked, [], request);
    });
  });

  it("asks for the key when openai is chosen without one", () => {
    ["", " "].forEach((key) => {
      const choice = chooseBackend("openai", { OPENAI_API_KEY: key }, present());
      assert.equal(choice.ok, false);
      assert.match(choice.ok ? "" : choice.message, /^OPENAI_API_KEY が設定されていません/);
    });
    assert.deepEqual(chooseBackend("openai", OPENAI, present()), { ok: true, backend: "openai" });
  });

  it("points to the API when codex is chosen but missing", () => {
    const choice = chooseBackend("codex", OPENAI, present("claude"));
    assert.equal(choice.ok, false);
    assert.match(choice.ok ? "" : choice.message, /codex コマンドが見つかりません.*--llm openai/);
    assert.deepEqual(chooseBackend("codex", {}, present("codex")), { ok: true, backend: "codex" });
  });
});

const NOTHING: Prerequisites = {
  nodeVersion: "24.1.0",
  lean: { found: false },
  request: "auto",
  env: {},
  commands: present(),
};

const modelLines = (change: Partial<Prerequisites>): string[] => {
  const lines = doctorReport({ ...NOTHING, ...change }).text.split("\n");
  const start = lines.findIndex((line) => line.endsWith(" 言語モデル"));
  return lines.slice(start, start + 3);
};

describe("doctor with OpenAI", () => {
  it("names the OpenAI API and Codex", () => {
    assert.match(modelLines({ env: OPENAI }).join("\n"), /○ 言語モデル\n\s+OpenAI の API/);
    assert.match(
      modelLines({ commands: present("codex") }).join("\n"),
      /○ 言語モデル\n\s+Codex（codex コマンド）を使います/,
    );
  });

  it("shows where OPENAI_BASE_URL points, without the key or the query", () => {
    const secret = "sk-proj-do-not-print";
    const text = modelLines({
      env: { OPENAI_API_KEY: secret, OPENAI_BASE_URL: "http://localhost:8080/v1?k=x" },
    }).join("\n");
    assert.match(text, /○ 言語モデル[\s\S]*接続先: http:\/\/localhost:8080\/v1（OPENAI_BASE_URL）/);
    [secret, "k=x"].forEach((part) => assert.ok(!text.includes(part), part));
  });

  it("marks an address with a user name or password unusable, without echoing them", () => {
    const text = modelLines({
      env: {
        OPENAI_API_KEY: "sk-FAKE-key",
        OPENAI_BASE_URL: "http://userQ:pa55Q@localhost:8080/v1",
      },
    }).join("\n");
    assert.match(text, /× 言語モデル\n\s+OPENAI_BASE_URL を接続先の URL として使えません/);
    ["userQ", "pa55Q"].forEach((part) => assert.ok(!text.includes(part), part));
  });

  it("hides a key that also appears in the address's path", () => {
    const key = "sk-FAKE-path";
    const text = modelLines({
      env: { OPENAI_API_KEY: key, OPENAI_BASE_URL: `https://example.invalid/${key}/v1` },
    }).join("\n");
    assert.ok(!text.includes(key), text);
    assert.match(text, /接続先: https:\/\/example\.invalid\/.+\/v1（OPENAI_BASE_URL）/);
  });

  it("says nothing about a base URL when Claude is used", () => {
    const text = modelLines({ env: { ...ANTHROPIC, OPENAI_BASE_URL: "http://x" } }).join("\n");
    assert.ok(!text.includes("接続先"), text);
  });

  it("marks a missing key as missing", () => {
    assert.match(modelLines({ request: "openai" }).join("\n"), /× 言語モデル\n\s+OPENAI_API_KEY/);
  });
});

describe("readOpenAiBaseUrl", () => {
  const read = (value: string | undefined) => readOpenAiBaseUrl({ OPENAI_BASE_URL: value });

  it("uses OpenAI's own address only when none is set", () => {
    [undefined, "", "  "].forEach((value) => assert.deepEqual(read(value), { kind: "default" }));
  });

  it("takes a web address as given, without its fragment", () => {
    assert.deepEqual(read(" https://api.example.com/v1 "), {
      kind: "given",
      url: "https://api.example.com/v1",
    });
    assert.deepEqual(read("http://localhost:11434/v1#f"), {
      kind: "given",
      url: "http://localhost:11434/v1",
    });
  });

  it("refuses anything else that is set, rather than falling back to OpenAI", () => {
    [
      "#local",
      "not a url",
      "sk-proj-secret",
      "user:PASS@host/v1?k=QUERY",
      "ftp://h.example/x",
      "file:///etc",
      "http://u:p@localhost:8080/v1",
      "https://only-user@h.example/v1",
    ].forEach((value) => assert.deepEqual(read(value), { kind: "unreadable" }, value));
  });
});

describe("doctor, with an address it cannot use", () => {
  it("marks the model missing and does not echo the value", () => {
    const text = modelLines({
      env: { OPENAI_API_KEY: "sk-FAKE-key", OPENAI_BASE_URL: "#local-QUERYX" },
    }).join("\n");
    assert.match(text, /× 言語モデル\n\s+OPENAI_BASE_URL を接続先の URL として使えません/);
    assert.ok(!text.includes("QUERYX"), text);
  });
});

describe("isSafeModelName", () => {
  it("accepts the names models are given", () => {
    ["claude-opus-5-5", "opus[1m]", "gpt-6.3-astra", "org/model:latest", "model@2026"].forEach(
      (name) => assert.equal(isSafeModelName(name), true, name),
    );
  });

  it("refuses anything a shell would read as more than a name", () => {
    [
      "",
      "a b",
      "a&b",
      "a|b",
      "a>b",
      "a^b",
      "a%PATH%",
      '"a"',
      "a;b",
      "$(x)",
      "a`b`",
      "a\nb",
    ].forEach((name) => assert.equal(isSafeModelName(name), false, name));
  });
});
