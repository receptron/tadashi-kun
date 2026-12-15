// mammoth reads superscript only from a run's own formatting; one set through a style
// (inherited or overridden) would turn 10² into 102, so styled scripts are refused.
const SCRIPT_ALIGN = /<w:vertAlign\b[^>]*\bw:val\s*=\s*["'](?:superscript|subscript)["']/;

export const hasStyledScript = (stylesXml: string): boolean => SCRIPT_ALIGN.test(stylesXml);

export const STYLED_SCRIPT_MESSAGE =
  "Word のスタイルの定義に、上付き・下付きの設定があります。使っていないスタイルでも止まります。スタイルの定義から上付き・下付きを外して文字に直接付けるか、PDF かテキストで保存し直してください";
