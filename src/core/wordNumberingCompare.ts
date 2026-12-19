import type { AbstractNumbering, NumberingLevel, NumberingModel } from "./wordNumberingModel.js";
import type { NumberingRef, ParagraphNumbering, StyleEntry } from "./wordStyleNumbering.js";

export const STYLE_NUMBERING_MESSAGE =
  "Word ファイルの中に、スタイルに付けた番号（見出しの番号など）を、ただし君が Word と同じ番号として読めない段落があります。番号を付ける設定の書き方によって、ただし君には番号の付かない段落や、違う段の番号に見えるためです。PDF かテキストで保存し直してください";

// A list as mammoth reports it, no list, or a case where Word's choice is not known.
type Kind = string | null;
const UNKNOWN = "?";
const TOP_LEVEL = "0";
const NO_NUMBERING = "0";
const MAX_LINKS = 32;

export type NumberingFacts = {
  paragraphs: ParagraphNumbering[];
  styles: StyleEntry[];
  numbering: NumberingModel;
};

// mammoth compares a level loosely with a number, so "01" and "1" are one level.
const kindOf = (level: NumberingLevel, index: string | undefined): string =>
  `${level.ordered}:${Number(index ?? TOP_LEVEL)}`;

const lastOf = <T>(items: readonly T[], test: (item: T) => boolean): T | undefined =>
  items.filter(test).at(-1);

const lastWith = <T extends { id: string | undefined }>(items: T[], id: string): T | undefined =>
  lastOf(items, (item) => item.id === id);

// mammoth's own lookup: levels by their written index, plus the last unindexed one as "0".
const mammothLevel = (abstract: AbstractNumbering, ilvl: string): NumberingLevel | undefined => {
  const indexed = lastOf(abstract.levels, (level) => level.index === ilvl);
  if (indexed !== undefined || ilvl !== TOP_LEVEL) return indexed;
  return lastOf(abstract.levels, (level) => level.index === undefined);
};

const numberingStyleNumId = (facts: NumberingFacts, id: string): string | undefined =>
  lastOf(facts.styles, (style) => style.type === "numbering" && style.id === id)?.numbering?.numId;

const mammothFind = (facts: NumberingFacts, numId: string, ilvl: string, hops = 0): Kind => {
  const instance = lastWith(facts.numbering.instances, numId);
  const abstract =
    instance?.abstractId === undefined
      ? undefined
      : lastWith(facts.numbering.abstracts, instance.abstractId);
  if (abstract === undefined || hops > MAX_LINKS) return null;
  if (abstract.styleLink === undefined) {
    const level = mammothLevel(abstract, ilvl);
    return level === undefined ? null : kindOf(level, level.index);
  }
  const linked = numberingStyleNumId(facts, abstract.styleLink);
  return linked === undefined ? null : mammothFind(facts, linked, ilvl, hops + 1);
};

// The levels mammoth files under a style: each definition's levels as it reads them.
const mammothLinked = (facts: NumberingFacts, style: string): Kind => {
  const read = facts.numbering.abstracts.flatMap((abstract) =>
    abstract.levels.filter((level) => mammothLevel(abstract, level.index ?? TOP_LEVEL) === level),
  );
  const linked = lastOf(read, (level) => level.style === style);
  return linked === undefined ? null : kindOf(linked, linked.index);
};

// body-reader.js readNumberingProperties, in its order.
const mammothKind = (facts: NumberingFacts, paragraph: ParagraphNumbering): Kind => {
  const { numId, ilvl, style } = paragraph;
  if (numId !== undefined && ilvl !== undefined) return mammothFind(facts, numId, ilvl);
  const linked = style === undefined ? null : mammothLinked(facts, style);
  if (linked !== null) return linked;
  return numId === undefined ? null : mammothFind(facts, numId, TOP_LEVEL);
};

// A style that names no type is a paragraph style.
const isParagraphStyle = (style: StyleEntry): boolean =>
  style.type === undefined || style.type === "paragraph";

const paragraphStyles = (facts: NumberingFacts, id: string): StyleEntry[] =>
  facts.styles.filter((style) => isParagraphStyle(style) && style.id === id);

// The styles Word could apply: each copy of the one named, otherwise each default paragraph style.
const appliedStyles = (facts: NumberingFacts, named: string | undefined): StyleEntry[] => {
  const found = named === undefined ? [] : paragraphStyles(facts, named);
  if (found.length > 0) return found;
  return facts.styles.filter((style) => isParagraphStyle(style) && style.isDefault);
};

