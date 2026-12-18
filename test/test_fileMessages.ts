import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  dictionaryMessage,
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

  it("asks about the name and place for an error about the path", () => {
    ["ELOOP", "EISDIR", "ENOTDIR", "ENAMETOOLONG"].forEach((code) => {
      assert.ok(unreadableSourceMessage("a.txt", "x", code).endsWith(PATH), code);
      assert.ok(unreadableStateMessage("a.json", "x", code).endsWith(PATH), code);
    });
  });

  it("says only to run again for a system error that is not about the name or permissions", () => {
    ["EIO", "EMFILE", "EBUSY"].forEach((code) => {
      assert.ok(
        unreadableSourceMessage("a.txt", "x", code).endsWith("。もう一度実行してください"),
        code,
      );
      assert.ok(
        unreadableStateMessage("a.json", "x", code).endsWith("。もう一度実行してください"),
        code,
      );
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
      /。保存ファイルの名前と場所を確かめてください。新しく始めるときは文章のファイルを指定し、質問だけなら ask、検査までなら check を実行してください$/,
    );
    assert.match(
      notAFileMessage("d"),
      /。文章を保存したファイル（.txt・.docx・.pdf など）を指定してください$/,
    );
  });
});

describe("dictionaryMessage", () => {
  it("says to reinstall only when the dictionary is missing or damaged", () => {
    [null, "ENOENT", "Z_DATA_ERROR", "Z_BUF_ERROR"].forEach((code) =>
      assert.ok(
        dictionaryMessage("d", "x", code).endsWith("。tadashi-kun を入れ直してください"),
        String(code),
      ),
    );
  });

  it("names permissions or a plain retry for other reasons", () => {
    assert.ok(
      dictionaryMessage("d", "x", "EACCES").endsWith(
        "。ファイルの読み取りの許可を確かめてください",
      ),
    );
    assert.ok(dictionaryMessage("d", "x", "EMFILE").endsWith("。もう一度実行してください"));
    assert.ok(
      dictionaryMessage("d", "x", "EMFILE").startsWith(
        "形態素解析の辞書を読めませんでした（d）: x",
      ),
    );
  });
});

describe("a name that ends in 。", () => {
  it("never doubles the full stop after it", () => {
    const name = "無い。";
    [
      missingStateMessage(name),
      notAFileMessage(name),
      missingSourceMessage(name),
      unreadableStateMessage(name, "x。", "EIO"),
      unreadableSourceMessage(name, "x。", "EIO"),
      dictionaryMessage(name, "x。", "EIO"),
    ].forEach((message) => {
      assert.ok(message.includes(name), message);
      assert.doesNotMatch(message, /。。/, message);
    });
  });
});
