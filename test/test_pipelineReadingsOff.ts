import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { formalizeStep } from "../src/node/pipeline.js";
import { fixturePath } from "./helpers.js";
import { record, SCENARIOS } from "./readingsOffScenario.js";

// Recorded from main before --readings; to re-record for an intended change, read the diff first.
const recorded: unknown = JSON.parse(
  readFileSync(fixturePath("readings-off-transcript.json"), "utf8"),
);

describe("formalizeStep without --readings", () => {
  it("sends, shows and saves what main did, through retries, corrections and a resume", async () => {
    const transcripts = await Promise.all(
      SCENARIOS.map((scenario) => record(scenario, formalizeStep)),
    );
    assert.deepEqual(transcripts, recorded);
  });
});
