// One text run of a PDF page, in the order pdf.js reports them. y grows upwards. upright says the
// run is ordinary horizontal text (left to right, not rotated, reflected or skewed); square, that
// it is also scaled the same both ways. Positions and sizes are in the page's units, as pdf.js
// compares them; pointsPerUnit (the page's /UserUnit) turns them into points.
export type PdfTextRun = {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  hasEOL: boolean;
  upright: boolean;
  square: boolean;
  pointsPerUnit: number;
};

// What is taken as furigana is stated as what is allowed, from how it is set in the PDFs it was
// measured on: a kana reading at about half the base's size, raised by about one base height,
// centred over the Chinese characters it reads. Any other shape stays as text, so some real
// furigana stays too: losing a reading costs a stray word, losing text costs a rule.
const RUBY_SIZE_RATIO = 0.6;
// The rise of the reading's baseline over the base's, in base heights. A superscript mark rises
// less; a line of the text above, more.
const RUBY_RISE_MIN = 0.75;
const RUBY_RISE_MAX = 1.1;
// How far the middle of the reading may sit from the middle of the characters it covers, in base
// character widths.
const CENTRE_TOLERANCE = 0.25;
// In points; two runs this close share a line or an edge.
const POSITION_TOLERANCE = 1;
// The splice aims at what pdf.js reads from the same page without the reading. Its rule
// (compareWithLastPosition) for the text after the base: a new line only when the baseline moves
// more than the text height (half of it when the text jumps back left), and a space when the gap
// passes its tracking-space minimum. Its thresholds scale with the horizontal advance, which
// equals the height only for square text, so only square text is judged.
const PDFJS_SPACE_RATIO = 0.102;
const PDFJS_BACKWARD_RATIO = -0.2;
const PDFJS_BACKWARD_LINE_RATIO = 0.5;
// Fragments of one reading are set in one size on one baseline.
const FRAGMENT_MATCH_RATIO = 0.1;
// Kana in a proportional font, and squeezed text, advance less than the text is tall; positions
// found by dividing the run evenly are only right when every character takes a full square.
const MIN_FULL_WIDTH_ADVANCE = 0.95;
// A run's height is that of its first character; pdf.js keeps one run across a later change of
// text matrix, so a run that advances more than its characters' squares by this much of its height
// holds larger text. Real readings advance about their height per character.
const MAX_READING_EXCESS = 0.5;
// A reading may overhang its kanji by this much, in its own character heights, so that a mark over
// the character before it never fits inside.
const EDGE_HEIGHT_RATIO = 0.4;
const UPRIGHT_TRANSFORM_LENGTH = 6;
// pdf.js measures gaps in the horizontal scale; any real stretch moves its thresholds, so only
// rounding noise is allowed.
const SQUARE_TOLERANCE = 1e-6;
const KANA_FRAGMENT = /^[\u3041-\u3096\u30a1-\u30fa\u30fc]+$/u;
// Furigana starts with a kana letter; a lone 「ー」 is not a reading.
const KANA_READING = /^[\u3041-\u3096\u30a1-\u30fa][\u3041-\u3096\u30a1-\u30fa\u30fc]*$/u;
const READ_CHARACTER = /^[\p{Script=Han}々〆]$/u;
// Character positions are estimated as equal steps, which holds only for full-width text.
// Half-width katakana (U+FF61 to U+FF9F) is left out on purpose.
const FULL_WIDTH_TEXT =
  /^[\p{Script=Han}\p{Script=Hiragana}\u30a1-\u30ff々〆\u3000-\u303f\uff01-\uff60]+$/u;

// pdf.js adds spaces of its own, placed at the previous text, so they say nothing about where the
// next text is.
const isEmpty = (run: PdfTextRun): boolean => run.str.trim().length === 0;

// A run that could be part of a reading of base, judged on its own.
const fragmentOf = (run: PdfTextRun, base: PdfTextRun): boolean => {
  const rise = run.y - base.y;
  return (
    run.upright &&
    run.square &&
    base.upright &&
    base.square &&
    KANA_FRAGMENT.test(run.str) &&
    run.width > 0 &&
    run.height > 0 &&
    run.width - run.height * Array.from(run.str).length <= MAX_READING_EXCESS * run.height &&
    run.height <= RUBY_SIZE_RATIO * base.height &&
    rise >= RUBY_RISE_MIN * base.height &&
    rise <= RUBY_RISE_MAX * base.height
  );
};

const overBase = (run: PdfTextRun, base: PdfTextRun): boolean => {
  const middle = run.x + run.width / 2;
  return middle >= base.x && middle <= base.x + base.width;
};

// Fragments of one reading share a baseline, follow each other to the right, and each sits over
// the base, so a mark beside the base is not carried along by a reading next to it.
const matchesFragment = (run: PdfTextRun, reference: PdfTextRun): boolean =>
  Math.abs(run.y - reference.y) <= FRAGMENT_MATCH_RATIO * reference.height &&
  Math.abs(run.height - reference.height) <= FRAGMENT_MATCH_RATIO * reference.height;
const continuesReading = (run: PdfTextRun, last: PdfTextRun, base: PdfTextRun): boolean =>
  overBase(run, base) &&
  matchesFragment(run, last) &&
  run.x >= last.x + last.width - POSITION_TOLERANCE / run.pointsPerUnit &&
  run.x <= last.x + last.width + run.height;

