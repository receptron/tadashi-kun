import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type ApiFailure, apiFailureMessage } from "../src/core/apiFailure.js";
import { errorLine } from "../src/core/errorLine.js";
import { hideSecrets, SECRET_MARK, secretsIn } from "../src/core/secrets.js";
import { urlsCutToOriginAndPath } from "../src/core/urlsInText.js";

const UNAUTHORIZED_STATUS = 401;

const cutCases: [string, string, string][] = [
  ["no URL", "接続できませんでした", "接続できませんでした"],
  ["a query", "to https://h.example/v1?sig=SIGNED done", "to https://h.example/v1 done"],
  ["a user part", "to https://u:p@h.example/v1 done", "to https://h.example/v1 done"],
  ["a fragment", "see https://h.example/a#SECRETFRAG", "see https://h.example/a"],
  ["an upper-case scheme", "to HTTPS://H.example/v1?sig=S done", "to https://h.example/v1 done"],
  ["a URL it cannot read", "to http://[bad]/x?k=S done", "to （URL） done"],
  [
    "two URLs",
    "a http://x.example/?a=1 b https://y.example/p?b=2",
    "a http://x.example/ b https://y.example/p",
  ],
  [
    "an apostrophe in the query",
    "to https://h.example/?q=test's&sig=SIGNED done",
    "to https://h.example/ done",
  ],
  [
    "raw kana in the path",
    "to https://h.example/カタログ?sig=SIGNED",
    "to https://h.example/%E3%82%AB%E3%82%BF%E3%83%AD%E3%82%B0",
  ],
  ["raw kana in the query", "to https://h.example/?q=あ&sig=SIGNED", "to https://h.example/"],
  [
    "a host written in kana",
    "to https://テスト.example/?sig=SIGNED",
    "to https://xn--zckzah.example/",
  ],
  ["prose glued after a query", "https://h.example/v1?sig=S。次へ", "https://h.example/v1"],
];

const keptCases: [string, string][] = [
  ["prose glued after it", "https://h.example/v1。次へ"],
  ["a bracket and a full stop after it", "(https://h.example/v1)."],
  ["kana right after it", "https://h.example/v1を確かめる"],
];

describe("urlsCutToOriginAndPath", () => {
  cutCases.forEach(([name, text, shown]) => {
    it(`cuts ${name}`, () => assert.equal(urlsCutToOriginAndPath(text), shown));
  });
  keptCases.forEach(([name, text]) => {
    it(`leaves a URL with nothing to cut as written, with ${name}`, () =>
      assert.equal(urlsCutToOriginAndPath(text), text));
  });

  it("does not leave part of a secret where it cut the URL holding it", () => {
    const url = "https://h.example/?k=prefixカナSUFFIX";
    const shown = hideSecrets(
      urlsCutToOriginAndPath(`echo ${url}`),
      secretsIn({ OPENAI_BASE_URL: url }),
    );
    assert.equal(shown, "echo https://h.example/");
  });
});

describe("errorLine", () => {
  it("prints the message of an error, with its URLs cut", () => {
    assert.equal(
      errorLine(new Error("失敗しました: https://h.example/v1?sig=SIGNED")),
      "エラー: 失敗しました: https://h.example/v1\n",
    );
  });

  it("cuts URLs in what was thrown when it is not an error", () => {
    assert.equal(
      errorLine("壊れました https://h.example/?sig=S"),
      "エラー: 壊れました https://h.example/\n",
    );
    assert.equal(errorLine(undefined), "エラー: undefined\n");
    assert.equal(errorLine({ toString: () => "x?" }), "エラー: x?\n");
  });

  it("keeps a message without a URL as it is", () => {
    assert.equal(errorLine(new Error("")), "エラー: \n");
    assert.equal(errorLine(new Error("読めません。.docx に")), "エラー: 読めません。.docx に\n");
  });

  it("keeps the advice after a server's words that end in a URL", () => {
    const failure: ApiFailure = {
      kind: "credentials",
      status: UNAUTHORIZED_STATUS,
      detail: "see https://h.example/k?sig=SIGNEDQ",
    };
    const line = errorLine(new Error(apiFailureMessage("m", failure)));
    assert.match(line, /（401）: see https:\/\/h\.example\/k。API の認証情報を用意し/);
    assert.doesNotMatch(line, /SIGNEDQ/);
  });
});

describe("hideSecrets still runs after the URLs are cut", () => {
  it("hides a key written in a path", () => {
    assert.equal(
      hideSecrets(urlsCutToOriginAndPath("to https://h.example/sk-FAKE-path/v1"), ["sk-FAKE-path"]),
      `to https://h.example/${SECRET_MARK}/v1`,
    );
  });
});
