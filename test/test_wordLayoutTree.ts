import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { wordLayoutDocument } from "../src/core/wordLayoutTree.js";
import { APART_STYLE_NAME } from "../src/core/wordTableJoins.js";

const table = (styleId: string) => ({
  type: "table",
  styleId,
  styleName: `style ${styleId}`,
  children: [],
});
const bookmark = { type: "bookmarkStart", name: "x" };
const reference = (noteId: string) => ({ type: "noteReference", noteType: "footnote", noteId });
const note = (noteId: string, body: unknown[]) => ({
  type: "note",
  noteType: "footnote",
  noteId,
  body,
});
const documentOf = (children: unknown[], notes: unknown[] = []) => ({
  type: "document",
  children,
  notes: { _notes: Object.fromEntries(notes.map((entry, index) => [String(index), entry])) },
});

const childrenOf = (value: unknown): unknown[] =>
  typeof value === "object" &&
  value !== null &&
  "children" in value &&
  Array.isArray(value.children)
    ? value.children
    : [];
const resolve = (document: unknown, noteId: string, noteType = "footnote"): unknown => {
  if (typeof document !== "object" || document === null || !("notes" in document)) return null;
  const notes = document.notes;
  if (typeof notes !== "object" || notes === null || !("resolve" in notes)) return null;
  return typeof notes.resolve === "function"
    ? Reflect.apply(notes.resolve, notes, [{ ...reference(noteId), noteType }])
    : null;
};
const styleNames = (children: unknown[]): unknown[] =>
  children.map((child) =>
    typeof child === "object" && child !== null && "styleName" in child ? child.styleName : "-",
  );

describe("wordLayoutDocument", () => {
  it("takes bookmarks out, at any depth", () => {
    const prepared = wordLayoutDocument(
      documentOf([bookmark, { type: "paragraph", children: [bookmark] }]),
    );
    assert.deepEqual(childrenOf(prepared), [{ type: "paragraph", children: [] }]);
  });

  it("marks touching tables across a bookmark between them", () => {
    const prepared = wordLayoutDocument(documentOf([table("A"), bookmark, table("B")]));
    assert.deepEqual(styleNames(childrenOf(prepared)), [null, APART_STYLE_NAME]);
  });

  it("drops a note nothing refers to, and returns a non-element as it was", () => {
    assert.equal(resolve(wordLayoutDocument(documentOf([], [note("1", [])])), "1"), null);
    [null, 3, "text", { children: [] }].forEach((value) =>
      assert.equal(wordLayoutDocument(value), value),
    );
  });

  it("leaves the document passed in untouched", () => {
    const document = documentOf([reference("7"), bookmark], [note("7", [])]);
    const before = JSON.stringify(document);
    wordLayoutDocument(document);
    assert.equal(JSON.stringify(document), before);
  });
});

describe("wordLayoutDocument notes", () => {
  it("numbers notes in the order they are referred to", () => {
    const prepared = wordLayoutDocument(
      documentOf([reference("7"), reference("3"), reference("7")], [note("3", []), note("7", [])]),
    );
    const ids = childrenOf(prepared).map((child) =>
      typeof child === "object" && child !== null && "noteId" in child ? child.noteId : null,
    );
    assert.deepEqual(ids, ["1", "2", "1"]);
  });

  it("resolves a renumbered note with its tables marked", () => {
    const prepared = wordLayoutDocument(
      documentOf([reference("7")], [note("7", [table("A"), table("B")])]),
    );
    const resolved = resolve(prepared, "1");
    const body =
      typeof resolved === "object" && resolved !== null && "body" in resolved ? resolved.body : [];
    assert.deepEqual(styleNames(Array.isArray(body) ? body : []), [null, APART_STYLE_NAME]);
    assert.equal(resolve(prepared, "7"), null);
  });

  it("numbers footnotes and endnotes apart, and resolves each by its kind", () => {
    const endnoteReference = { ...reference("9"), noteType: "endnote" };
    const endnote = { ...note("9", [{ type: "paragraph", children: [] }]), noteType: "endnote" };
    const prepared = wordLayoutDocument(
      documentOf([reference("5"), endnoteReference], [note("5", []), endnote]),
    );
    const ids = childrenOf(prepared).map((child) =>
      typeof child === "object" && child !== null && "noteId" in child ? child.noteId : null,
    );
    assert.deepEqual(ids, ["1", "1"]);
    const resolved = resolve(prepared, "1");
    assert.equal(
      typeof resolved === "object" && resolved !== null && "noteType" in resolved
        ? resolved.noteType
        : null,
      "footnote",
    );
    const endnoteFound = resolve(prepared, "1", "endnote");
    assert.equal(
      typeof endnoteFound === "object" && endnoteFound !== null && "noteType" in endnoteFound
        ? endnoteFound.noteType
        : null,
      "endnote",
    );
  });
});
