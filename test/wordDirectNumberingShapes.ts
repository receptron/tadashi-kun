import {
  numPr,
  style,
  numbered,
  titled,
  paragraph,
  styled,
  level,
  definition,
  instance,
  list,
  shape,
  DEFAULT,
  DEFAULTS_NUMBERED,
  decimals,
  overridden,
  type Shape,
} from "./wordStyleNumberingShapes.js";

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
  // Beside a level linked "__proto__", every style lookup is refused, even where mammoth happens to
  // answer alike; this deliberately refuses some files both read the same.
  shape(styled("S", numPr("1")), style("S", ""), list("", "__proto__")),
  shape(styled("S"), style("S", ""), list("", "__proto__")),
  shape(styled("S"), numbered("S", "1"), list("S", "__proto__")),
  shape(styled("isOrdered", numPr("1")), style("isOrdered", ""), list("", "__proto__")),
  // The same for a "__proto__" link mammoth never indexes: on an override, or an unindexed level.
  shape(
    styled("S", numPr("1")),
    style("S", ""),
    list() +
      definition("2", level("0", "decimal")) +
      instance(
        "2",
        "2",
        `<w:lvlOverride w:ilvl="0">${level("0", "decimal", "__proto__")}</w:lvlOverride>`,
      ),
  ),
  shape(
    styled("S", numPr("1")),
    style("S", ""),
    list() +
      definition(
        "2",
        level("0", "decimal") +
          '<w:lvl><w:numFmt w:val="decimal"/><w:pStyle w:val="__proto__"/></w:lvl>',
      ) +
      instance("2", "2"),
  ),
  // Each definition's levels are judged on their own: a plain first list cannot clear the second.
  shape(
    paragraph(numPr("1", "0")) + paragraph(numPr("2", "0")),
    "",
    definition("1", level("0", "decimal")) +
      instance("1", "1") +
      definition("2", level("0", "decimal") + level("9", "decimal")) +
      instance("2", "2"),
  ),
  shape(
    paragraph(numPr("1", "0")) + paragraph(numPr("2", "0")),
    "",
    definition("2", level("0", "decimal") + level("9", "decimal")) +
      definition("1", level("0", "decimal")) +
      instance("1", "1") +
      instance("2", "2"),
  ),
  // A number two lists share once read as numbers, also for zero.
  shape(paragraph(numPr("1", "0")), "", list() + instance("01", "1")),
  shape(paragraph(numPr("0", "0")), "", list() + instance("00", "1")),
  // Two levels of one list are checked apart.
  shape(
    paragraph(numPr("1", "0")) + paragraph(numPr("1", "1")),
    "",
    decimals(level("0", "decimal") + level("1", "none")),
  ),
  // A number naming no list beside numbering a default or base style brings.
  shape(paragraph(numPr("7", "0")), style("D", `<w:pPr>${numPr("1")}</w:pPr>`, DEFAULT)),
  shape(styled("S", numPr("7", "0")), numbered("B", "1") + style("S", '<w:basedOn w:val="B"/>')),
  // A number without a level reads level "0" exactly, not the first one written.
  shape(paragraph(numPr("1")), "", decimals(level("1", "bullet"))),
  // A level matched as written on both sides, and a large number hidden behind a zero.
  shape(paragraph(numPr("1", "0")), "", decimals(level("00", "bullet"))),
  shape(paragraph(numPr("02147483648", "0")), ""),
  // A level written without its value and no number.
  shape(paragraph("<w:numPr><w:ilvl/></w:numPr>"), ""),
  // An empty numPr beside the same style written plainly is its own paragraph to check.
  shape(styled("S") + styled("S", "<w:numPr/>"), numbered("S", "1"), list("S")),
  // A paragraph's number past 32 characters though small, or written with a sign or spaces.
  shape(paragraph(numPr(`${"0".repeat(32)}7`, "0")), ""),
  shape(paragraph(numPr("+7", "0")), ""),
  shape(paragraph(numPr(" 7 ", "0")), ""),
  // Eleven digits sort before the largest integer but are past it.
  shape(paragraph(numPr("10000000000", "0")), ""),
  // Writing only the level still makes mammoth look the style up.
  shape(styled("toString", numPr(undefined, "0")), style("toString", "")),
  // Past the largest 32-bit integer, whether the list is matched, dangling, styled or a definition.
  shape(
    paragraph(numPr("2147483648", "0")),
    "",
    definition("1", level("0", "decimal")) + instance("2147483648", "1"),
  ),
  shape(paragraph(numPr("2147483648", "0")), ""),
  shape(
    styled("S"),
    numbered("S", "2147483648"),
    definition("1", level("0", "decimal", "S")) + instance("2147483648", "1"),
  ),
  shape(
    paragraph(numPr("1", "0")),
    "",
    definition("2147483648", level("0", "bullet")) + instance("1", "2147483648"),
  ),
  // Long numbers a float would merge are past that integer too.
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
  // A list or definition spelled with a sign or spaces is the same one to Word.
  shape(
    paragraph(numPr("5", "0")),
    "",
    definition("1", level("0", "decimal")) + instance("+5", "1"),
  ),
  shape(
    paragraph(numPr("1", "0")),
    "",
    definition("5", level("0", "decimal")) +
      definition(" 5 ", level("0", "bullet")) +
      instance("1", "5"),
  ),
  // A style named as every object is, and linked by no level, even without numbering of its own.
  shape(styled("toString"), style("toString", "")),
  // A linked level whose format is written without a value.
  shape(
    styled("S"),
    numbered("S", "1"),
    definition("1", '<w:lvl w:ilvl="0"><w:numFmt/><w:pStyle w:val="S"/></w:lvl>') +
      instance("1", "1"),
  ),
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
  shape(paragraph(numPr("1", "00")), "", decimals(level("00", "bullet"))),
  // The number matched as written, and the level found by its index rather than its place.
  shape(
    paragraph(numPr("01", "1")),
    "",
    definition("1", level("1", "bullet") + level("0", "none")) + instance("01", "1"),
  ),
  // A complete pair is read without any style lookup, so a "__proto__" link does not matter.
  shape(styled("S", numPr("1", "0")), style("S", ""), list("", "__proto__")),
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
  shape(paragraph(numPr(`${"0".repeat(31)}7`, "0")), ""),
  // The largest 32-bit integer, as a list, a dangling number and a definition.
  shape(
    paragraph(numPr("2147483647", "0")),
    "",
    definition("1", level("0", "decimal")) + instance("2147483647", "1"),
  ),
  shape(paragraph(numPr("2147483647", "0")), ""),
  shape(
    paragraph(numPr("1", "0")),
    "",
    definition("2147483647", level("0", "bullet")) + instance("1", "2147483647"),
  ),
  // A link named "__proto__" misleads only a paragraph that names a style.
  shape(paragraph(numPr("1")), "", list("__proto__")),
  shape(
    paragraph(numPr("1")),
    "",
    list() +
      definition("2", level("0", "decimal")) +
      instance(
        "2",
        "2",
        '<w:lvlOverride w:ilvl="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/><w:pStyle w:val="__proto__"/></w:lvl></w:lvlOverride>',
      ),
  ),
  // A linked level with no format element, and a dangling number beside an unrelated numbered style.
  shape(
    styled("S"),
    numbered("S", "1"),
    definition("1", '<w:lvl w:ilvl="0"><w:pStyle w:val="S"/></w:lvl>') + instance("1", "1"),
  ),
  shape(paragraph(numPr("7", "0")), numbered("N", "1")),
  // Without a level linked "__proto__", a level's field name is an ordinary style name.
  shape(styled("level", numPr("1")), style("level", ""), list()),
];
