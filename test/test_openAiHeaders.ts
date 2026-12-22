import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { givenOrNone, openAiHeaders, type GivenIds } from "../src/core/openAiHeaders.js";

const NO_IDS: GivenIds = { organization: null, project: null };

describe("openAiHeaders", () => {
  it("removes what process.env would add, sends what the caller gave, and the key last", () => {
    assert.deepEqual(
      openAiHeaders("X-Gateway-Key: ambient\nX-Both: p", "X-Both: given\nX-Own: o", "sk-k", NO_IDS),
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
      openAiHeaders(undefined, "Authorization: Bearer other", "sk-k", NO_IDS).Authorization,
      "Bearer sk-k",
    );
  });

  it("splits each line at its first colon, and skips a line without a name", () => {
    assert.deepEqual(openAiHeaders(undefined, " A : 1:2 \nno colon\n: nameless\n", "k", NO_IDS), {
      A: "1:2",
      Authorization: "Bearer k",
    });
    assert.deepEqual(openAiHeaders("", "", "k", NO_IDS), { Authorization: "Bearer k" });
  });
});

describe("openAiHeaders, with names spelled in different cases", () => {
  it("keeps one header per name, and only the key's Authorization", () => {
    const headers = openAiHeaders(
      "Authorization: Bearer first\nX-Key: ambient",
      "authorization: Bearer second\nx-key: given",
      "sk-k",
      NO_IDS,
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
    assert.deepEqual(openAiHeaders("X-Gateway-Key: a", undefined, "k", NO_IDS), {
      "X-Gateway-Key": null,
      Authorization: "Bearer k",
    });
  });
});

describe("openAiHeaders, with the organization and project the caller gave", () => {
  const ambient = "OpenAI-Organization: org-a\nopenai-project: proj-a";
  const ids: GivenIds = { organization: "org-g", project: "proj-g" };

  it("sends the given ones where process.env named the same headers", () => {
    const headers = openAiHeaders(ambient, undefined, "k", ids);
    const sent = new Headers(
      Object.entries(headers).filter((pair): pair is [string, string] => pair[1] !== null),
    );
    assert.equal(sent.get("openai-organization"), "org-g");
    assert.equal(sent.get("openai-project"), "proj-g");
    assert.equal(Object.keys(headers).filter((name) => /^openai-/i.test(name)).length, 2);
  });

  it("removes the ambient ones when the caller gave none", () => {
    assert.deepEqual(openAiHeaders(ambient, undefined, "k", NO_IDS), {
      "OpenAI-Organization": null,
      "openai-project": null,
      Authorization: "Bearer k",
    });
  });

  it("gives one of them alone, leaving the other removed", () => {
    assert.deepEqual(openAiHeaders(ambient, undefined, "k", { organization: null, project: "p" }), {
      "OpenAI-Organization": null,
      "OpenAI-Project": "p",
      Authorization: "Bearer k",
    });
  });

  it("lets the caller's own header of that name win, as the SDK does", () => {
    const headers = openAiHeaders(undefined, "openai-organization: org-h", "k", ids);
    assert.deepEqual(headers, {
      "openai-organization": "org-h",
      "OpenAI-Project": "proj-g",
      Authorization: "Bearer k",
    });
  });

  it("sends the given ones when nothing else names them", () => {
    assert.deepEqual(openAiHeaders(undefined, undefined, "k", ids), {
      "OpenAI-Organization": "org-g",
      "OpenAI-Project": "proj-g",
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
