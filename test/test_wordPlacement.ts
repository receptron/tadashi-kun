import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isPlacementText } from "../src/core/wordPlacement.js";

const PLACEMENT = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const WP14 = "http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing";
const STRICT = "http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing";
const at = (local: string, namespace = PLACEMENT) => ({ namespace, local });

describe("isPlacementText passes the values Word writes to place a drawing", () => {
  const cases: [string, string, string][] = [
    ["posOffset", "12700", PLACEMENT],
    ["posOffset", "-635", STRICT],
    ["posOffset", " 0 ", PLACEMENT],
    ["pctWidth", "40000", WP14],
    ["pctHeight", "0", WP14],
    ["pctPosHOffset", "10000", WP14],
    ["pctPosVOffset", "-2500", WP14],
    ...["left", "right", "center", "inside", "outside", "top", "bottom"].map(
      (value): [string, string, string] => ["align", value, PLACEMENT],
    ),
  ];
  cases.forEach(([local, value, namespace]) => {
    it(`${local} ${value}`, () => assert.equal(isPlacementText(at(local, namespace), value), true));
  });
});

describe("isPlacementText refuses anything else, as mammoth reads none of it", () => {
  const cases: [string, string, string][] = [
    ["posOffset", "第2条", PLACEMENT],
    ["posOffset", "1.5", PLACEMENT],
    ["posOffset", "12700 円", PLACEMENT],
    ["pctWidth", "全部", WP14],
    ["align", "第2条 申請する。", PLACEMENT],
    ["align", "12700", PLACEMENT],
    ["align", "Center", PLACEMENT],
    ["docPr", "0", PLACEMENT],
    ["simplePos", "center", PLACEMENT],
    ["posOffset", "12700", "http://schemas.openxmlformats.org/wordprocessingml/2006/main"],
  ];
  cases.forEach(([local, value, namespace]) => {
    it(`${local} ${value} in ${namespace.slice(-12)}`, () =>
      assert.equal(isPlacementText(at(local, namespace), value), false));
  });
  it("an element that is not there", () => assert.equal(isPlacementText(undefined, "0"), false));
});
