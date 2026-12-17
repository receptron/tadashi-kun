import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { joinLinks } from "../src/core/wordLinks.js";

const text = (value: string) => ({ type: "text", value });
const link = (href: string, children: unknown[]) => ({
  type: "hyperlink",
  href,
  anchor: undefined,
  targetFrame: undefined,
  children,
});
const run = (children: unknown[], isBold = false) => ({ type: "run", isBold, children });
const paragraphOf = (children: unknown[]) => ({ type: "paragraph", children });
const childrenOf = (value: unknown): unknown =>
  typeof value === "object" && value !== null && "children" in value ? value.children : null;

describe("joinLinks", () => {
  it("joins the runs of one field link into one link", () => {
    const joined = joinLinks(
      paragraphOf([run([link("x", [text("国")])]), run([link("x", [text("内")])], true)]),
    );
    assert.deepEqual(childrenOf(joined), [link("x", [run([text("国")]), run([text("内")], true)])]);
  });

  it("keeps links to different places apart", () => {
    const joined = joinLinks(paragraphOf([link("x", [text("国")]), link("y", [text("内")])]));
    assert.deepEqual(childrenOf(joined), [link("x", [text("国")]), link("y", [text("内")])]);
  });

  it("keeps links apart when something comes between them", () => {
    const children = [link("x", [text("国")]), run([text("・")]), link("x", [text("内")])];
    assert.deepEqual(childrenOf(joinLinks(paragraphOf(children))), children);
  });

  it("tells links apart by anchor and target frame too", () => {
    const anchored = { ...link("x", [text("内")]), anchor: "a" };
    const framed = { ...link("x", [text("外")]), targetFrame: "_blank" };
    const children = [link("x", [text("国")]), anchored, framed];
    assert.deepEqual(childrenOf(joinLinks(paragraphOf(children))), children);
  });

  it("leaves a run holding more than a link as it is", () => {
    const mixed = run([link("x", [text("国")]), text("内")]);
    assert.deepEqual(childrenOf(joinLinks(paragraphOf([mixed]))), [mixed]);
  });

  it("returns a non-element as it was, and leaves its input untouched", () => {
    [null, 3, "text", { children: [] }].forEach((value) => assert.equal(joinLinks(value), value));
    const input = paragraphOf([
      link("x", [text("国")]),
      run([link("x", [text("内")])]),
      link("x", [text("外")]),
    ]);
    const before = JSON.stringify(input);
    joinLinks(input);
    assert.equal(JSON.stringify(input), before);
  });
});
