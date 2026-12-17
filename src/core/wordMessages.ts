export type ConversionMessage = { type: string; message: string };

// mammoth drops an element it does not know together with any text inside it (ruby, for one),
// and a symbol character it cannot map (≤ written with w:sym, for one).
const DROPPED_ELEMENT = /^An unrecognised element was ignored: (\S+)/;
const DROPPED_SYMBOL = /^A w:sym element with an unsupported character was ignored/;

const droppedName = (message: string): string | null => {
  if (DROPPED_SYMBOL.test(message)) return "w:sym";
  return DROPPED_ELEMENT.exec(message)?.[1] ?? null;
};

export const droppedElements = (messages: readonly ConversionMessage[]): string[] => [
  ...new Set(messages.flatMap((entry) => droppedName(entry.message) ?? [])),
];

// mammoth gives up on a table's merged cells when anything but rows and cells sits between them.
const MERGING_LOST = /cell merging may be incorrect/;

export const losesCellMerging = (messages: readonly ConversionMessage[]): boolean =>
  messages.some((entry) => MERGING_LOST.test(entry.message));

export const CELL_MERGING_MESSAGE =
  "この Word の文書には縦につながったマスがあり、どこかの表の行やマスの間に、ただし君が表として読めない印（しおりなど）があるため、つながったマスを正しく読めるか確かめられません。元のファイルをコピーして、コピーのすべての表で行やマスの間にあるしおりを消し、Word 形式のまま保存し直してください";

// Word may draw a table right after another as one with it and carry a merged cell on; mammoth
// starts every table afresh.
export const MERGE_ACROSS_TABLES_MESSAGE =
  "この Word の文書には、すぐ上の表から縦につながっているように書かれたマスがあり、ただし君にはどのマスとつながるかを正しく読めません。元のファイルをコピーして、コピーで二つの表の間に空の段落を入れるか、つながりを外して、Word 形式のまま保存し直してください";

export const droppedElementsMessage = (elements: readonly string[]): string =>
  `ただし君が読めない部分（${elements.join("、")}）があり、そこの文字が抜けてしまいます。ふりがな（ルビ）や特殊な記号などを外すか、PDF かテキストで保存し直してください`;
