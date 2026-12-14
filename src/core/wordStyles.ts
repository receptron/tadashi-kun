// mammoth reads superscript only from a run's own formatting; one set by a character style
// would turn 10² into 102. These mappings give styled runs the same marks.
const STYLE = /<w:style\b[^>]*>[\s\S]*?<\/w:style>/g;
const CHARACTER = /^<w:style\b[^>]*\bw:type="character"/;
const NAME = /<w:name\b[^>]*\bw:val="([^"']*)"/;
const ALIGN = /<w:vertAlign\b[^>]*\bw:val="(superscript|subscript)"/;
const TAG_FOR = new Map([
  ["superscript", "sup"],
  ["subscript", "sub"],
]);

const mappingFor = (style: string): string[] => {
  const name = NAME.exec(style)?.[1];
  const tag = TAG_FOR.get(ALIGN.exec(style)?.[1] ?? "");
  return CHARACTER.test(style) && name !== undefined && tag !== undefined
    ? [`r[style-name='${name}'] => ${tag}`]
    : [];
};

export const scriptStyleMappings = (stylesXml: string): string[] =>
  Array.from(stylesXml.matchAll(STYLE), (match) => match[0]).flatMap(mappingFor);
