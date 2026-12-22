import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sdkLogLine } from "../src/core/sdkLogLine.js";
import { SECRET_MARK } from "../src/core/secrets.js";

describe("sdkLogLine", () => {
  it("cuts every URL to where it points, however its query or user part is written", () => {
    [
      [
        "post https://h.example/v1/responses?a=MYFAKEKEY succeeded",
        "post https://h.example/v1/responses succeeded",
      ],
      [
        "200 POST https://u:p@h.example/v1/responses?k=a%2Fb#f in 3ms",
        "200 POST https://h.example/v1/responses in 3ms",
      ],
      [
        "[log_1] sending request to http://localhost:9/v1/responses?x=MYFAKE%EF%BF%BDKEY",
        "[log_1] sending request to http://localhost:9/v1/responses",
      ],
    ].forEach(([message, shown]) => assert.equal(sdkLogLine(message ?? "", []), shown));
  });

  it("keeps a message with no URL as it is", () => {
    assert.equal(
      sdkLogLine("[log_1] connection failed - retrying, 2 attempts remaining", []),
      "[log_1] connection failed - retrying, 2 attempts remaining",
    );
  });

  it("cuts a query holding raw kana or an apostrophe whole", () => {
    assert.equal(sdkLogLine("to https://h.example/?q=あ&sig=S x", []), "to https://h.example/ x");
    assert.equal(sdkLogLine("to https://h.example/?q=it's&sig=S x", []), "to https://h.example/ x");
  });

  it("shows a URL it cannot read as a placeholder", () => {
    assert.equal(sdkLogLine("to http://[bad]/x?k=SECRETQ done", []), "to （URL） done");
  });

  it("still hides a key in a path", () => {
    assert.equal(
      sdkLogLine("post https://h.example/sk-FAKE-path/v1", ["sk-FAKE-path"]),
      `post https://h.example/${SECRET_MARK}/v1`,
    );
  });
});