type Inherited = { ref: NumberingRef; source: string | undefined } | undefined;

// Every numbering a style could give through its bases; unknown on a loop or two bases.
const inheritedNumberings = (
  facts: NumberingFacts,
  style: StyleEntry,
  seen: Set<string>,
): Inherited[] | typeof UNKNOWN => {
  if (style.numbering !== undefined) return [{ ref: style.numbering, source: style.id }];
  if (style.basedOn.length > 1 || seen.size > MAX_LINKS) return UNKNOWN;
  const base = style.basedOn[0];
  if (base === undefined) return [undefined];
  if (seen.has(base)) return UNKNOWN;
  const bases = paragraphStyles(facts, base);
  if (bases.length === 0) return [undefined];
  const found = bases.map((next) => inheritedNumberings(facts, next, new Set([...seen, base])));
  return found.some((each) => each === UNKNOWN)
    ? UNKNOWN
    : found.flatMap((each) => (each === UNKNOWN ? [] : each));
};

// Word reads the definition a list style points to; an index Word cannot place is unknown.
const wordAbstract = (
  facts: NumberingFacts,
  numId: string,
  hops: number,
): AbstractNumbering | typeof UNKNOWN | undefined => {
  const instance = lastWith(facts.numbering.instances, numId);
  const abstract =
    instance?.abstractId === undefined
      ? undefined
      : lastWith(facts.numbering.abstracts, instance.abstractId);
  if (abstract === undefined || abstract.styleLink === undefined) return abstract;
  const linked = numberingStyleNumId(facts, abstract.styleLink);
  if (linked === undefined || hops > MAX_LINKS) return UNKNOWN;
  return wordAbstract(facts, linked, hops + 1);
};

const wordLevel = (facts: NumberingFacts, numId: string, ilvl: string): Kind => {
  const overrides = lastWith(facts.numbering.instances, numId)?.overrides ?? [];
  const override = lastOf(overrides, (level) => Number(level.index) === Number(ilvl));
  // An override level without a format takes it from a level Word may or may not read.
  if (override !== undefined) return override.formatted ? kindOf(override, ilvl) : UNKNOWN;
  const abstract = wordAbstract(facts, numId, 0);
  if (abstract === UNKNOWN) return UNKNOWN;
  if (abstract === undefined) return null;
  if (abstract.levels.some((level) => level.index === undefined)) return UNKNOWN;
  const level = lastOf(abstract.levels, (found) => Number(found.index) === Number(ilvl));
  return level === undefined ? null : kindOf(level, level.index);
};

// Without an index of its own, Word may take level 0 or the level linked to the style.
const wordIndexes = (
  facts: NumberingFacts,
  numId: string,
  source: string | undefined,
): string[] => {
  const abstract = wordAbstract(facts, numId, 0);
  const linked =
    abstract === UNKNOWN || abstract === undefined || source === undefined
      ? []
      : abstract.levels
          .filter((level) => level.style === source)
          .map((level) => level.index ?? TOP_LEVEL);
  return [TOP_LEVEL, ...linked];
};

const kindsFrom = (
  facts: NumberingFacts,
  paragraph: ParagraphNumbering,
  inherited: Inherited,
): Kind[] => {
  const numId = paragraph.numId ?? inherited?.ref.numId;
  if (numId === undefined || numId === NO_NUMBERING) return [null];
  const ilvl = paragraph.ilvl ?? inherited?.ref.ilvl;
  const indexes = ilvl === undefined ? wordIndexes(facts, numId, inherited?.source) : [ilvl];
  return indexes.map((index) => wordLevel(facts, numId, index));
};

const wordKinds = (facts: NumberingFacts, paragraph: ParagraphNumbering): Kind[] => {
  if (paragraph.numId !== undefined && paragraph.ilvl !== undefined)
    return kindsFrom(facts, paragraph, undefined);
  const styles = appliedStyles(facts, paragraph.style);
  const found =
    styles.length === 0
      ? [[undefined]]
      : styles.map((style) => inheritedNumberings(facts, style, new Set()));
  return found.flatMap((each) =>
    each === UNKNOWN
      ? [UNKNOWN]
      : each.flatMap((inherited) => kindsFrom(facts, paragraph, inherited)),
  );
};

// Whether any paragraph's numbering, as Word could show it, differs from what mammoth reads.
export const hasStyleNumberingDifference = (facts: NumberingFacts): boolean =>
  facts.paragraphs.some((paragraph) => {
    const read = mammothKind(facts, paragraph);
    return wordKinds(facts, paragraph).some((kind) => kind !== read);
  });
