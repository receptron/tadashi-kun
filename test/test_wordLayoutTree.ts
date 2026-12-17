import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { wordLayoutDocument } from "../src/core/wordLayoutTree.js";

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

describe("wordLayoutDocument", () => {
  it("takes bookmarks out, at any depth", () => {
    const prepared = wordLayoutDocument(
      documentOf([bookmark, { type: "paragraph", children: [bookmark] }]),
    );
    assert.deepEqual(childrenOf(prepared), [{ type: "paragraph", children: [] }]);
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

const text = { type: "text", value: "注" };
const blank = { type: "paragraph", children: [] };
const bodyOf = (resolved: unknown): unknown =>
  typeof resolved === "object" && resolved !== null && "body" in resolved ? resolved.body : [];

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

  it("resolves a renumbered note with its bookmarks and trailing blank paragraphs taken out", () => {
    const prepared = wordLayoutDocument(
      documentOf(
        [reference("7")],
        [note("7", [bookmark, { type: "paragraph", children: [bookmark, text] }, blank, blank])],
      ),
    );
    assert.deepEqual(bodyOf(resolve(prepared, "1")), [{ type: "paragraph", children: [text] }]);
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

describe("wordLayoutDocument note endings", () => {
  it("keeps a blank paragraph between others, and a blank numbered paragraph at the end", () => {
    const listed = { type: "paragraph", children: [], numbering: { level: "0" } };
    const shown = { type: "paragraph", children: [text] };
    const prepared = wordLayoutDocument(
      documentOf([reference("1")], [note("1", [blank, shown, listed])]),
    );
    assert.deepEqual(bodyOf(resolve(prepared, "1")), [blank, shown, listed]);
  });

  it("keeps a last paragraph whose run holds text", () => {
    const said = { type: "paragraph", children: [{ type: "run", children: [text] }] };
    const prepared = wordLayoutDocument(documentOf([reference("1")], [note("1", [said])]));
    assert.deepEqual(bodyOf(resolve(prepared, "1")), [said]);
  });
});

describe("wordLayoutDocument links", () => {
  it("keeps what a link holds and leaves the link out, at any depth", () => {
    const run = { type: "run", children: [text] };
    const link = { type: "hyperlink", href: "https://a.example/", children: [run] };
    const nested = {
      type: "hyperlink",
      anchor: "b",
      children: [{ type: "run", children: [link] }],
    };
    const direct = { type: "hyperlink", anchor: "c", children: [link] };
    const prepared = wordLayoutDocument(
      documentOf([{ type: "paragraph", children: [link, nested, direct] }]),
    );
    const [paragraph] = childrenOf(prepared);
    assert.deepEqual(childrenOf(paragraph), [run, { type: "run", children: [run] }, run]);
  });
});
