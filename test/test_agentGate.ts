import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { agentGate } from "../src/core/agentGate.js";
import type { BackendName, BackendRequest } from "../src/core/backend.js";

const BACKENDS: BackendName[] = ["api", "claude", "openai", "codex"];
const REQUESTS: BackendRequest[] = ["auto", ...BACKENDS];

describe("agentGate", () => {
  it("tells or refuses only when an agent was chosen automatically", () => {
    REQUESTS.forEach((request) =>
      BACKENDS.forEach((backend) =>
        [true, false].forEach((assumeYes) => {
          const automaticAgent =
            request === "auto" && (backend === "claude" || backend === "codex");
          const expected = !automaticAgent ? "none" : assumeYes ? "refuse" : "notice";
          assert.equal(
            agentGate(request, backend, assumeYes).kind,
            expected,
            `${request} ${backend} ${String(assumeYes)}`,
          );
        }),
      ),
    );
  });

  it("tells the user which agent it chose, and how to avoid it", () => {
    const gate = agentGate("auto", "codex", false);
    assert.equal(gate.kind, "notice");
    assert.match(
      JSON.stringify(gate),
      /codex（Codex）.*自動で選びました.*--llm api か --llm openai/,
    );
  });

  it("refuses with --yes, and says how to choose the agent on purpose", () => {
    const gate = agentGate("auto", "claude", true);
    assert.equal(gate.kind, "refuse");
    assert.match(
      JSON.stringify(gate),
      /--yes のため.*claude（Claude Code）.*--llm claude を付けて/,
    );
  });
});
