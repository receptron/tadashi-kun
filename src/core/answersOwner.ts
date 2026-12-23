// The answers file is named after the document without its extension, so 規程.md and 規程.txt
// share one; the name recorded inside says which of them it was made for.
export type AnswersOwner = {
  stateName: string;
  savedFor: string;
  current: string;
  savedForExists: boolean;
};

// macOS hands out decomposed kana and ignores case, so those differences name the same file.
const sameName = (left: string, right: string): boolean =>
  left.normalize("NFC").toLowerCase() === right.normalize("NFC").toLowerCase();

// A document that is gone was renamed or replaced, so its answers carry over as before.
export const otherDocumentsAnswers = (owner: AnswersOwner): string | null => {
  if (owner.savedFor === "" || sameName(owner.savedFor, owner.current)) return null;
  if (!owner.savedForExists) return null;
  return [
    `${owner.stateName} は ${owner.savedFor} の答えのファイルです（${owner.savedFor} も同じ場所にあります）。`,
    `${owner.current} を調べると ${owner.savedFor} の答えを上書きするので止めました。`,
    `${owner.current} を調べるなら、ファイル名を変えて（例: ${renamedExample(owner.current)}）から実行してください。`,
  ].join("");
};

const renamedExample = (file: string): string => {
  const dot = file.lastIndexOf(".");
  return dot <= 0 ? `${file}-2` : `${file.slice(0, dot)}-2${file.slice(dot)}`;
};
