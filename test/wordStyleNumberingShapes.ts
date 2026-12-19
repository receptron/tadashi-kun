// Shapes of styles, numbering and paragraphs for the style-numbering comparison.
export const FOREIGN = "urn:example:foreign";
export const numPr = (numId?: string, ilvl?: string): string =>
  "<w:numPr>" +
  (ilvl === undefined ? "" : `<w:ilvl w:val="${ilvl}"/>`) +
  (numId === undefined ? "" : `<w:numId w:val="${numId}"/>`) +
  "</w:numPr>";
export const style = (id: string, inside: string, attributes = ' w:type="paragraph"'): string =>
  `<w:style${attributes} w:styleId="${id}"><w:name w:val="${id}"/>${inside}</w:style>`;
export const numbered = (id: string, numId?: string, ilvl?: string, base = ""): string =>
  style(id, `${base}<w:pPr>${numPr(numId, ilvl)}</w:pPr>`);
const titled = (id: string, name: string, inside: string, type = "paragraph"): string =>
  `<w:style w:type="${type}" w:styleId="${id}"><w:name w:val="${name}"/>${inside}</w:style>`;
const basedOn = (id: string, base: string): string => style(id, `<w:basedOn w:val="${base}"/>`);
export const paragraph = (properties: string): string =>
  `<w:p><w:pPr>${properties}</w:pPr><w:r><w:t>出張</w:t></w:r></w:p>`;
export const styled = (id: string, numbering = ""): string =>
  paragraph(`<w:pStyle w:val="${id}"/>${numbering}`);

const level = (index: string, format: string, linkedStyle = ""): string =>
  `<w:lvl w:ilvl="${index}"><w:numFmt w:val="${format}"/>` +
  (linkedStyle === "" ? "" : `<w:pStyle w:val="${linkedStyle}"/>`) +
  "</w:lvl>";
export const definition = (id: string, levels: string): string =>
  `<w:abstractNum w:abstractNumId="${id}">${levels}</w:abstractNum>`;
const instance = (id: string, abstractId: string, overrides = ""): string =>
  `<w:num w:numId="${id}"><w:abstractNumId w:val="${abstractId}"/>${overrides}</w:num>`;
// One list: level 0 decimal, level 1 bullet, each linked to the style given.
export const list = (first = "", second = ""): string =>
  definition("1", level("0", "decimal", first) + level("1", "bullet", second)) + instance("1", "1");

export type Shape = { body: string; styles: string; numbering: string };
const shape = (body: string, styles: string, numbering = list()): Shape => ({
  body,
  styles,
  numbering,
});

const DEFAULT = ' w:type="paragraph" w:default="1"';
// A numbered default character style, which Word may read as a paragraph style under a reserved name.
const characterDefault = (name: string): string =>
  `<w:style w:type="character" w:default="1" w:styleId="C"><w:name w:val="${name}"/><w:pPr>${numPr("1")}</w:pPr></w:style>`;
export const DEFAULTS_NUMBERED = `<w:docDefaults><w:pPrDefault><w:pPr>${numPr("1", "0")}</w:pPr></w:pPrDefault></w:docDefaults>`;
const decimals = (inside: string): string => definition("1", inside) + instance("1", "1");
const linkedTwice =
  definition("1", level("0", "decimal", "S")) +
  definition("2", level("0", "decimal", "S")) +
  instance("1", "1");
const overridden = (inside: string): string =>
  definition("1", level("0", "decimal", "S")) + instance("1", "1", inside);

const twin = (id: string, inside: string): string =>
  style(id, inside, ' w:type="character"') + numbered(id, "1");
const LONG_ID = "A".repeat(254);
const LONGEST_ID = "B".repeat(253);
const MAX_LIST_ID = `${"0".repeat(31)}1`;
const LONG_LIST_ID = `0${MAX_LIST_ID}`;
const chain = (length: number): string =>
  Array.from({ length }, (_, at) => basedOn(at === 0 ? "S" : `B${at}`, `B${at + 1}`)).join("");

