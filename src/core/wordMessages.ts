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

export const droppedElementsMessage = (elements: readonly string[]): string =>
  `ただし君が読めない部分（${elements.join("、")}）があり、そこの文字が抜けてしまいます。ふりがな（ルビ）や特殊な記号などを外すか、PDF かテキストで保存し直してください`;
