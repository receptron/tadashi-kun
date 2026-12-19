import type {
  AbstractNumbering,
  NumberingInstance,
  NumberingLevel,
  NumberingModel,
} from "./wordNumberingModel.js";
import { reservedStyleType } from "./wordReservedStyleNames.js";
import { plainFormat } from "./wordNumberFormats.js";
import { MISSING_VALUE, type ParagraphNumbering, type StyleEntry } from "./wordStyleNumbering.js";

export const NUMBERING_DIFFERENCE_MESSAGE =
  "Word ファイルの中に、段落の番号（箇条書き・段落番号や、見出しの自動番号など）を、ただし君が Word と同じ種類と段の番号として読めるか確かめられない段落か、どのスタイルを指すか確かめられない番号の付け方の設定があります。番号の付け方の設定が普通でない形だと、番号が抜けたり、違う種類や段の番号に見えたりするためです。PDF かテキストで保存し直してください";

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
  anyNumberedStyle: boolean;
  stylesUnclear: boolean;
  linksUnclear: boolean;
  anyPrototypeLink: boolean;
  defaults: StyleEntry[];
  numberedAbove: Map<StyleEntry, StyleEntry[]>;
  numberedFromDefaults: StyleEntry[] | undefined;
  instancesByNumber: Map<string, NumberingInstance[]>;
  abstractsByNumber: Map<string, AbstractNumbering[]>;
  // Each definition's levels are checked once, however many paragraphs reach it.
  plainLevelsSeen: Map<AbstractNumbering, boolean>;
};

// Any spelling of zero removes the numbering.
const NO_NUMBERING = 0;
const TOP_LEVEL = "0";
const DIGITS = /^\d+$/;
const MAX_LEVEL = 8;
// Word drops what these styles define, and ignores an id longer than this.
const IGNORED_STYLES = new Set(["NoList", "DefaultParagraphFont", "TableNormal"]);
const MAX_STYLE_ID_LENGTH = 253;
// Word keeps a style name this long without a comma (a comma starts aliases), and a list id this long.
const MAX_STYLE_NAME_LENGTH = 253;
const ALIAS_SEPARATOR = ",";
const MAX_NUMBER_ID_LENGTH = 32;

const isDigits = (value: string | undefined): value is string =>
  value !== undefined && DIGITS.test(value);

// Word reads a list or definition id as a 32-bit integer; past its largest value the reading is unknown.
const MAX_NUMBER_ID = "2147483647";
const ZEROS_BEFORE_DIGIT = /^0+(?=\d)/;
const withinInteger = (digits: string): boolean => {
  const value = digits.replace(ZEROS_BEFORE_DIGIT, "");
  return (
    value.length < MAX_NUMBER_ID.length ||
    (value.length === MAX_NUMBER_ID.length && value <= MAX_NUMBER_ID)
  );
};

const isNumberId = (value: string | undefined): value is string =>
  isDigits(value) && value.length <= MAX_NUMBER_ID_LENGTH && withinInteger(value);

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

// The XML reader both sides share turns a literal line separator (U+2028, U+0085) into a space where
// Word keeps it, so when the two disagree the style id holds a space or the separator itself.
const PLAIN_ID = /^[^\s\u0085]+$/u;

const isPlainId = (id: string | undefined): boolean => id !== undefined && PLAIN_ID.test(id);
const isUsableId = (id: string | undefined): boolean =>
  isPlainId(id) && (id ?? "").length <= MAX_STYLE_ID_LENGTH;

// Word may give a style without a usable id, or a later copy of one, any id it likes, and may read an
// unknown type as a paragraph; only a part free of all three settles which style a reference reaches.
const isPlainName = (name: string | undefined): boolean =>
  name === undefined || (name.length <= MAX_STYLE_NAME_LENGTH && !name.includes(ALIAS_SEPARATOR));

