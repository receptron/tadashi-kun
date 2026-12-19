import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { fixturePath } from "./helpers.js";

export const MAIN = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
export const WORD_2010 = "http://schemas.microsoft.com/office/word/2010/wordml";
export const W14 = `xmlns:w14="${WORD_2010}"`;

export const paragraphWith = (checkbox: string): string =>
  `<w:p>${checkbox}<w:r><w:t>出張を許可する</w:t></w:r></w:p>`;

// The styles part a real Word file always has; mammoth cannot look up a table style without it.
export const tableStyles = (ids: string[]): string =>
  `<w:styles xmlns:w="${MAIN}">${ids
    .map((id) => `<w:style w:type="table" w:styleId="${id}"><w:name w:val="${id}"/></w:style>`)
    .join("")}</w:styles>`;

export const BOOKMARK = '<w:bookmarkStart w:id="0" w:name="Example"/><w:bookmarkEnd w:id="0"/>';

// A real Word file with its body swapped, so only what is under test differs between runs.
export const BODY_PATH = "word/document.xml";

const DOCUMENT_RELATIONSHIPS = "word/_rels/document.xml.rels";
const LINKED_PARTS = ["comments", "endnotes", "footnotes", "numbering", "styles"];
const PART_TYPES = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";

// Word reaches a part only through a relationship, so a part added at its usual place gets one,
// unless the test writes the body's relationships itself.
const linkAddedParts = async (
  zip: JSZip,
  extraParts: Record<string, string | Uint8Array>,
): Promise<void> => {
  if (DOCUMENT_RELATIONSHIPS in extraParts) return;
  const added = LINKED_PARTS.filter((kind) => `word/${kind}.xml` in extraParts);
  if (added.length === 0) return;
  const relationships = (await zip.file(DOCUMENT_RELATIONSHIPS)?.async("string")) ?? "";
  const links = added.map(
    (kind) =>
      `<Relationship Id="rIdTest${kind}" Type="${PART_TYPES}${kind}" Target="${kind}.xml"/>`,
  );
  zip.file(
    DOCUMENT_RELATIONSHIPS,
    relationships.replace("</Relationships>", `${links.join("")}</Relationships>`),
  );
};

const WORD_TYPES = "application/vnd.openxmlformats-officedocument.wordprocessingml.";
const CONTENT_TYPES = "[Content_Types].xml";
// The content type Word needs on the body, for tests that write the content-type list themselves.
export const MAIN_PART_TYPE = `<Override PartName="/word/document.xml" ContentType="${WORD_TYPES}document.main+xml"/>`;
const ROLE_TYPES = new Map([
  ["officeDocument", `${WORD_TYPES}document.main+xml`],
  ...LINKED_PARTS.map((kind): [string, string] => [kind, `${WORD_TYPES}${kind}+xml`]),
]);
const LINK = /Type="[^"]*\/(\w+)"\s+Target="([^"]*)"/g;

// The parts the package's relationship files point at, with the content type of each one's role.
const linkedTypes = async (zip: JSZip): Promise<string[]> => {
  const files = zip.file(/_rels\/[^/]*\.rels$/);
  const found = await Promise.all(
    files.map(async (file) => {
      const base = file.name.replace(/_rels\/[^/]*$/, "");
      const links = [...(await file.async("string")).matchAll(LINK)];
      return links.flatMap(([, kind = "", target = ""]) => {
        const part = target.startsWith("/") ? target.slice(1) : `${base}${target}`;
        const type = ROLE_TYPES.get(kind);
        return type === undefined || zip.file(part) === null ? [] : [[part, type]];
      });
    }),
  );
  return found
    .flat()
    .map(([part, type]) => `<Override PartName="/${part}" ContentType="${type}"/>`);
};

// Word opens a part only through its content type, so each part a relationship points at gets the
// type of its role, unless the test writes the list itself.
const typeLinkedParts = async (
  zip: JSZip,
  extraParts: Record<string, string | Uint8Array>,
): Promise<void> => {
  if (CONTENT_TYPES in extraParts) return;
  const types = (await zip.file(CONTENT_TYPES)?.async("string")) ?? "";
  const linked = new Set(await linkedTypes(zip));
  const overrides = [...linked].filter((override) => !types.includes(override));
  zip.file(CONTENT_TYPES, types.replace("</Types>", `${overrides.join("")}</Types>`));
};

export const wordWith = async (
  folder: string,
  body: string,
  extraParts: Record<string, string | Uint8Array> = {},
  bodyPath = BODY_PATH,
): Promise<string> => {
  const zip = await JSZip.loadAsync(await readFile(fixturePath("出張規程.docx")));
  const document = await zip.file("word/document.xml")?.async("string");
  if (document === undefined) throw new Error("出張規程.docx に本文がありません");
  const replaced = document
    .replace(/<w:body>[\s\S]*<\/w:body>/, `<w:body>${body}</w:body>`)
    .replace("<w:document ", `<w:document ${W14} `);
  zip.remove(BODY_PATH);
  zip.file(bodyPath, replaced);
  const packageRelationships = (await zip.file("_rels/.rels")?.async("string")) ?? "";
  zip.file(
    "_rels/.rels",
    packageRelationships.replace(`Target="${BODY_PATH}"`, `Target="${bodyPath}"`),
  );
  Object.entries(extraParts).forEach(([name, xml]) => zip.file(name, xml));
  await linkAddedParts(zip, extraParts);
  await typeLinkedParts(zip, extraParts);
  const file = path.join(folder, `${Math.random().toString(16).slice(2)}.docx`);
  await writeFile(file, await zip.generateAsync({ type: "uint8array" }));
  return file;
};

export const inFolder = async (use: (folder: string) => Promise<void>): Promise<void> => {
  const folder = await mkdtemp(path.join(tmpdir(), "tadashi-word-"));
  try {
    await use(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
};

export const refusesWith =
  (message: string) =>
  (error: unknown): boolean =>
    error instanceof Error && error.message.includes(message);
