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

export const pdfWith = (annotationType: string, operators: string): string => {
  const objects = pdfObjects(annotationType, operators);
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