// Word breaks a loop of bases somewhere of its choosing; peel off styles nothing else is based on.
const basesLoop = (styles: StyleEntry[]): boolean => {
  const ids = new Set(styles.map((style) => style.id));
  const bases = new Map(styles.map((style) => [style.id, style.basedOn.filter((b) => ids.has(b))]));
  const incoming = new Map<string | undefined, number>();
  [...bases.values()].flat().forEach((base) => incoming.set(base, (incoming.get(base) ?? 0) + 1));
  const loose = [...bases.keys()].filter((id) => !incoming.has(id));
  const peeled = new Set<string | undefined>();
  while (loose.length > 0) {
    const id = loose.pop();
    peeled.add(id);
    (bases.get(id) ?? []).forEach((base) => {
      const left = (incoming.get(base) ?? 0) - 1;
      incoming.set(base, left);
      if (left === 0) loose.push(base);
    });
  }
  return peeled.size < bases.size;
};

const unambiguousStyles = (styles: StyleEntry[]): boolean => {
  const ids = styles.map((style) => style.id);
  const references = styles.flatMap((style) => style.basedOn);
  const usable = [...ids, ...references].every(isUsableId);
  const typed = styles.every((style) => style.type === undefined || STYLE_TYPES.has(style.type));
  const named = styles.every((style) => isPlainName(style.name));
  return usable && typed && named && new Set(ids).size === ids.length && !basesLoop(styles);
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

// Only whether none, one or more numbered styles are reached matters, so two are enough to keep.
const MAX_NUMBERED_KEPT = 2;
const firstDistinct = (styles: StyleEntry[]): StyleEntry[] =>
  [...new Set(styles)].slice(0, MAX_NUMBERED_KEPT);

const basesOf = (context: Context, style: StyleEntry): StyleEntry[] =>
  style.basedOn.flatMap((base) => (base === undefined ? [] : paragraphStyles(context, base)));

// The numbered styles a style reaches through its bases, each style worked out once; a work list
// rather than recursion so a long chain cannot exhaust the stack, and a style is entered only once.
const numberedAbove = (context: Context, start: StyleEntry): StyleEntry[] => {
  const known = context.numberedAbove;
  const entered = new Set<StyleEntry>();
  const pending = [start];
  while (pending.length > 0) {
    const style = pending.at(-1);
    if (style === undefined) break;
    if (known.has(style)) {
      pending.pop();
      continue;
    }
    const bases = basesOf(context, style);
    const unknown = bases.filter((base) => !known.has(base) && !entered.has(base));
    entered.add(style);
    if (unknown.length > 0) {
      pending.push(...unknown);
      continue;
    }
    pending.pop();
    const own = style.numbering === undefined ? [] : [style];
    known.set(style, firstDistinct([...own, ...bases.flatMap((base) => known.get(base) ?? [])]));
  }
  return known.get(start) ?? [];
};

// Word reads an id as an integer, spaces and a plus sign allowed; its digits are kept whole, as a
// float would merge long ones, and any other spelling a number reads as is kept too.
const INTEGER = /^\s*\+?(\d+)\s*$/;
const LEADING_ZEROS = /^0+(?=\d)/;
const numberKey = (id: string | undefined): string | undefined => {
  const digits = id === undefined ? undefined : INTEGER.exec(id)?.[1];
  if (digits !== undefined) return digits.replace(LEADING_ZEROS, "");
  const value = Number(id);
  return id === undefined || Number.isNaN(value) ? undefined : String(value);
};
const byNumber = <T extends { id: string | undefined }>(items: T[]): Map<string, T[]> =>
  grouped(items, (item) => numberKey(item.id));
const reachedFrom = (context: Context, styles: StyleEntry[]): StyleEntry[] =>
  firstDistinct(styles.flatMap((style) => numberedAbove(context, style)));

// The numbered styles Word could reach: from the named style when it is certain, otherwise
// from its copies and from the defaults, which are worked out once for every paragraph.
const reachedNumbered = (context: Context, named: string | undefined): StyleEntry[] => {
  const certain = named === undefined ? undefined : certainStyle(context, named);
  if (certain !== undefined) return numberedAbove(context, certain);
  context.numberedFromDefaults ??= reachedFrom(context, context.defaults);
  const copies = named === undefined ? [] : paragraphStyles(context, named);
  return firstDistinct([...reachedFrom(context, copies), ...context.numberedFromDefaults]);
};

const numberedAs = <T>(index: Map<string, T[]>, id: string): T[] =>
  index.get(numberKey(id) ?? "") ?? [];

// Word reads ids and levels as numbers and mammoth as text, so one must match exactly and alone.
const plainDefinition = (context: Context, numId: string): AbstractNumbering | undefined => {
  const instances = numberedAs(context.instancesByNumber, numId);
  const instance = instances.length === 1 ? instances[0] : undefined;
  if (instance?.id !== numId || instance.overrides.length > 0) return undefined;
  const { abstractId } = instance;
  if (!isNumberId(abstractId)) return undefined;
  const abstracts = numberedAs(context.abstractsByNumber, abstractId);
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

const levelsPlain = (context: Context, abstract: AbstractNumbering): boolean => {
  const seen = context.plainLevelsSeen.get(abstract);
  if (seen !== undefined) return seen;
  const plain = plainLevels(abstract);
  context.plainLevelsSeen.set(abstract, plain);
  return plain;
};

// A level links plainly when it names one usable style id or none; mammoth keeps the first value
// as written, while Word may cut, trim or skip it, so where it points is unknown.
const plainLink = (level: NumberingLevel): boolean =>
  level.styleLinkCount === 0 || (level.styleLinkCount === 1 && isUsableId(level.style));

const everyLevel = (numbering: NumberingModel): NumberingLevel[] => [
  ...numbering.abstracts.flatMap((abstract) => abstract.levels),
  ...numbering.instances.flatMap((instance) => instance.overrides),
];

// mammoth looks a style up in a plain object, where a style no level links still finds a name every
// object has; a level linked to "__proto__" may become the object's prototype, so any lookup is
// unclear. Word gives no style that id, so refusing every lookup beside any such link, read or not,
// costs no real document.
const PROTOTYPE_KEY = "__proto__";
const anyPrototypeLink = (numbering: NumberingModel): boolean =>
  everyLevel(numbering).some((level) => level.style === PROTOTYPE_KEY);
const lookupMisleads = (context: Context, style: string | undefined): boolean => {
  if (style === undefined) return false;
  if (context.anyPrototypeLink) return true;
  return Reflect.has(Object.prototype, style) && !context.linksByStyle.has(style);
};
const plainLinks = (numbering: NumberingModel): boolean => everyLevel(numbering).every(plainLink);

// Word writes a heading's level in the style and links the same level back; any other pairing is open.
const sameLevel = (context: Context, style: StyleEntry, links: Link[]): boolean => {
  const numId = style.numbering?.numId;
  const ilvl = style.numbering?.ilvl ?? TOP_LEVEL;
  if (!isNumberId(numId)) return false;
  // Removing numbering is plain only alone; a level beside it is the unpredictable case again.
  if (Number(numId) === NO_NUMBERING)
    return style.numbering?.ilvl === undefined && links.length === 0;
  const [link] = links;
  if (links.length !== 1 || link === undefined) return false;
  const abstract = plainDefinition(context, numId);
  if (abstract !== link.abstract || !levelsPlain(context, abstract)) return false;
  return link.level.index === ilvl && plainFormat(link.level.formatCount, link.level.format);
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
  if (paragraph.listed) return false;
  const style = certainStyle(context, named);
  if (style === undefined || numbered.length !== 1) return false;
  return sameLevel(context, style, context.linksByStyle.get(named) ?? []);
};

// What a paragraph's own number names: no list (zero, which Word reads as removing numbering), a
// list neither has, one plain level both read alike, or something they may read apart.
type DirectForm = "removed" | "dangling" | "plain" | "unclear";
const directForm = (context: Context, numId: string, ilvl: string): DirectForm => {
  if (!isNumberId(numId)) return "unclear";
  const found = numberedAs(context.instancesByNumber, numId).length > 0;
  if (numberKey(numId) === String(NO_NUMBERING)) return found ? "unclear" : "removed";
  if (!found) return "dangling";
  const abstract = plainDefinition(context, numId);
  if (abstract === undefined || !levelsPlain(context, abstract)) return "unclear";
  const level = abstract.levels.find((candidate) => candidate.index === ilvl);
  return level !== undefined && plainFormat(level.formatCount, level.format) ? "plain" : "unclear";
};

type FromStyles = { links: Link[]; numbered: StyleEntry[] };
const fromStyles = (context: Context, paragraph: ParagraphNumbering): FromStyles => ({
  links: paragraph.style === undefined ? [] : (context.linksByStyle.get(paragraph.style) ?? []),
  numbered: context.anyNumberedStyle ? reachedNumbered(context, paragraph.style) : [],
});

// Word may fall back to a style's numbering where a number names no list; mammoth does not.
const stylesBringNothing = (context: Context, paragraph: ParagraphNumbering): boolean => {
  if (context.stylesUnclear || context.linksUnclear || context.facts.defaultsNumbered) return false;
  const { links, numbered } = fromStyles(context, paragraph);
  return links.length === 0 && numbered.length === 0;
};

const directReadsAlike = (context: Context, paragraph: ParagraphNumbering, ilvl: string) => {
  const form = directForm(context, paragraph.numId ?? "", ilvl);
  if (form === "dangling") return stylesBringNothing(context, paragraph);
  return form === "removed" || form === "plain";
};

// A paragraph's own numbering must take the plain form, and so must numbering from its style; a
// value left out is read as absent by mammoth, which then turns to the style.
const paragraphReadsAlike = (context: Context, paragraph: ParagraphNumbering): boolean => {
  const { numId, ilvl } = paragraph;
  if (numId === MISSING_VALUE || ilvl === MISSING_VALUE) return false;
  if (numId !== undefined && ilvl !== undefined) return directReadsAlike(context, paragraph, ilvl);
  if (lookupMisleads(context, paragraph.style) || context.stylesUnclear || context.linksUnclear)
    return false;
  const { links, numbered } = fromStyles(context, paragraph);
  if (numbered.length > 0 || context.facts.defaultsNumbered)
    return plainStyleNumbering(context, paragraph, numbered);
  // Without a level of its own, a paragraph takes the first level in both.
  return (
    links.length === 0 && (numId === undefined || directReadsAlike(context, paragraph, TOP_LEVEL))
  );
};

// Whether a paragraph's numbering, its own or from styles, could read differently in Word and in mammoth.
export const hasNumberingDifference = (facts: NumberingFacts): boolean => {
  const context: Context = {
    facts,
    linksByStyle: linksByStyle(facts.numbering),
    anyNumberedStyle: anyNumberedStyle(facts),
    stylesUnclear: anyNumberedStyle(facts) && !unambiguousStyles(facts.styles),
    linksUnclear: !plainLinks(facts.numbering),
    anyPrototypeLink: anyPrototypeLink(facts.numbering),
    defaults: facts.styles.filter((style) => mayBeParagraph(style) && style.isDefault),
    numberedAbove: new Map(),
    numberedFromDefaults: undefined,
    instancesByNumber: byNumber(facts.numbering.instances),
    abstractsByNumber: byNumber(facts.numbering.abstracts),
    stylesById: grouped(facts.styles.filter(mayBeParagraph), (style) => style.id),
    anyStylesById: grouped(facts.styles, (style) => style.id),
    plainLevelsSeen: new Map(),
  };
  return facts.paragraphs.some((paragraph) => !paragraphReadsAlike(context, paragraph));
};