export const DIFFERENT: Shape[] = [
  // A second level linked under a name past Word's limit may be cut to the numbered style.
  shape(styled(LONGEST_ID), numbered(LONGEST_ID, "1"), list(LONGEST_ID, `${LONGEST_ID}X`)),
  // mammoth keeps a level link as written; Word may read one that is not a usable id otherwise.
  shape(styled("S"), numbered("S", "1"), list("S", "A B")),
  ...[
    '<w:pStyle w:val=""/>',
    "<w:pStyle/>",
    '<w:pStyle val="S"/>',
    '<w:pStyle w:val="T"/><w:pStyle w:val="S"/>',
  ].map((link) =>
    shape(styled("S"), numbered("S", "1"), list("S", "T").replace('<w:pStyle w:val="T"/>', link)),
  ),
  // An unusable link stops reading even where no style carries numbering.
  shape(paragraph(""), "", list("A B")),
  // The same holds for a level in an override, even on a list no paragraph uses.
  shape(
    styled("S"),
    numbered("S", "1"),
    list("S") +
      instance(
        "2",
        "1",
        '<w:lvlOverride w:ilvl="1"><w:lvl w:ilvl="1"><w:pStyle w:val="A B"/></w:lvl></w:lvlOverride>',
      ),
  ),
  // mammoth keeps a level without an index as "0" when no other is written "0" exactly.
  shape(
    styled("S"),
    numbered("S", "1"),
    list("S") +
      definition(
        "2",
        level("00", "decimal", "T") +
          '<w:lvl><w:numFmt w:val="bullet"/><w:pStyle w:val="S"/></w:lvl>',
      ),
  ),
  // The second paragraph's base was worked out for the first and must still count.
  shape(
    styled("B") + styled("S"),
    numbered("B", "1") + style("S", '<w:basedOn w:val="B"/>'),
    list("B"),
  ),
  shape(styled("S"), numbered("S", "1")),
  shape(styled("S"), numbered("S", "1", "1"), list("S")),
  shape(styled("S"), numbered("S", "1", "01"), list("", "S")),
  shape(styled("S"), numbered("S", "1", "-1"), list("S")),
  shape(styled("S"), numbered("S", "1"), list("", "S")),
  shape(paragraph(""), style("N", `<w:pPr>${numPr("1", "0")}</w:pPr>`, DEFAULT)),
  shape(styled("X"), style("N", `<w:pPr>${numPr("1", "0")}</w:pPr>`, DEFAULT), list("X")),
  ...[true, false].map((plainFirst) => {
    const plain = style("P", "", DEFAULT);
    const numberedDefault = style("N", `<w:pPr>${numPr("1")}</w:pPr>`, DEFAULT);
    return shape(paragraph(""), plainFirst ? plain + numberedDefault : numberedDefault + plain);
  }),
  shape(paragraph(""), characterDefault("heading 1")),
  // An override can link the style to a second level that mammoth never reads.
  shape(
    styled("S"),
    numbered("S", "1"),
    list("S").replace(
      '<w:abstractNumId w:val="1"/>',
      '<w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="1"><w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/><w:pStyle w:val="S"/></w:lvl></w:lvlOverride>',
    ),
  ),
  shape(styled("S"), basedOn("S", "B") + numbered("B", "1", "0"), list("S")),
  shape(styled("S"), basedOn("S", "B") + numbered("B", "1")),
  shape(styled("S"), numbered("S", undefined, "1", '<w:basedOn w:val="B"/>') + numbered("B", "1")),
  shape(
    styled("S"),
    numbered("S", "1", undefined, '<w:basedOn w:val="B"/>') + numbered("B", "1"),
    list("S"),
  ),
  shape(styled("S", numPr(undefined, "1")), numbered("S", "1"), list("S")),
  shape(styled("S", numPr("2")), numbered("S", "1"), list("S")),
  shape(styled("S", numPr("1")), "", list("S")),
  shape(styled("S"), style("S", ""), list("S")),
  shape(styled("S"), numbered("S", "1") + style("S", ""), list("S")),
  shape(styled("S"), twin("S", ""), list("S")),
  ...["NoList", "DefaultParagraphFont", "TableNormal", LONG_ID].map((id) =>
    shape(styled(id), numbered(id, "1"), list(id)),
  ),
  shape(styled("S"), numbered("S", "0"), list("S")),
  shape(styled("S"), numbered("S", "00"), list("S").replace('w:numId="1"', 'w:numId="00"')),
  shape(styled("S"), numbered("S", "01"), list("S")),
  ...["1e2", "-1", ""].map((id) =>
    shape(styled("S"), numbered("S", id), list("S").replace('w:numId="1"', `w:numId="${id}"`)),
  ),
  shape(styled("S"), numbered("S", "1"), list("S") + instance("01", "1")),
  // A number or level written without a value is read as absent by mammoth; Word's reading is unknown.
  shape(
    styled("S"),
    style("S", '<w:pPr><w:numPr><w:ilvl/><w:numId w:val="1"/></w:numPr></w:pPr>'),
    list("S"),
  ),
  shape(
    styled("S"),
    style("S", '<w:pPr><w:numPr><w:ilvl val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>'),
    list("S"),
  ),
  shape(styled("S", "<w:numPr><w:numId/></w:numPr>"), numbered("S", "1"), list("S")),
  shape(
    styled("S", '<w:numPr><w:ilvl w:val="0"/><w:numId/></w:numPr>'),
    numbered("S", "1"),
    list("S"),
  ),
  shape(
    styled("S"),
    numbered("S", "1"),
    decimals(level("0", "decimal", "S") + level("-1", "decimal")),
  ),
  shape(
    styled("S", '<w:numPr><w:ilvl/><w:numId w:val="1"/></w:numPr>'),
    numbered("S", "1"),
    list("S"),
  ),
  // A level beside a removal is not the plain removal.
  shape(styled("S"), style("S", '<w:pPr><w:numPr><w:ilvl/><w:numId w:val="0"/></w:numPr></w:pPr>')),
  shape(
    styled("S"),
    style("S", '<w:pPr><w:numPr><w:ilvl val="0"/><w:numId w:val="0"/></w:numPr></w:pPr>'),
  ),
  shape(styled("S"), numbered("S", "00", "1")),
  // Word may give an id of its choosing to a style without one, to a later copy, or read an unknown
  // type as a paragraph, so any of these with style numbering in the document stops it.
  shape(
    styled("S"),
    `<w:style w:type="paragraph"><w:name w:val="S"/><w:pPr>${numPr("1")}</w:pPr></w:style>`,
  ),
  shape(styled("S"), style("X", "") + titled("X", "S", `<w:pPr>${numPr("1")}</w:pPr>`)),
  shape(
    styled("A"),
    basedOn("A", "S") +
      `<w:style w:type="paragraph"><w:name w:val="S"/><w:pPr>${numPr("1")}</w:pPr></w:style>`,
  ),
  shape(styled("S"), numbered("S", "1").replace('w:type="paragraph"', 'w:type=""')),
  shape(styled("S"), numbered("S", "1").replace('w:type="paragraph"', 'w:type="list"')),
  shape(paragraph(""), titled(LONG_ID, "Short", "") + numbered("N", "1"), list("N")),
  // A base reference that no usable style id could match leaves Word's choice unknown.
  ...["A B", ""].map((base) => shape(styled("S"), basedOn("S", base) + numbered("N", "1"))),
  shape(styled("S"), style("S", "<w:basedOn/>") + numbered("N", "1")),
  // A base named past Word's limit may be cut to one that numbers.
  shape(styled("S"), basedOn("S", `${LONGEST_ID}X`) + numbered(LONGEST_ID, "1")),
  shape(styled("S"), numbered("", "1")),
  // The shared XML reader turns a literal line separator into a space; Word keeps the character.
  shape(styled("A\u2028B"), numbered("A&#x2028;B", "1")),
  shape(styled("A\u0085B"), numbered("A&#x85;B", "1")),
  shape(styled("A&#x2028;B"), numbered("A\u2028B", "1")),
  shape(styled("S"), basedOn("S", "A\u2028B") + numbered("A&#x2028;B", "1")),
  // Past Word's limits on list ids and style names, or with a loop of bases, Word's reading is unknown.
  shape(
    styled("S"),
    numbered("S", LONG_LIST_ID),
    definition("1", level("0", "decimal", "S")) + instance(LONG_LIST_ID, "1"),
  ),
  shape(
    styled("S"),
    numbered("S", "1"),
    definition(LONG_LIST_ID, level("0", "decimal", "S")) + instance("1", LONG_LIST_ID),
  ),
  shape(styled("S"), numbered("S", "1", undefined, '<w:basedOn w:val="S"/>'), list("S")),
  shape(
    styled("S"),
    numbered("S", "1", undefined, '<w:basedOn w:val="B"/>') + basedOn("B", "S"),
    list("S"),
  ),
  shape(styled("S"), titled("S", "Book Title,X", `<w:pPr>${numPr("1")}</w:pPr>`), list("S")),
  shape(styled("S"), titled("S", LONG_ID, `<w:pPr>${numPr("1")}</w:pPr>`), list("S")),
  shape(styled("S"), numbered("S")),
  // Every copy of a base and every base a style names are followed.
  shape(styled("S"), basedOn("S", "B") + style("B", "") + numbered("B", "1")),
  shape(
    styled("S"),
    style("S", '<w:basedOn w:val="B"/><w:basedOn w:val="N"/>') +
      style("B", "") +
      numbered("N", "1"),
  ),
  shape(
    styled("S"),
    style("S", '<w:basedOn w:val="N"/><w:basedOn w:val="B"/>') +
      style("B", "") +
      numbered("N", "1"),
  ),
  // An empty id is not one Word is known to resolve as written.
  shape(styled(""), numbered("", "1"), list("")),
  shape(styled(""), style("", "") + style("N", `<w:pPr>${numPr("1", "0")}</w:pPr>`, DEFAULT)),
  // A style named in the document's paragraph defaults may bring numbering to every paragraph.
  shape(
    paragraph(""),
    '<w:docDefaults><w:pPrDefault><w:pPr><w:pStyle w:val="S"/></w:pPr></w:pPrDefault></w:docDefaults>' +
      numbered("S", "1"),
    list("S"),
  ),
  // Bases are followed past the first.
  shape(styled("S"), chain(2) + numbered("B2", "1")),
  shape(
    paragraph(""),
    basedOn("N", "B1").replace(' w:type="paragraph"', DEFAULT) +
      basedOn("B1", "B2") +
      numbered("B2", "1"),
  ),
  // A base's numbering counts even when the style gives the same level the list links.
  shape(
    styled("S"),
    numbered("S", "1", "1", '<w:basedOn w:val="B"/>') + numbered("B", "1", "0"),
    list("", "S"),
  ),
  // Word may apply the default instead of a style it cannot tell apart, so a numbered one counts.
  shape(styled("X"), style("N", `<w:pPr>${numPr("1", "0")}</w:pPr>`, DEFAULT)),
  shape(
    styled("S"),
    style("S", "", ' w:type="character"') +
      style("S", "") +
      style("N", `<w:pPr>${numPr("1", "0")}</w:pPr>`, DEFAULT),
  ),
  shape(
    styled(LONG_ID),
    style(LONG_ID, "") + style("N", `<w:pPr>${numPr("1", "0")}</w:pPr>`, DEFAULT),
  ),
  shape(
    styled("S"),
    style("S", "") + style("S", "") + style("N", `<w:pPr>${numPr("1", "0")}</w:pPr>`, DEFAULT),
  ),
  // A name Word keeps for another type may change the style's type.
  shape(styled("S"), titled("S", "Book Title", `<w:pPr>${numPr("1")}</w:pPr>`), list("S")),
  shape(styled("S"), titled("S", " book title ", `<w:pPr>${numPr("1")}</w:pPr>`), list("S")),
  shape(styled("S"), titled("S", "Book Title", "", "character"), list("S")),
  shape(
    styled("S"),
    titled("S", "heading 1", `<w:pPr>${numPr("1")}</w:pPr>`, "character"),
    list("S"),
  ),
  shape(styled("S"), titled("S", "heading 1", `<w:pPr>${numPr("1")}</w:pPr>`, "character")),
  shape(styled("S"), titled("S", "Light Grid Accent 3", `<w:pPr>${numPr("1")}</w:pPr>`), list("S")),
  shape(styled("S"), titled("S", "Outline List 2", `<w:pPr>${numPr("1")}</w:pPr>`), list("S")),
  shape(styled("S"), numbered("S", "1"), list("S") + definition("01", level("0", "decimal"))),
  shape(
    styled("S"),
    numbered("S", "1"),
    definition("1", level("0", "decimal", "S")) + '<w:num w:numId="1"/>',
  ),
  shape(
    styled("S"),
    numbered("S", "1"),
    list("S").replace('w:abstractNumId w:val="1"/>', 'w:abstractNumId w:val="01"/>'),
  ),
  shape(styled("S"), numbered("S", "1"), linkedTwice),
  shape(
    styled("S"),
    numbered("S", "1"),
    definition("1", level("0", "decimal")) +
      definition("2", level("0", "decimal", "S")) +
      instance("1", "1"),
  ),
  shape(styled("S"), numbered("S", "1"), decimals(level("0", "none", "S"))),
  shape(
    styled("S"),
    numbered("S", "1"),
    decimals(level("0", "decimal", "S") + level("00", "bullet")),
  ),
  shape(
    styled("S"),
    numbered("S", "1"),
    decimals(level("0", "decimal", "S") + level("1", "decimal") + level("01", "bullet")),
  ),
  shape(
    styled("S"),
    numbered("S", "1"),
    decimals(level("0", "decimal", "S") + level("9", "decimal")),
  ),
  shape(
    styled("S"),
    numbered("S", "1"),
    decimals(level("0", "decimal", "S") + '<w:lvl><w:numFmt w:val="bullet"/></w:lvl>'),
  ),
  shape(
    styled("S"),
    numbered("S", "1"),
    decimals('<w:numStyleLink w:val="L"/>' + level("0", "decimal", "S")),
  ),
  shape(
    styled("S"),
    numbered("S", "1"),
    decimals("<w:numStyleLink/>" + level("0", "decimal", "S")),
  ),
  shape(
    styled("S"),
    numbered("S", "1"),
    overridden(`<w:lvlOverride w:ilvl="0">${level("0", "bullet")}</w:lvlOverride>`),
  ),
  shape(styled("S"), numbered("S", "1") + DEFAULTS_NUMBERED, list("S")),
  shape(paragraph(""), DEFAULTS_NUMBERED),
  // The walk must still reach the first copy's base after the second copy loops back.
  shape(
    styled("S"),
    style("S", '<w:basedOn w:val="N"/>') +
      style("S", '<w:basedOn w:val="B"/>') +
      basedOn("B", "S") +
      numbered("N", "1", "0"),
  ),
  shape(
    styled("S"),
    numbered("S", "1"),
    definition("1.0", level("0", "decimal", "S")) +
      '<w:num w:numId="1"><w:abstractNumId w:val="1.0"/></w:num>',
  ),
  shape(
    styled("S"),
    numbered("S", "1"),
    list("S") + definition("2", '<w:lvl><w:numFmt w:val="decimal"/><w:pStyle w:val="S"/></w:lvl>'),
  ),
];

