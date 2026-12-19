import type { AbstractNumbering, NumberingLevel, NumberingModel } from "./wordNumberingModel.js";
import { reservedStyleType } from "./wordReservedStyleNames.js";
import { MISSING_VALUE, type ParagraphNumbering, type StyleEntry } from "./wordStyleNumbering.js";

export const STYLE_NUMBERING_MESSAGE =
  "Word ファイルの中に、スタイルに付けた番号（見出しの自動番号など）を、ただし君が Word と同じ番号として読めるか確かめられない段落があります。番号の付け方の設定とスタイルの定義が同じ段を指していないと、番号が抜けたり、違う段の番号に見えたりするためです。PDF かテキストで保存し直してください";

export type NumberingFacts = {
  paragraphs: ParagraphNumbering[];
  styles: StyleEntry[];
  numbering: NumberingModel;
  defaultsNumbered: boolean;
};

type Link = { abstract: AbstractNumbering; level: NumberingLevel };
type Context = {
  facts: NumberingFacts;
  linksByStyle: Map<string, Link[]>;
  stylesById: Map<string, StyleEntry[]>;
  anyStylesById: Map<string, StyleEntry[]>;
  stylesUnambiguous: boolean;
  anyNumberedStyle: boolean;
};

// Any spelling of zero removes the numbering.
const NO_NUMBERING = 0;
const TOP_LEVEL = "0";
const NO_FORMAT = "none";
const DIGITS = /^\d+$/;
const MAX_LEVEL = 8;
// Word drops what these styles define, and ignores an id longer than this.
const IGNORED_STYLES = new Set(["NoList", "DefaultParagraphFont", "TableNormal"]);
const MAX_STYLE_ID_LENGTH = 253;

const isDigits = (value: string | undefined): value is string =>
  value !== undefined && DIGITS.test(value);

const grouped = <T>(items: T[], keyOf: (item: T) => string | undefined): Map<string, T[]> => {
  const found = new Map<string, T[]>();
  items.forEach((item) => {
    const key = keyOf(item);
    if (key === undefined) return;
    const bucket = found.get(key);
    if (bucket === undefined) found.set(key, [item]);
    else bucket.push(item);
  });
  return found;
};

// mammoth's levels in a definition: the indexed ones, and the last unindexed one unless one says "0".
const mammothLevels = (abstract: AbstractNumbering): NumberingLevel[] => {
  const indexed = abstract.levels.filter((level) => level.index !== undefined);
  const unindexed = abstract.levels.filter((level) => level.index === undefined).at(-1);
  if (unindexed === undefined || indexed.some((level) => level.index === TOP_LEVEL)) return indexed;
  return [...indexed, unindexed];
};

const linksByStyle = (numbering: NumberingModel): Map<string, Link[]> =>
  grouped(
    numbering.abstracts.flatMap((abstract) =>
      mammothLevels(abstract).map((level) => ({ abstract, level })),
    ),
    (link) => link.level.style,
  );

const PARAGRAPH = "paragraph";
const STYLE_TYPES = new Set([PARAGRAPH, "character", "table", "numbering"]);

// The XML reader both sides share turns a literal line separator into a space where Word keeps it, so
// a name with a space or a control character may reach a different style in Word.
const PLAIN_NAME = /^[^\s\p{Cc}]+$/u;

const isPlainName = (name: string | undefined): boolean =>
  name !== undefined && PLAIN_NAME.test(name);

// Word may give a style without a usable id, or a later copy of one, any id it likes, and may read an
// unknown type as a paragraph; only a part free of all three settles which style a reference reaches.
const unambiguousStyles = (facts: NumberingFacts, links: Map<string, Link[]>): boolean => {
  const ids = facts.styles.map((style) => style.id);
  const usable = ids.every((id) => isPlainName(id) && (id ?? "").length <= MAX_STYLE_ID_LENGTH);
  const typed = facts.styles.every(
    (style) => style.type === undefined || STYLE_TYPES.has(style.type),
  );
  const references = [...facts.styles.flatMap((style) => style.basedOn), ...links.keys()];
  return usable && typed && references.every(isPlainName) && new Set(ids).size === ids.length;
};

// Default numbering and links to a paragraph's own style are refused per paragraph whatever the part.
const anyNumberedStyle = (facts: NumberingFacts): boolean =>
  facts.styles.some((style) => style.numbering !== undefined);

// A style that names no type is a paragraph style.
const isParagraphStyle = (style: StyleEntry): boolean =>
  style.type === undefined || style.type === PARAGRAPH;

// Word may give a style the type its name is reserved for, or keep the written one under a new name.
const mayBeParagraph = (style: StyleEntry): boolean =>
  isParagraphStyle(style) || reservedStyleType(style.name) === PARAGRAPH;

const surelyParagraph = (style: StyleEntry): boolean => {
  const reserved = reservedStyleType(style.name);
  return isParagraphStyle(style) && (reserved === undefined || reserved === PARAGRAPH);
};

const paragraphStyles = (context: Context, id: string): StyleEntry[] =>
  context.stylesById.get(id) ?? [];

// The one paragraph style Word surely applies under this id, if there is one.
const certainStyle = (context: Context, id: string): StyleEntry | undefined => {
  if (id === "" || IGNORED_STYLES.has(id) || id.length > MAX_STYLE_ID_LENGTH) return undefined;
  const all = context.anyStylesById.get(id) ?? [];
  const [style] = all;
  return all.length === 1 && style !== undefined && surelyParagraph(style) ? style : undefined;
};

