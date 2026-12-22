// One text run of a PDF page, in the order pdf.js reports them. y grows upwards. upright says the
// run is ordinary horizontal text (left to right, not rotated, reflected or skewed).
export type PdfTextRun = {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  hasEOL: boolean;
  upright: boolean;
};

// Furigana is set at about half the size of the text it reads, so anything over this share of the
// base text's size is ordinary text.
const RUBY_SIZE_RATIO = 0.6;
// Furigana sits just above the top of the characters it reads; a superscript mark or a footnote
// number rises less, and a line of the text above sits further up. Both in base heights.
const RUBY_RISE_MIN = 0.5;
const RUBY_RISE_MAX = 1.5;
// Positions are in points; two runs this close share a line or an edge.
const POSITION_TOLERANCE = 1;
const UPRIGHT_TRANSFORM_LENGTH = 6;
// Furigana starts with a kana letter; a lone 「ー」 is not a reading.
const KANA_READING = /^[\u3041-\u3096\u30a1-\u30fa][\u3041-\u3096\u30a1-\u30fa\u30fc]*$/u;
const READ_CHARACTER = /^[\p{Script=Han}々〆]$/u;

const isEmpty = (run: PdfTextRun): boolean => run.str.length === 0;

// The character of base the middle of run sits over, estimated from the run's width.
const characterBelow = (run: PdfTextRun, base: PdfTextRun): string => {
  const characters = Array.from(base.str);
  const middle = run.x + run.width / 2;
  const at = Math.floor(((middle - base.x) / base.width) * characters.length);
  return characters[at] ?? "";
};

// Overhanging by up to one furigana character on each side is how a long reading over one
// character is set; more than that is text of its own.
const withinBase = (run: PdfTextRun, base: PdfTextRun): boolean =>
  run.x >= base.x - run.height - POSITION_TOLERANCE &&
  run.x + run.width <= base.x + base.width + run.height + POSITION_TOLERANCE;

// What is taken as furigana is stated as what is allowed: a small kana reading, above a Chinese
// character of an upright run, within that run's width. Anything else stays as text.
const readsBase = (run: PdfTextRun, base: PdfTextRun): boolean => {
  const rise = run.y - base.y;
  return (
    run.upright &&
    base.upright &&
    KANA_READING.test(run.str) &&
    run.width > 0 &&
    base.width > 0 &&
    run.height > 0 &&
    run.height <= RUBY_SIZE_RATIO * base.height &&
    rise >= RUBY_RISE_MIN * base.height &&
    rise <= RUBY_RISE_MAX * base.height &&
    withinBase(run, base) &&
    READ_CHARACTER.test(characterBelow(run, base))
  );
};

// The text after the furigana goes on the base's line: same baseline, to the right of the base.
const continuesLine = (after: PdfTextRun, base: PdfTextRun): boolean =>
  after.upright &&
  Math.abs(after.y - base.y) <= POSITION_TOLERANCE &&
  after.x >= base.x + base.width - POSITION_TOLERANCE;

// A base run and the furigana runs that follow it, as indexes into the page's runs.
type RubyGroup = { base: number; readings: number[] };

// Consecutive furigana fragments all read the same base, so a fragment is never a base itself.
const rubyGroups = (runs: readonly PdfTextRun[], textIndexes: readonly number[]): RubyGroup[] =>
  textIndexes.reduce<RubyGroup[]>((groups, index, position) => {
    const open = groups.at(-1);
    const previous = textIndexes[position - 1];
    const run = runs[index];
    if (run === undefined || previous === undefined) return groups;
    if (open !== undefined && open.readings.at(-1) === previous) {
      const base = runs[open.base];
      if (base !== undefined && readsBase(run, base)) open.readings.push(index);
      return groups;
    }
    const base = runs[previous];
    if (base !== undefined && readsBase(run, base))
      groups.push({ base: previous, readings: [index] });
    return groups;
  }, []);

const ownText = (run: PdfTextRun): string => run.str + (run.hasEOL ? "\n" : "");

// The text of each run with the group's furigana gone: the base loses its own break and the
// furigana and empty break runs up to the next text go. When the next text is on another line,
// one break stays if pdf.js reported any there.
const replaceGroup = (
  pieces: string[],
  runs: readonly PdfTextRun[],
  group: RubyGroup,
  nextText: number | undefined,
): void => {
  const base = runs[group.base];
  const after = nextText === undefined ? undefined : runs[nextText];
  if (base === undefined) return;
  const end = nextText ?? runs.length;
  const gone = runs.slice(group.base + 1, end);
  const hadBreak = base.hasEOL || gone.some((run) => run.hasEOL);
  const joins = after !== undefined && continuesLine(after, base);
  pieces[group.base] = base.str + (hadBreak && !joins ? "\n" : "");
  gone.forEach((_, offset) => {
    pieces[group.base + 1 + offset] = "";
  });
};

// The page's text as unpdf's extractText builds it, without furigana.
export const pageTextWithoutRuby = (runs: readonly PdfTextRun[]): string => {
  const textIndexes = runs.flatMap((run, index) => (isEmpty(run) ? [] : [index]));
  const pieces = runs.map(ownText);
  const positionOf = new Map(textIndexes.map((index, position) => [index, position]));
  rubyGroups(runs, textIndexes).forEach((group) => {
    const last = group.readings.at(-1) ?? group.base;
    const nextText = textIndexes[(positionOf.get(last) ?? textIndexes.length) + 1];
    replaceGroup(pieces, runs, group, nextText);
  });
  return pieces.join("");
};

// Only left-to-right text with an unrotated, unskewed, unreflected transform [a, 0, 0, d, x, y].
export const isUpright = (direction: string, transform: readonly number[]): boolean => {
  const [a, b, c, d, x, y] = transform;
  return (
    direction === "ltr" &&
    transform.length === UPRIGHT_TRANSFORM_LENGTH &&
    a !== undefined &&
    d !== undefined &&
    a > 0 &&
    d > 0 &&
    b === 0 &&
    c === 0 &&
    Number.isFinite(x) &&
    Number.isFinite(y)
  );
};
