// A one-page PDF built by hand, so a test can put any name or operator into the file.
const pdfObjects = (annotationType: string, operators: string): string[] => {
  const stream = `BT /F1 12 Tf 10 100 Td (Hello) Tj ET\n${operators}\n`;
  return [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> /Annots [6 0 R] >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}endstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Type /Annot /Subtype /${annotationType} /Rect [0 0 10 10] >>`,
  ];
};

const XREF_OFFSET_DIGITS = 10;

const serializePdf = (objects: readonly string[]): string => {
  const header = "%PDF-1.4\n";
  const bodies = objects.map((object, index) => `${index + 1} 0 obj\n${object}\nendobj\n`);
  const offsets = bodies.map((__, index) => [header, ...bodies.slice(0, index)].join("").length);
  const entries = offsets.map((at) => `${String(at).padStart(XREF_OFFSET_DIGITS, "0")} 00000 n \n`);
  const xrefAt = [header, ...bodies].join("").length;
  const size = objects.length + 1;
  return [
    header,
    ...bodies,
    `xref\n0 ${size}\n0000000000 65535 f \n`,
    ...entries,
    `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`,
  ].join("");
};

export const pdfWith = (annotationType: string, operators: string): string =>
  serializePdf(pdfObjects(annotationType, operators));

// A Japanese font the file names but does not embed; pdf.js reads it through the bundled CMaps.
const JAPANESE_FONT =
  "<< /Type /Font /Subtype /Type0 /BaseFont /HeiseiMin-W3 /Encoding /UniJIS-UCS2-H /DescendantFonts [7 0 R] >>";
const JAPANESE_CID_FONT =
  "<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HeiseiMin-W3 /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 2 >> /DW 1000 >>";

const HEX_DIGITS_PER_UNIT = 4;
const HEX = 16;
const hexText = (text: string): string =>
  Array.from(text)
    .map((character) =>
      (character.codePointAt(0) ?? 0).toString(HEX).padStart(HEX_DIGITS_PER_UNIT, "0"),
    )
    .join("");

// One run of text: its size in points, where it starts, and the words.
// scale is the horizontal scale in percent (Tz); q and Q keep it to its own run.
export type JapaneseRun = { size: number; x: number; y: number; text: string; scale?: number };

// A one-page PDF whose text is the given runs, each set on its own.
export const japanesePdf = (runs: readonly JapaneseRun[], rotate = 0, userUnit = 1): string => {
  const stream = runs
    .map(({ size, x, y, text, scale }) =>
      scale === undefined
        ? `BT /F1 ${size} Tf ${x} ${y} Td <${hexText(text)}> Tj ET`
        : `q BT /F1 ${size} Tf ${scale} Tz ${x} ${y} Td <${hexText(text)}> Tj ET Q`,
    )
    .join("\n");
  return serializePdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 200] /Rotate ${rotate} /UserUnit ${userUnit} /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>`,
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    JAPANESE_FONT,
    "<< >>",
    JAPANESE_CID_FONT,
  ]);
};
