import type { AbstractNumbering, NumberingLevel, NumberingModel } from "./wordNumberingModel.js";
import type { ParagraphNumbering, StyleEntry } from "./wordStyleNumbering.js";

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
};

// Any spelling of zero removes the numbering.
const NO_NUMBERING = 0;
const TOP_LEVEL = "0";
const NO_FORMAT = "none";

// mammoth's levels in a definition: the indexed ones, and the last unindexed one unless one says "0".
const mammothLevels = (abstract: AbstractNumbering): NumberingLevel[] => {
  const indexed = abstract.levels.filter((level) => level.index !== undefined);
  const unindexed = abstract.levels.filter((level) => level.index === undefined).at(-1);
  if (unindexed === undefined || indexed.some((level) => level.index === TOP_LEVEL)) return indexed;
  return [...indexed, unindexed];
};

const linksByStyle = (numbering: NumberingModel): Map<string, Link[]> => {
  const links = new Map<string, Link[]>();
  numbering.abstracts.forEach((abstract) =>
    mammothLevels(abstract).forEach((level) => {
      if (level.style === undefined) return;
      links.set(level.style, [...(links.get(level.style) ?? []), { abstract, level }]);
    }),
  );
  return links;
};

// A style that names no type is a paragraph style.
const isParagraphStyle = (style: StyleEntry): boolean =>
  style.type === undefined || style.type === "paragraph";

const stylesById = (styles: StyleEntry[]): Map<string, StyleEntry[]> => {
  const found = new Map<string, StyleEntry[]>();
  styles.filter(isParagraphStyle).forEach((style) => {
    if (style.id !== undefined) found.set(style.id, [...(found.get(style.id) ?? []), style]);
  });
  return found;
};

const paragraphStyles = (context: Context, id: string): StyleEntry[] =>
  context.stylesById.get(id) ?? [];

// The styles Word could apply: each copy of the one named, otherwise each default paragraph style.
const appliedStyles = (context: Context, named: string | undefined): StyleEntry[] => {
  const found = named === undefined ? [] : paragraphStyles(context, named);
  if (found.length > 0) return found;
  return context.facts.styles.filter((style) => isParagraphStyle(style) && style.isDefault);
};

// Every copy of every style the applied ones are based on, however the chain is written.
const reachableStyles = (context: Context, applied: StyleEntry[]): StyleEntry[] => {
  const seen = new Set<StyleEntry>();
  const visit = (style: StyleEntry): void => {
    if (seen.has(style)) return;
    seen.add(style);
    style.basedOn.forEach((base) =>
      (base === undefined ? [] : paragraphStyles(context, base)).forEach(visit),
    );
  };
  applied.forEach(visit);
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
  if (abstractId === undefined) return undefined;
  const abstracts = numberedAs(facts.numbering.abstracts, abstractId);
  const abstract = abstracts.length === 1 ? abstracts[0] : undefined;
  return abstract?.id === abstractId && abstract.styleLink === undefined ? abstract : undefined;
};

const plainLevels = (abstract: AbstractNumbering): boolean => {
  const indexes = abstract.levels.map((level) => level.index);
  const numbers = new Set(indexes.map(Number));
  return indexes.every((index) => index !== undefined) && numbers.size === indexes.length;
};

// The style's own number and level, and the one level mammoth links to it, agree in Word's terms.
const sameLevel = (facts: NumberingFacts, style: StyleEntry, links: Link[]): boolean => {
  const numId = style.numbering?.numId;
  const ilvl = style.numbering?.ilvl ?? TOP_LEVEL;
  if (numId === undefined) return false;
  if (Number(numId) === NO_NUMBERING) return links.length === 0;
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
  const copies = paragraphStyles(context, named);
  const [style] = copies;
  if (copies.length !== 1 || style === undefined) return false;
  // A base's numbering can only supply the level the style leaves out.
  if (numbered.length > 1 && style.numbering?.ilvl === undefined) return false;
  return sameLevel(facts, style, context.linksByStyle.get(named) ?? []);
};

// A paragraph's own complete numbering is what both read; style numbering must take the plain form.
const paragraphReadsAlike = (context: Context, paragraph: ParagraphNumbering): boolean => {
  if (paragraph.numId !== undefined && paragraph.ilvl !== undefined) return true;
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
  const context: Context = {
    facts,
    linksByStyle: linksByStyle(facts.numbering),
    stylesById: stylesById(facts.styles),
  };
  return facts.paragraphs.some((paragraph) => !paragraphReadsAlike(context, paragraph));
};
