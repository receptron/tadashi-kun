import { DocumentProblem } from "../core/documentProblem.js";
import { _findPartPaths } from "mammoth/lib/docx/docx-reader.js";
import { readString } from "mammoth/lib/xml/reader.js";
import { joinPath, openArrayBuffer, splitPath } from "mammoth/lib/zipfile.js";
import {
  foundOnlyFolded,
  hasRivalTargets,
  type NameIndex,
  nameIndex,
  partChoiceUnclear,
  type PartLink,
  TRANSITIONAL_TYPES,
} from "../core/wordPartTargets.js";
import { packageNamesPlain, zipNames } from "../core/wordPackageNames.js";
import { plainRelationships } from "../core/wordRelationships.js";
import { contentTypeOf, plainContentTypes } from "../core/wordContentTypes.js";
import type JSZip from "jszip";
import { z } from "zod";
import { hasMoreNodesThan, looksLikeXml, MAX_PART_NODES } from "../core/xmlNodes.js";
import { hasLongNamespace } from "../core/xmlNamespaces.js";

const partPathsSchema = z.object({
  mainDocument: z.string(),
  comments: z.string(),
  endnotes: z.string(),
  footnotes: z.string(),
  numbering: z.string(),
  styles: z.string(),
});

export type WordPartPaths = z.infer<typeof partPathsSchema>;

export const RIVAL_PARTS_MESSAGE =
  "Word ファイルの中に、本文やスタイルなどの部品の置き場所が二つ書かれていて、どちらを読めばよいか確かめられません。Word で開いて、Word 形式のまま保存し直してから使ってください";

export const PART_TARGET_MESSAGE =
  "Word ファイルの中で、本文やスタイルなどの部品の名前や置き場所が普通でない書き方（「./」や「../」を含む、大文字と小文字が違う、厳格な形式、外の場所を指す、名前が重なる、分けて入っているなど）か、置き場所や種類の書かれていない部品があり、Word と同じ部品を読めるか確かめられません。Word で開いて、「Word 文書（*.docx）」の形式で保存し直してから使ってください";
const DOCUMENT_PARTS = ["comments", "endnotes", "footnotes", "numbering", "styles"];

type DocxFile = { exists: (path: string) => unknown };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const isDocxFile = (value: unknown): value is DocxFile =>
  isRecord(value) && typeof value.exists === "function";

const PACKAGE_RELATIONS: [string, string] = ["_rels/.rels", ""];
// Where mammoth looks for the relationships of a part it reads with a body.
export const relationshipsPath = (path: string): string => {
  const { dirname, basename } = splitPath(path);
  return joinPath(dirname, "_rels", `${basename}.rels`);
};

const partRelations = (part: string): [string, string] => [
  relationshipsPath(part),
  splitPath(part).dirname,
];

const unclear = (): never => {
  throw new DocumentProblem(PART_TARGET_MESSAGE);
};

