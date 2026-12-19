// Word keeps these names for built-in styles of one type, and renames a style or changes its type
// when the name is used with another (MS-OI29500, the note on 17.7.4.9 name).
const series = (prefix: string, first: number, last: number): string[] =>
  Array.from({ length: last - first + 1 }, (_, at) => `${prefix} ${first + at}`);

const CHARACTER = [
  "annotation reference",
  "Book Title",
  "Default Paragraph Font",
  "Emphasis",
  "endnote reference",
  "FollowedHyperlink",
  "footnote reference",
  "HTML Acronym",
  "HTML Cite",
  "HTML Code",
  "HTML Definition",
  "HTML Keyboard",
  "HTML Sample",
  "HTML Typewriter",
  "HTML Variable",
  "Hyperlink",
  "Intense Emphasis",
  "Intense Reference",
  "line number",
  "page number",
  "Placeholder Text",
  "Strong",
  "Subtle Emphasis",
  "Subtle Reference",
];

const NUMBERING = ["No List", ...series("Outline List", 1, 3)];

const PARAGRAPH = [
  "annotation subject",
  "annotation text",
  "Balloon Text",
  "Bibliography",
  "Block Text",
  "Body Text",
  ...series("Body Text", 2, 3),
  "Body Text First Indent",
  "Body Text First Indent 2",
  "Body Text Indent",
  ...series("Body Text Indent", 2, 3),
  "caption",
  "Closing",
  "Date",
  "Document Map",
  "E-mail Signature",
  "endnote text",
  "envelope address",
  "envelope return",
  "footer",
  "footnote text",
  "header",
  ...series("heading", 1, 9),
  "HTML Address",
  "HTML Bottom of Form",
  "HTML Preformatted",
  "HTML Top of Form",
  ...series("index", 1, 9),
  "index heading",
  "Intense Quote",
  ...["List", "List Bullet", "List Continue", "List Number"].flatMap((name) => [
    name,
    ...series(name, 2, 5),
  ]),
  "List Paragraph",
  "macro",
  "Message Header",
  "No Spacing",
  "Normal",
  "Normal (Web)",
  "Normal Indent",
  "Note Heading",
  "Plain Text",
  "Quote",
  "Revision",
  "Salutation",
  "Signature",
  "Subtitle",
  "table of authorities",
  "table of figures",
  "Title",
  "toa heading",
  ...series("toc", 1, 9),
  "TOC Heading",
];

const ACCENTED = [
  "Colorful Grid",
  "Colorful List",
  "Colorful Shading",
  "Dark List",
  "Light Grid",
  "Light List",
  "Light Shading",
  ...series("Medium Grid", 1, 3),
  ...series("Medium List", 1, 2),
  ...series("Medium Shading", 1, 2),
];

const TABLE = [
  ...ACCENTED.flatMap((name) => [name, ...series(`${name} Accent`, 1, 6)]),
  "Normal Table",
  ...series("Table 3D effects", 1, 3),
  ...series("Table Classic", 1, 4),
  ...series("Table Colorful", 1, 3),
  ...series("Table Columns", 1, 5),
  "Table Contemporary",
  "Table Elegant",
  "Table Grid",
  ...series("Table Grid", 1, 8),
  ...series("Table List", 1, 8),
  "Table Professional",
  ...series("Table Simple", 1, 3),
  ...series("Table Subtle", 1, 2),
  "Table Theme",
  ...series("Table Web", 1, 3),
];

// Word trims the name; letter case is compared loosely so a doubtful spelling counts as reserved.
const normalName = (name: string): string => name.trim().toLowerCase();

const RESERVED = new Map<string, string>(
  [
    ...CHARACTER.map((name) => [name, "character"] as const),
    ...NUMBERING.map((name) => [name, "numbering"] as const),
    ...PARAGRAPH.map((name) => [name, "paragraph"] as const),
    ...TABLE.map((name) => [name, "table"] as const),
  ].map(([name, type]) => [normalName(name), type]),
);

// The type Word keeps a style name for, or undefined for a name of the writer's own.
export const reservedStyleType = (name: string | undefined): string | undefined =>
  name === undefined ? undefined : RESERVED.get(normalName(name));
