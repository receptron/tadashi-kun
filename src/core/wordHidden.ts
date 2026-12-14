// <w:vanish/> hides text in Word while it stays in the file; a rule there is one the reader never sees.
// An explicit off value (w:val="0", "false" or "off") turns it back off.
const VANISH = /<w:(?:vanish|specVanish)\b([^>]*)\/?>/g;
const OFF = /w:val\s*=\s*"(?:0|false|off)"/;

export const hasHiddenText = (xml: string): boolean =>
  Array.from(xml.matchAll(VANISH)).some((match) => !OFF.test(match[1] ?? ""));

export const HIDDEN_TEXT_MESSAGE =
  "Word で隠した文字（隠し文字）があります。画面に出ない文字が条文に混ざらないよう、隠し文字を消すか、PDF かテキストで保存し直してください";