// A paragraph's own numbering in a form one of the two reads differently or not at all.
const NUMBERED_DEFAULT = style("N", `<w:pPr>${numPr("1", "0")}</w:pPr>`, DEFAULT);
const linkedList =
  definition("1", '<w:numStyleLink w:val="L"/>') +
  instance("1", "1") +
  definition("2", level("0", "decimal")) +
  instance("2", "2");
const listStyle = (numId: string): string =>
  style("L", `<w:pPr>${numPr(numId)}</w:pPr>`, ' w:type="numbering"');
const PLAIN_FORMATS = [
  "decimal",
  "upperRoman",
  "lowerRoman",
  "upperLetter",
  "lowerLetter",
  "ordinal",
  "cardinalText",
  "ordinalText",
  "hex",
  "chicago",
  "ideographDigital",
  "japaneseCounting",
  "aiueo",
  "iroha",
  "decimalFullWidth",
  "decimalHalfWidth",
  "japaneseLegal",
  "japaneseDigitalTenThousand",
  "decimalEnclosedCircle",
  "decimalFullWidth2",
  "aiueoFullWidth",
  "irohaFullWidth",
  "decimalZero",
  "bullet",
  "ganada",
  "chosung",
  "decimalEnclosedFullstop",
  "decimalEnclosedParen",
  "decimalEnclosedCircleChinese",
  "ideographEnclosedCircle",
  "ideographTraditional",
  "ideographZodiac",
  "ideographZodiacTraditional",
  "taiwaneseCounting",
  "ideographLegalTraditional",
  "taiwaneseCountingThousand",
  "taiwaneseDigital",
  "chineseCounting",
  "chineseLegalSimplified",
  "chineseCountingThousand",
  "koreanDigital",
  "koreanCounting",
  "koreanLegal",
  "koreanDigital2",
  "vietnameseCounting",
  "russianLower",
  "russianUpper",
  "numberInDash",
  "hebrew1",
  "hebrew2",
  "arabicAlpha",
  "arabicAbjad",
  "hindiVowels",
  "hindiConsonants",
  "hindiNumbers",
  "hindiCounting",
  "thaiLetters",
  "thaiNumbers",
  "thaiCounting",
  "bahtText",
  "dollarText",
];