// The whole reading over base: kana starting with a letter, centred over the Chinese characters
// whose middles it covers, and lying within those characters' cells.
const readsBase = (readings: readonly PdfTextRun[], base: PdfTextRun): boolean => {
  const first = readings[0];
  const last = readings.at(-1);
  const characters = Array.from(base.str);
  if (first === undefined || last === undefined || base.width <= 0) return false;
  if (!FULL_WIDTH_TEXT.test(base.str)) return false;
  if (!readings.every((run) => matchesFragment(run, first))) return false;
  const step = base.width / characters.length;
  if (step < MIN_FULL_WIDTH_ADVANCE * base.height) return false;
  const left = readings.reduce((least, run) => Math.min(least, run.x), first.x);
  const right = readings.reduce((most, run) => Math.max(most, run.x + run.width), first.x);
  const covered = characters.flatMap((character, at) => {
    const middle = base.x + (at + 0.5) * step;
    return middle >= left && middle <= right ? [{ character, middle, at }] : [];
  });
  const firstCovered = covered[0];
  const lastCovered = covered.at(-1);
  if (firstCovered === undefined || lastCovered === undefined) return false;
  // Only the run's last characters: pdf.js ends a run where furigana interrupts it, and positions
  // inside a longer run are guesses from the average width, which proportional text breaks.
  if (lastCovered.at !== characters.length - 1) return false;
  // Where several characters begin is a guess from the average width unless every one is a kanji.
  if (covered.length > 1 && !characters.every((character) => READ_CHARACTER.test(character)))
    return false;
  const coveredLeft = base.x + firstCovered.at * step;
  const baseEnd = base.x + base.width;
  // The reading's own extent, not positions guessed inside it, must stay over the covered kanji.
  const edge = Math.min(POSITION_TOLERANCE / base.pointsPerUnit, EDGE_HEIGHT_RATIO * first.height);
  if (left < coveredLeft - edge || right > baseEnd + edge) return false;
  const coveredMiddle = (firstCovered.middle + lastCovered.middle) / 2;
  return (
    KANA_READING.test(readings.map((run) => run.str).join("")) &&
    covered.every(({ character }) => READ_CHARACTER.test(character)) &&
    Math.abs((left + right) / 2 - coveredMiddle) <= CENTRE_TOLERANCE * step
  );
};

// The text after the furigana goes on the base's line: same baseline, starting where the base
// ends rather than in another column.
const advanceAfter = (after: PdfTextRun, base: PdfTextRun): number =>
  after.x - (base.x + base.width);
const movesBack = (after: PdfTextRun, base: PdfTextRun): boolean =>
  advanceAfter(after, base) < PDFJS_BACKWARD_RATIO * base.height;
const continuesLine = (after: PdfTextRun, base: PdfTextRun): boolean => {
  const lineLimit = movesBack(after, base) ? PDFJS_BACKWARD_LINE_RATIO * base.height : base.height;
  return after.upright && Math.abs(after.y - base.y) <= lineLimit;
};
const joiner = (after: PdfTextRun, base: PdfTextRun): string =>
  advanceAfter(after, base) > PDFJS_SPACE_RATIO * base.height ? " " : "";

// A base run and the furigana runs that follow it, as indexes into the page's runs.
type RubyGroup = { base: number; readings: number[] };

type Scan = { groups: RubyGroup[]; open: RubyGroup | undefined };

const closeOpen = (runs: readonly PdfTextRun[], scan: Scan): RubyGroup[] => {
  const { open } = scan;
  const base = open === undefined ? undefined : runs[open.base];
  if (open === undefined || base === undefined) return scan.groups;
  const readings = open.readings.flatMap((index) => runs[index] ?? []);
  // pdf.js starts a new line before real furigana, which jumps back left and well up. A mark only
  // slightly above the base's last character does not get one.
  const lineBreakBefore = runs.slice(open.base, open.readings[0]).some((run) => run.hasEOL);
  if (lineBreakBefore && readsBase(readings, base)) scan.groups.push(open);
  return scan.groups;
};

// Consecutive fragments right after a base are gathered first and judged as one reading.
const rubyGroups = (runs: readonly PdfTextRun[], textIndexes: readonly number[]): RubyGroup[] => {
  const scan = textIndexes.reduce<Scan>(
    (state, index, position) => {
      const run = runs[index];
      const { open } = state;
      const base = open === undefined ? undefined : runs[open.base];
      const last = open === undefined ? undefined : runs[open.readings.at(-1) ?? -1];
      if (run === undefined) return state;
      if (base !== undefined && last !== undefined && open !== undefined) {
        if (fragmentOf(run, base) && continuesReading(run, last, base)) {
          open.readings.push(index);
          return state;
        }
      }
      const groups = closeOpen(runs, state);
      const previous = textIndexes[position - 1];
      const before = previous === undefined ? undefined : runs[previous];
      const starts =
        previous !== undefined &&
        before !== undefined &&
        fragmentOf(run, before) &&
        overBase(run, before);
      return { groups, open: starts ? { base: previous, readings: [index] } : undefined };
    },
    { groups: [], open: undefined },
  );
  return closeOpen(runs, scan);
};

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
  const separator = joins ? joiner(after, base) : hadBreak ? "\n" : "";
  pieces[group.base] = base.str + separator;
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
export const isSquare = (transform: readonly number[]): boolean => {
  const [a, , , d] = transform;
  return a !== undefined && d !== undefined && Math.abs(a - d) <= SQUARE_TOLERANCE * d;
};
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
