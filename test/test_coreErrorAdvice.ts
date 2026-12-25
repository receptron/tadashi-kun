import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DocumentProblem } from "../src/core/documentProblem.js";
import type { Literal } from "../src/core/schema.js";
import { firstSatisfying, SearchLimit } from "../src/core/search.js";
import { walkXmlTree } from "../src/core/wordXmlTree.js";

const SPLIT =
  "条文を減らした文章か、いくつかに分けた文章を、それぞれ別の名前（.txt などの前の部分を変えた名前）のファイルに保存して、check で調べてください（分けて調べると、分けた部分どうしにまたがる矛盾は見つけられません）";

const ignore = { onText: () => undefined, onOpen: () => undefined, onClose: () => undefined };

describe("errors from the core say what to do next", () => {
  it("a search too deep for the stack says to split the document", () => {
    // Running out of stack is what a very deep search does; a list that throws it stands in for one.
    const deep = new Proxy<Literal[][]>([], {
      get: () => {
        throw new RangeError("Maximum call stack size exceeded");
      },
    });
    assert.throws(
      () => firstSatisfying(["p"], deep, 1),
      (error: unknown) =>
        error instanceof SearchLimit &&
        error.message ===
          `検査を終えられませんでした（決めることが多く、探索が深くなりすぎました）。${SPLIT}`,
    );
  });

  it("any other RangeError from the search is a defect and passes through unchanged", () => {
    const defect = new RangeError("broken index");
    const broken = new Proxy<Literal[][]>([], {
      get: () => {
        throw defect;
      },
    });
    assert.throws(
      () => firstSatisfying(["p"], broken, 1),
      (error: unknown) => error === defect,
    );
  });

  it("a Word part that is not XML says to save it again in Word", () => {
    [null, {}, { type: "element" }].forEach((node) =>
      assert.throws(
        () => walkXmlTree(node, ignore),
        (error: unknown) =>
          error instanceof DocumentProblem &&
          error.message ===
            "Word の部品を読めませんでした。Word で開いて、Word 形式のまま保存し直してから使ってください",
      ),
    );
  });
});