export const DIRECT_DIFFERENT: Shape[] = [
  shape(
    paragraph(numPr("1", "0")),
    "",
    overridden(
      '<w:lvlOverride w:ilvl="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:lvlOverride>',
    ),
  ),
  shape(
    paragraph(numPr("1")),
    "",
    overridden('<w:lvlOverride w:ilvl="0"><w:lvl w:ilvl="0"/></w:lvlOverride>'),
  ),
  shape(paragraph(numPr("1", "0")), "", decimals(level("0", "none"))),
  shape(paragraph(numPr("1")), "", decimals(level("0", "none"))),
  shape(paragraph(numPr("1", "0")), listStyle("2") + listStyle("1"), linkedList),
  shape(paragraph(numPr("01", "0")), ""),
  shape(paragraph(numPr("1", "01")), ""),
  shape(paragraph(numPr("1", "5")), ""),
  // Word reads both levels as the first, and mammoth the one written "0".
  shape(paragraph(numPr("1", "0")), "", decimals(level("0", "decimal") + level("00", "bullet"))),
  shape(paragraph(numPr("1", "0")), "", decimals(level("0", "decimal") + level("9", "decimal"))),
  shape(paragraph(numPr("x", "0")), ""),
  shape(
    paragraph(numPr("1", "0")),
    "",
    decimals(level("0", "decimal")).replace(
      'w:abstractNumId w:val="1"',
      'w:abstractNumId w:val="01"',
    ),
  ),
  shape(
    paragraph(numPr("0", "0")),
    "",
    definition("1", level("0", "decimal")) + instance("0", "1"),
  ),
  shape(paragraph('<w:numPr><w:ilvl w:val="0"/><w:numId/></w:numPr>'), ""),
  shape(paragraph('<w:numPr><w:ilvl/><w:numId w:val="1"/></w:numPr>'), ""),
  // A value left out sends mammoth to the style, where Word reads the paragraph's own number.
  ...["<w:ilvl/>", '<w:ilvl val="0"/>', '<w:ilvl w:val=""/>'].flatMap((level) =>
    ["0", "7"].map((numId) =>
      shape(
        styled("S", `<w:numPr>${level}<w:numId w:val="${numId}"/></w:numPr>`),
        numbered("S", "1", "1"),
        list("", "S"),
      ),
    ),
  ),
  // A number naming no list, where Word may fall back to the style's numbering.
  shape(styled("S", numPr("7", "0")), numbered("S", "1", "1"), list("", "S")),
  shape(styled("S", numPr("7", "0")), "", list("", "S")),
  shape(styled("S", numPr("7", "0")), numbered("S", "1")),
  shape(paragraph(numPr("7", "0")), DEFAULTS_NUMBERED),
  // An empty numbering of its own, which Word may read as removing the style's.
  shape(styled("S", "<w:numPr/>"), numbered("S", "1", "1"), list("", "S")),
  // A format Word does not define, a format without its value, and no number on the level read.
  ...['<w:numFmt w:val="bogus"/>', "<w:numFmt/>", '<w:numFmt w:val="custom"/>'].map((format) =>
    shape(paragraph(numPr("1", "0")), "", decimals(`<w:lvl w:ilvl="0">${format}</w:lvl>`)),
  ),
  shape(
    styled("S"),
    numbered("S", "1"),
    decimals('<w:lvl w:ilvl="0"><w:numFmt w:val="bogus"/><w:pStyle w:val="S"/></w:lvl>'),
  ),
  shape(paragraph(numPr("1", "0")), "", decimals(level("0", "none") + level("1", "decimal"))),
  shape(paragraph(numPr("1", "1")), "", decimals(level("0", "decimal") + level("1", "none"))),
  shape(paragraph(numPr("1")), "", decimals(level("0", "none") + level("1", "decimal"))),
  shape(paragraph(numPr(`1${"0".repeat(32)}`, "0")), ""),
  // A number naming no list where the style part or a level link is unclear.
  shape(paragraph(numPr("7", "0")), style("X", "") + style("X", "") + numbered("N", "1")),
  shape(paragraph(numPr("7", "0")), "", list("A B")),
  // A list spelled with a sign or spaces is the same list to Word, as is its definition.
  shape(
    paragraph(numPr("9007199254740993", "0")),
    "",
    decimals(level("0", "decimal")).replace('w:numId="1"', 'w:numId="+9007199254740993"'),
  ),
  shape(
    paragraph(numPr("1", "0")),
    "",
    definition("9007199254740993", level("0", "decimal")) +
      definition("+9007199254740993", level("0", "bullet")) +
      '<w:num w:numId="1"><w:abstractNumId w:val="9007199254740993"/></w:num>',
  ),
  shape(paragraph(numPr("1", "0")), "", list().replace('w:numId="1"', 'w:numId=" 1 "')),
  // A style named as every object is named, or a link named "__proto__", answers mammoth's lookup.
  ...["toString", "constructor", "valueOf", "__proto__"].map((id) =>
    shape(styled(id, numPr("1")), style(id, ""), list()),
  ),
  ...["level", "isOrdered", "paragraphStyleId"].map((id) =>
    shape(styled(id, numPr("1")), style(id, ""), list("__proto__")),
  ),
  // A long list spelled with spaces at both ends, on the instance or on the definition.
  shape(
    paragraph(numPr("9007199254740993", "0")),
    "",
    decimals(level("0", "decimal")).replace('w:numId="1"', 'w:numId=" 9007199254740993 "'),
  ),
  shape(
    paragraph(numPr("1", "0")),
    "",
    definition("9007199254740993", level("0", "decimal")) +
      definition(" 9007199254740993 ", level("0", "bullet")) +
      '<w:num w:numId="1"><w:abstractNumId w:val="9007199254740993"/></w:num>',
  ),
  // Zero with no level: mammoth first takes the level linked to the style.
  shape(styled("S", numPr("0")), numbered("S", "1"), list("S")),
  // A paragraph naming a style Word may not apply as written can take the numbered default.
  shape(styled("C"), style("C", "", ' w:type="character"') + NUMBERED_DEFAULT),
  shape(styled("C"), titled("C", "Book Title", "") + NUMBERED_DEFAULT),
  shape(styled("NoList"), style("NoList", "") + NUMBERED_DEFAULT),
];