// Every relationship as written, its target joined to the folder as mammoth's findPartPath joins
// it; an absent target joins as nothing, leaving the folder, as in mammoth. A missing file has none.
const linksOf = async (
  zip: JSZip,
  names: NameIndex,
  [relations, base]: [string, string],
): Promise<PartLink[]> => {
  if (foundOnlyFolded(names, relations)) return unclear();
  const entry = zip.file(relations);
  if (entry === null) return [];
  const written = plainRelationships(await readWordTree(await readWordPart(entry)));
  if (written === undefined) return unclear();
  return written.map((link) => ({
    ...link,
    joined: joinPath(base, link.target ?? "").replace(/^\//, ""),
  }));
};

const targetsOf = (links: PartLink[], kind: string): string[] =>
  links.filter((link) => link.type === `${TRANSITIONAL_TYPES}${kind}`).map((link) => link.joined);

const choices = (links: PartLink[], kinds: string[], folder: string, names: NameIndex) =>
  kinds.map((kind) => ({ kind, links, fallback: `${folder}${kind}.xml`, names }));

const refuseUnclearParts = async (
  zip: JSZip,
  bytes: Uint8Array,
  mainDocument: string,
): Promise<void> => {
  const keys = Object.keys(zip.files);
  if (!packageNamesPlain(keys, zipNames(bytes))) unclear();
  const names = nameIndex(keys);
  const exists = (path: string): boolean => names.exact.has(path);
  const packageLinks = await linksOf(zip, names, PACKAGE_RELATIONS);
  const documentLinks = await linksOf(zip, names, partRelations(mainDocument));
  const groups = [
    targetsOf(packageLinks, "officeDocument"),
    ...DOCUMENT_PARTS.map((kind) => targetsOf(documentLinks, kind)),
  ];
  if (groups.some((targets) => hasRivalTargets(targets, exists)))
    throw new DocumentProblem(RIVAL_PARTS_MESSAGE);
  const all = [
    { kind: "officeDocument", links: packageLinks, fallback: "word/document.xml", names },
    ...choices(documentLinks, DOCUMENT_PARTS, "word/", names),
  ];
  if (all.some(partChoiceUnclear)) unclear();
};

// Word opens a part only through its content type, and mammoth reads any entry by name, so every
// part mammoth reads, and every relationship file it follows, must have the one type its role takes.
const CONTENT_TYPES = "[Content_Types].xml";
const WORD_TYPES = "application/vnd.openxmlformats-officedocument.wordprocessingml.";
const RELATIONSHIPS_TYPE = "application/vnd.openxmlformats-package.relationships+xml";
const MAIN_TYPES = new Set([
  `${WORD_TYPES}document.main+xml`,
  `${WORD_TYPES}template.main+xml`,
  "application/vnd.ms-word.document.macroEnabled.main+xml",
  "application/vnd.ms-word.template.macroEnabledTemplate.main+xml",
]);
const typeOfRole = (kind: string): Set<string> => new Set([`${WORD_TYPES}${kind}+xml`]);

const typedParts = (paths: WordPartPaths): [string, Set<string>][] => {
  const stories = [paths.mainDocument, paths.footnotes, paths.endnotes, paths.comments];
  const relationships = new Set([RELATIONSHIPS_TYPE]);
  return [
    [PACKAGE_RELATIONS[0], relationships],
    ...stories.map((story): [string, Set<string>] => [relationshipsPath(story), relationships]),
    [paths.mainDocument, MAIN_TYPES],
    [paths.footnotes, typeOfRole("footnotes")],
    [paths.endnotes, typeOfRole("endnotes")],
    [paths.comments, typeOfRole("comments")],
    [paths.styles, typeOfRole("styles")],
    [paths.numbering, typeOfRole("numbering")],
  ];
};

const refuseUnmappedParts = async (zip: JSZip, paths: WordPartPaths): Promise<void> => {
  const entry = zip.file(CONTENT_TYPES);
  if (entry === null) return unclear();
  const types = plainContentTypes(await readWordTree(await readWordPart(entry)));
  if (types === undefined) return unclear();
  const read = typedParts(paths).filter(([path]) => zip.file(path) !== null);
  if (!read.every(([path, allowed]) => allowed.has(contentTypeOf(types, path) ?? ""))) unclear();
};

// The body, notes, comments and styles can live anywhere the relationships point; asking
// mammoth where it will read them keeps every check on the parts it actually converts.
export const wordPartPaths = async (bytes: Uint8Array, zip: JSZip): Promise<WordPartPaths> => {
  const docx = await openArrayBuffer(bytes);
  const paths = partPathsSchema.parse(await _findPartPaths(docx));
  if (!isDocxFile(docx)) throw new DocumentProblem(RIVAL_PARTS_MESSAGE);
  await refuseUnclearParts(zip, bytes, paths.mainDocument);
  await refuseUnmappedParts(zip, paths);
  return paths;
};

// The unpacked size of every part, media included, is checked before conversion.
export const MAX_PART_MEBIBYTES = 64;
export const MAX_PART_BYTES = MAX_PART_MEBIBYTES * 1024 * 1024;

export const PART_TOO_LARGE_MESSAGE = `Word ファイルの中に、展開すると ${MAX_PART_MEBIBYTES} MiB を超えるデータ（文章・画像・添付ファイルなど）があり、読めません。画像や添付ファイルを小さくするか、必要な文章だけを別のファイルに保存してください`;

// Read in pieces so an oversized part is refused before it is held whole.
const readCapped = (entry: JSZip.JSZipObject, maxBytes: number, keep: boolean): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const read = { bytes: 0 };
    const stream = entry.nodeStream("nodebuffer");
    stream.on("data", (chunk: Buffer | string) => {
      const piece = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      read.bytes += piece.length;
      if (read.bytes > maxBytes) {
        stream.pause();
        reject(new DocumentProblem(PART_TOO_LARGE_MESSAGE));
      } else if (keep) chunks.push(piece);
    });
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
  });

