// One text run of a PDF page, in the order pdf.js reports them. y grows upwards.
export type PdfTextRun = {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  hasEOL: boolean;
};

// Furigana is set at about half the size of the text it reads, so anything over this share of the
// base text's size is ordinary text.
const RUBY_SIZE_RATIO = 0.6;
// How far above the base line, in base heights, the furigana may sit.
const RUBY_RISE_LIMIT = 1.5;
// Positions are in points; two runs this close share a line or an edge.
const POSITION_TOLERANCE = 1;
const KANA_ONLY = /^[\u3041-\u3096\u30a1-\u30fa\u30fc]+$/u;

const isEmpty = (run: PdfTextRun): boolean => run.str.length === 0;

// What is taken as furigana is stated as what is allowed: small kana right after the run it reads,
// within that run's width, a little above its line. Anything else stays as text.
const readsBase = (run: PdfTextRun, base: PdfTextRun): boolean => {
  const rise = run.y - base.y;
  return (
    KANA_ONLY.test(run.str) &&
    run.height > 0 &&
    run.height <= RUBY_SIZE_RATIO * base.height &&
    rise > 0 &&
    rise <= RUBY_RISE_LIMIT * base.height &&
    run.x >= base.x - POSITION_TOLERANCE &&
    run.x < base.x + base.width
  );
};

const previousText = (runs: readonly PdfTextRun[], index: number): number =>
  runs.slice(0, index).map(isEmpty).lastIndexOf(false);

const nextText = (runs: readonly PdfTextRun[], index: number): number => {
  const offset = runs
    .slice(index + 1)
    .map(isEmpty)
    .indexOf(false);
  return offset < 0 ? offset : index + 1 + offset;
};

const sameLine = (a: PdfTextRun, b: PdfTextRun): boolean =>
  Math.abs(a.y - b.y) <= POSITION_TOLERANCE;

// What replaces each run that goes: the furigana and the empty breaks pdf.js put between it and
// the text around it. When the text after it is on another line, one break stays.
const rubyReplacements = (runs: readonly PdfTextRun[]): Map<number, string> =>
  runs.reduce((replaced, run, index) => {
    const baseIndex = previousText(runs, index);
    const base = runs[baseIndex];
    if (isEmpty(run) || base === undefined || !readsBase(run, base)) return replaced;
    const afterIndex = nextText(runs, index);
    const after = runs[afterIndex];
    const end = after === undefined ? runs.length : afterIndex;
    const gone = runs
      .map((between, at) => ({ between, at }))
      .filter(
        ({ between, at }) => at === index || (at > baseIndex && at < end && isEmpty(between)),
      );
    const keepsBreak =
      (after === undefined || !sameLine(after, base)) && gone.some(({ between }) => between.hasEOL);
    gone.forEach(({ at }) => replaced.set(at, ""));
    if (keepsBreak) replaced.set(index, "\n");
    return replaced;
  }, new Map<number, string>());

// The page's text as unpdf's extractText builds it, without furigana.
export const pageTextWithoutRuby = (runs: readonly PdfTextRun[]): string => {
  const replaced = rubyReplacements(runs);
  return runs
    .map((run, index) => replaced.get(index) ?? run.str + (run.hasEOL ? "\n" : ""))
    .join("");
};