export const DIRECT_ALIKE: Shape[] = [
  shape(paragraph(numPr("1", "1")), ""),
  shape(paragraph(numPr("0", "0")), ""),
  shape(paragraph(numPr("00")), ""),
  shape(paragraph(numPr("7", "0")), ""),
  shape(
    paragraph(numPr("1", "0")),
    "",
    overridden('<w:lvlOverride w:ilvl="0"><w:startOverride w:val="3"/></w:lvlOverride>'),
  ),
  shape(styled("C"), style("C", "", ' w:type="character"') + style("N", "", DEFAULT)),
  shape(paragraph(numPr("1")), "", decimals(level("0", "decimal"))),
  shape(paragraph(numPr("1", "1")), "", decimals(level("0", "none") + level("1", "decimal"))),
  shape(paragraph(numPr("1", "0")), "", decimals('<w:lvl w:ilvl="0"/>')),
  shape(paragraph(numPr("1", "0")), "", decimals(level("0", "japaneseCounting"))),
  shape(paragraph("<w:numPr/>"), ""),
  ...["bahtText", "dollarText"].flatMap((format) => [
    shape(paragraph(numPr("1", "0")), "", decimals(level("0", format))),
    shape(styled("S"), numbered("S", "1"), decimals(level("0", format, "S"))),
  ]),
  shape(styled("S", numPr("0", "0")), numbered("S", "1"), list("S")),
  shape(styled("toString", numPr("1", "0")), style("toString", ""), list()),
  // A name every object has is the level's own entry once a level links it.
  ...["toString", "constructor", "valueOf"].flatMap((id) => [
    shape(paragraph(numPr("1")), numbered(id, "1", "1"), list("", id)),
    shape(styled(id), numbered(id, "1", "1"), list("", id)),
  ]),
  shape(styled("S", numPr("00", "0")), numbered("S", "1"), list("S")),
  shape(paragraph(numPr("7")), ""),
  // Every format Word defines but "none" and "custom", written out apart from the reader's list.
  ...PLAIN_FORMATS.map((format) =>
    shape(paragraph(numPr("1", "0")), "", decimals(level("0", format))),
  ),
  // A level of no list is read by neither, whatever it says.
  shape(paragraph(numPr("7", "bogus")), ""),
  shape(paragraph(numPr("0", "256")), ""),
  shape(styled("S", numPr("7", "0")), style("S", "")),
  // Two long numbers a float would merge, each its own list.
  shape(
    paragraph(numPr("9007199254740993", "0")),
    "",
    list() + '<w:num w:numId="9007199254740992"><w:abstractNumId w:val="1"/></w:num>',
  ),
  shape(
    paragraph(numPr("9007199254740993", "0")),
    "",
    definition("9007199254740993", level("0", "decimal")) +
      definition("9007199254740992", level("0", "bullet")) +
      '<w:num w:numId="9007199254740993"><w:abstractNumId w:val="9007199254740993"/></w:num>' +
      '<w:num w:numId="9007199254740992"><w:abstractNumId w:val="9007199254740992"/></w:num>',
  ),
  shape(paragraph(numPr(`${"0".repeat(31)}7`, "0")), ""),
];

