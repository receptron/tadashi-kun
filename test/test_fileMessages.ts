import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  missingSourceMessage,
  missingStateMessage,
  notAFileMessage,
  unreadableSourceMessage,
  unreadableStateMessage,
} from "../src/core/fileMessages.js";

const PERMISSION = "。ファイルの読み取りの許可を確かめてください";
const PATH = "。ファイルの名前と場所を確かめてください";

describe("file messages", () => {
  it("asks about permissions only for an access error", () => {
    ["EACCES", "EPERM"].forEach((code) => {
      assert.ok(unreadableSourceMessage("a.txt", "x", code).endsWith(PERMISSION), code);
      assert.ok(unreadableStateMessage("a.json", "x", code).endsWith(PERMISSION), code);
    });
  });

  it("asks about the name and place for any other system error", () => {
    ["ELOOP", "EISDIR", "ENOTDIR", "EIO"].forEach((code) => {
      assert.ok(unreadableSourceMessage("a.txt", "x", code).endsWith(PATH), code);
      assert.ok(unreadableStateMessage("a.json", "x", code).endsWith(PATH), code);
    });
  });

  it("adds nothing to a converter's own message, which already says what to fix", () => {
    const reason =
      "Markdown の表に、見出しの行よりマスの多い行があります。…足してから使ってください";
    assert.equal(
      unreadableSourceMessage("a.md", reason, null),
      `文章のファイルを読み込めません: a.md（${reason}）`,
    );
    assert.equal(
      unreadableStateMessage("a.json", "x", null),
      "保存ファイルを読み込めません: a.json（x）",
    );
  });

  it("says what to do for a missing file or a folder", () => {
    assert.equal(missingSourceMessage("a.txt"), `文章のファイルが見つかりません: a.txt${PATH}`);
    assert.match(
      missingStateMessage("a.json"),
      /。先に、文章のファイルを指定して check を実行してください$/,
    );
    assert.match(
      notAFileMessage("d"),
      /。文章を保存したファイル（.txt・.docx・.pdf など）を指定してください$/,
    );
  });
});