export const readWordPartBytes = (
  entry: JSZip.JSZipObject,
  maxBytes = MAX_PART_BYTES,
): Promise<Buffer> => readCapped(entry, maxBytes, true);

export const readWordPart = async (
  entry: JSZip.JSZipObject,
  maxBytes = MAX_PART_BYTES,
): Promise<string> => (await readWordPartBytes(entry, maxBytes)).toString("utf8");

export const LONG_NAMESPACE_MESSAGE =
  "Word ファイルの内部に、長すぎる設定（名前空間の宣言）があるため読めません。Word で開いて保存し直してから使ってください";

// mammoth unpacks every part it opens whole, relationships and numbering included, and expands
// every name in an XML part with its namespace; both are checked before mammoth opens any. A part
// reached through a relationship can have any name, so every part is checked, not only *.xml.
export const TOO_MANY_NODES_MESSAGE =
  "Word ファイルの中に、段落や書式などの指定がとても多い部分があり、読むのにメモリがかかりすぎるので読めません。必要な文章だけを別のファイルに保存してから使ってください";

type PartLimits = { maxBytes: number; maxNodes: number };

const refuseHeavyPart = async (entry: JSZip.JSZipObject, limits: PartLimits): Promise<void> => {
  const text = (await readCapped(entry, limits.maxBytes, true)).toString("utf8");
  if (hasLongNamespace(text)) throw new DocumentProblem(LONG_NAMESPACE_MESSAGE);
  if (looksLikeXml(text) && hasMoreNodesThan(text, limits.maxNodes))
    throw new DocumentProblem(TOO_MANY_NODES_MESSAGE);
};

// Every part costs a read however small it is; a Word file holds tens of parts, not thousands.
export const MAX_PARTS = 5000;
export const TOO_MANY_PARTS_MESSAGE = `Word ファイルの中のデータの数が ${MAX_PARTS} を超えていて読めません。画像や添付ファイルを減らすか、必要な文章だけを別のファイルに保存してください`;

export const refuseHeavyParts = async (
  zip: JSZip,
  maxBytes = MAX_PART_BYTES,
  maxParts = MAX_PARTS,
  maxNodes = MAX_PART_NODES,
): Promise<void> => {
  const parts = Object.values(zip.files).filter((entry) => !entry.dir);
  if (parts.length > maxParts) throw new DocumentProblem(TOO_MANY_PARTS_MESSAGE);
  await parts.reduce<Promise<void>>(async (earlier, entry) => {
    await earlier;
    await refuseHeavyPart(entry, { maxBytes, maxNodes });
  }, Promise.resolve());
};

// mammoth's own reader, with no names mapped: the checks see the same elements, attributes and
// text mammoth converts (CDATA dropped, entities resolved), named {namespace}local.
export const readWordTree = async (xml: string): Promise<unknown> => {
  const tree = await readString(xml.replace(/^\uFEFF/, ""), {});
  if (tree instanceof Error) throw tree;
  return tree;
};
