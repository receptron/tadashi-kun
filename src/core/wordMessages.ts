export type ConversionMessage = { type: string; message: string };

// mammoth drops an element it does not know together with any text inside it (ruby, for one).
const DROPPED = /^An unrecognised element was ignored: (\S+)/;

export const droppedElements = (messages: readonly ConversionMessage[]): string[] => [
  ...new Set(messages.flatMap((entry) => DROPPED.exec(entry.message)?.[1] ?? [])),
];

export const droppedElementsMessage = (elements: readonly string[]): string =>
  `ただし君が読めない部分（${elements.join("、")}）があり、そこの文字が抜けてしまいます。ふりがな（ルビ）などを外すか、PDF かテキストで保存し直してください`;
