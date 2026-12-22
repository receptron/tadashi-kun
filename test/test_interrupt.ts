import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { stopRunningCommands } from "../src/node/commandRun.js";
import { interruptWith, terminalInterrupt } from "../src/node/terminal.js";

describe("interruptWith", () => {
  it("stops the running commands before interrupting the group, then exits", () => {
    const order: string[] = [];
    interruptWith({
      stopCommands: () => order.push("stop"),
      interruptGroup: () => order.push("group"),
      exit: () => order.push("exit"),
    });
    assert.deepEqual(order, ["stop", "group", "exit"]);
  });

  it("still exits when interrupting the group fails", () => {
    const order: string[] = [];
    assert.throws(() =>
      interruptWith({
        stopCommands: () => order.push("stop"),
        interruptGroup: () => {
          throw new Error("no group");
        },
        exit: () => order.push("exit"),
      }),
    );
    assert.deepEqual(order, ["stop", "exit"]);
  });
});

describe("terminalInterrupt", () => {
  it("stops the commands this process is running", () => {
    assert.equal(terminalInterrupt.stopCommands, stopRunningCommands);
  });
});