// The styles Word could apply: the one named when it is certain, otherwise its copies and the defaults.
const appliedStyles = (context: Context, named: string | undefined): StyleEntry[] => {
  const certain = named === undefined ? undefined : certainStyle(context, named);
  if (certain !== undefined) return [certain];
  const defaults = context.facts.styles.filter((style) => mayBeParagraph(style) && style.isDefault);
  return [...(named === undefined ? [] : paragraphStyles(context, named)), ...defaults];
};

// Every copy of every style the applied ones are based on, however the chain is written.
// A work list rather than recursion, so a long chain cannot exhaust the stack.
const reachableStyles = (context: Context, applied: StyleEntry[]): StyleEntry[] => {
  const seen = new Set<StyleEntry>();
  const pending = [...applied];
  while (pending.length > 0) {
    const style = pending.pop();
    if (style === undefined || seen.has(style)) continue;
    seen.add(style);
    style.basedOn.forEach((base) => {
      if (base !== undefined) pending.push(...paragraphStyles(context, base));
    });
  }
  return [...seen];
};

const numberedAs = <T extends { id: string | undefined }>(items: T[], id: string): T[] =>
  items.filter((item) => item.id !== undefined && Number(item.id) === Number(id));

// Word reads ids and levels as numbers and mammoth as text, so one must match exactly and alone.
const plainDefinition = (facts: NumberingFacts, numId: string): AbstractNumbering | undefined => {
  const instances = numberedAs(facts.numbering.instances, numId);
  const instance = instances.length === 1 ? instances[0] : undefined;
  if (instance?.id !== numId || instance.overrides.length > 0) return undefined;
  const { abstractId } = instance;
  if (!isDigits(abstractId)) return undefined;
  const abstracts = numberedAs(facts.numbering.abstracts, abstractId);
  const abstract = abstracts.length === 1 ? abstracts[0] : undefined;
  return abstract?.id === abstractId && abstract.styleLink === undefined ? abstract : undefined;
};

// Word loads levels 0 to 8 only, each once.
const plainLevels = (abstract: AbstractNumbering): boolean => {
  const indexes = abstract.levels.map((level) => level.index);
  const numbers = new Set(indexes.map(Number));
  const loadable = indexes.every((index) => isDigits(index) && Number(index) <= MAX_LEVEL);
  return loadable && numbers.size === indexes.length;
};

// Word writes a heading's level in the style and links the same level back; any other pairing is open.
const sameLevel = (facts: NumberingFacts, style: StyleEntry, links: Link[]): boolean => {
  const numId = style.numbering?.numId;
  const ilvl = style.numbering?.ilvl ?? TOP_LEVEL;
  if (!isDigits(numId)) return false;
  // Removing numbering is plain only alone; a level beside it is the unpredictable case again.
  if (Number(numId) === NO_NUMBERING)
    return style.numbering?.ilvl === undefined && links.length === 0;
  const [link] = links;
  if (links.length !== 1 || link === undefined) return false;
  const abstract = plainDefinition(facts, numId);
  if (abstract !== link.abstract || !plainLevels(abstract)) return false;
  return link.level.index === ilvl && link.level.format !== NO_FORMAT;
};

// Word numbers it from the named style alone, written the one way both read alike.
const plainStyleNumbering = (
  context: Context,
  paragraph: ParagraphNumbering,
  numbered: StyleEntry[],
): boolean => {
  const { facts } = context;
  const named = paragraph.style;
  if (facts.defaultsNumbered || named === undefined) return false;
  if (paragraph.numId !== undefined || paragraph.ilvl !== undefined) return false;
  const style = certainStyle(context, named);
  if (style === undefined || numbered.length !== 1) return false;
  return sameLevel(facts, style, context.linksByStyle.get(named) ?? []);
};

const hasValue = (value: string | undefined): boolean =>
  value !== undefined && value !== MISSING_VALUE;

// A paragraph's own complete numbering is what both read; style numbering must take the plain form.
const paragraphReadsAlike = (context: Context, paragraph: ParagraphNumbering): boolean => {
  if (hasValue(paragraph.numId) && hasValue(paragraph.ilvl)) return true;
  const named = paragraph.style;
  const unclear = !context.stylesUnambiguous || (named !== undefined && !isPlainName(named));
  if (context.anyNumberedStyle && unclear) return false;
  const { facts } = context;
  const links =
    paragraph.style === undefined ? [] : (context.linksByStyle.get(paragraph.style) ?? []);
  const reached = reachableStyles(context, appliedStyles(context, paragraph.style));
  const numbered = reached.filter((style) => style.numbering !== undefined);
  if (numbered.length === 0 && !facts.defaultsNumbered) return links.length === 0;
  return plainStyleNumbering(context, paragraph, numbered);
};

// Whether a paragraph's numbering from styles could read differently in Word and in mammoth.
export const hasStyleNumberingDifference = (facts: NumberingFacts): boolean => {
  const links = linksByStyle(facts.numbering);
  const context: Context = {
    facts,
    linksByStyle: links,
    stylesUnambiguous: unambiguousStyles(facts, links),
    anyNumberedStyle: anyNumberedStyle(facts),
    stylesById: grouped(facts.styles.filter(mayBeParagraph), (style) => style.id),
    anyStylesById: grouped(facts.styles, (style) => style.id),
  };
  return facts.paragraphs.some((paragraph) => !paragraphReadsAlike(context, paragraph));
};
