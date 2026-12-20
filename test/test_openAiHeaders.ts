import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { givenOrNone, openAiHeaders } from "../src/core/openAiHeaders.js";

describe("openAiHeaders", () => {
  it("removes what process.env would add, sends what the caller gave, and the key last", () => {
    assert.deepEqual(
      openAiHeaders("X-Gateway-Key: ambient\nX-Both: p", "X-Both: given\nX-Own: o", "sk-k"),
      {
        "X-Gateway-Key": null,
        "X-Both": "given",
        "X-Own": "o",
        Authorization: "Bearer sk-k",
      },
    );
  });

  it("lets nothing replace the key", () => {
    assert.equal(
      openAiHeaders(undefined, "Authorization: Bearer other", "sk-k").Authorization,
      "Bearer sk-k",
    );
  });

  it("reads lines as the SDK does, skipping those without a name", () => {
    assert.deepEqual(openAiHeaders(undefined, " A : 1:2 \nno colon\n: nameless\n", "k"), {
      A: "1:2",
      Authorization: "Bearer k",
    });
    assert.deepEqual(openAiHeaders("", "", "k"), { Authorization: "Bearer k" });
  });
});

describe("openAiHeaders, with names spelled in different cases", () => {
  it("keeps one header per name, and only the key's Authorization", () => {
    const headers = openAiHeaders(
      "Authorization: Bearer first\nX-Key: ambient",
      "authorization: Bearer second\nx-key: given",
      "sk-k",
    );
    assert.deepEqual(headers, { "x-key": "given", Authorization: "Bearer sk-k" });
    assert.equal(
      new Headers(
        Object.entries(headers).filter((pair): pair is [string, string] => pair[1] !== null),
      ).get("authorization"),
      "Bearer sk-k",
    );
  });

  it("removes a process header given only in another case", () => {
    assert.deepEqual(openAiHeaders("X-Gateway-Key: a", undefined, "k"), {
      "X-Gateway-Key": null,
      Authorization: "Bearer k",
    });
  });
});

describe("givenOrNone", () => {
  it("turns an empty or missing value into none, so process.env is not used instead", () => {
    assert.equal(givenOrNone(undefined), null);
    assert.equal(givenOrNone("  "), null);
    assert.equal(givenOrNone(" org-1 "), "org-1");
  });
});