export const ALIKE: Shape[] = [
  shape(paragraph(""), ""),
  shape(paragraph(""), characterDefault("Custom")),
  // A paragraph's own complete numbering is read alike whatever another link says.
  shape(paragraph(numPr("1", "0")), "", list("", "A B")),
  shape(styled("S"), numbered("S", "1"), list("S")),
  shape(styled("S"), numbered("S", "1", "0"), list("S")),
  shape(styled("S"), numbered("S", "1", "1"), list("", "S")),
  shape(styled("S"), basedOn("S", LONGEST_ID) + style(LONGEST_ID, "") + numbered("N", "1")),
  shape(
    styled("S"),
    numbered("S", MAX_LIST_ID),
    definition(MAX_LIST_ID, level("0", "decimal", "S")) + instance(MAX_LIST_ID, MAX_LIST_ID),
  ),
  ...["off", "false"].map((off) =>
    shape(
      paragraph(""),
      style("N", `<w:pPr>${numPr("1", "0")}</w:pPr>`, ` w:type="paragraph" w:default="${off}"`),
    ),
  ),
  // The longest id Word keeps and the deepest level both still pass.
  shape(
    styled(LONG_ID.slice(1)),
    numbered(LONG_ID.slice(1), "1", "8"),
    decimals(level("0", "decimal") + level("8", "decimal", LONG_ID.slice(1))),
  ),
  shape(styled("S"), numbered("S", "0")),
  shape(styled("S"), numbered("S", "00")),
  shape(paragraph(numPr("1", "1")), ""),
  shape(paragraph(numPr("1")), ""),
  shape(paragraph(numPr(undefined, "1")), ""),
  shape(styled("S", numPr("1", "0")), numbered("S", "1"), list("", "S")),
  shape(styled("A", numPr("1", "0")), basedOn("A", "B") + basedOn("B", "A")),
  shape(styled("A"), basedOn("A", "B") + basedOn("B", "A")),
  shape(styled("S"), basedOn("S", "X")),
  shape(styled("S"), chain(4000)),
  shape(styled("S"), chain(4000) + numbered("N", "1")),
  shape(styled("S"), style("S", "") + style("S", "")),
  shape(styled("S"), style("S", `<w:pPr>${numPr("1", "0")}</w:pPr>`, ' w:type="character"')),
  shape(styled("S"), style("S", `<w:rPr>${numPr("1", "0")}</w:rPr>`)),
  shape(styled("S"), style("S", '<w:pPr><x:numPr><x:numId x:val="1"/></x:numPr></w:pPr>')),
  shape(styled("S"), style("S", `<w:pPr>${numPr("1")}</w:pPr>`, ""), list("S")),
  shape(styled("S"), basedOn("S", "B") + style("B", ""), list("T")),
  shape(
    styled("S"),
    numbered("S", "1", undefined, '<w:basedOn w:val="B"/>') + style("B", ""),
    list("S"),
  ),
  shape(paragraph(""), style("P", "", DEFAULT) + style("Q", "", DEFAULT)),
  // An unclear styles part matters only where styles bring numbering.
  shape(
    styled("S"),
    '<w:style w:type="paragraph"><w:name w:val="S"/></w:style>' + style("X", "") + style("X", ""),
  ),
  shape(paragraph(numPr("1", "0")), style("X", "") + style("X", "") + numbered("N", "1")),
  shape(styled("S"), titled("S", "heading 1", `<w:pPr>${numPr("1")}</w:pPr>`), list("S")),
  shape(styled("S"), titled("S", "Heading 2 custom", `<w:pPr>${numPr("1")}</w:pPr>`), list("S")),
  shape(styled("X"), style("N", "", DEFAULT)),
  // A paragraph that names a style Word surely has does not take the default style.
  shape(styled("S"), style("S", "") + style("N", `<w:pPr>${numPr("1", "0")}</w:pPr>`, DEFAULT)),
  shape(
    styled("S"),
    style("S", "", ' w:type="character"') + style("S", "") + style("N", "", DEFAULT),
  ),
  shape(
    styled("S"),
    numbered("S", "1"),
    overridden('<w:lvlOverride w:ilvl="0"><w:startOverride w:val="3"/></w:lvlOverride>'),
  ),
  shape(
    styled("S"),
    numbered("S", "01"),
    decimals(level("0", "decimal", "S")).replace('w:numId="1"', 'w:numId="01"'),
  ),
  shape(styled("S"), numbered("S", "1", "01"), decimals(level("01", "decimal", "S"))),
  // mammoth drops a level without an index where another says "0", so it links nothing.
  shape(
    styled("S"),
    numbered("S", "1"),
    list("S") +
      definition(
        "2",
        level("0", "decimal", "T") +
          '<w:lvl><w:numFmt w:val="bullet"/><w:pStyle w:val="S"/></w:lvl>',
      ),
  ),
];
