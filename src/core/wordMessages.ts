import { SHAPE_DETAIL_WARNINGS } from "./wordShapes.js";
import { TABLE_EXCEPTION_WARNING } from "./wordTableExceptions.js";

export type ConversionMessage = { type: string; message: string };

// mammoth drops an element it does not know together with any text inside it (ruby, for one),
// and a symbol character it cannot map (≤ written with w:sym, for one).
const DROPPED_ELEMENT = /^An unrecognised element was ignored: (\S+)/;
const DROPPED_SYMBOL = /^A w:sym element with an unsupported character was ignored/;

const droppedName = (message: string): string | null => {
  if (DROPPED_SYMBOL.test(message)) return "w:sym";
  // The parts are checked for a shape detail that holds anything before mammoth converts them.
  if (SHAPE_DETAIL_WARNINGS.has(message)) return null;
  if (message === TABLE_EXCEPTION_WARNING) return null;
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
  "この Word の文書には縦につながったマスがあり、どこかの表の行やマスの間に、ただし君が表として読めない印（しおりなど）があるため、つながったマスを正しく読めるか確かめられません。元のファイルをコピーして、コピーのすべての表で、行やマスの間から始まっているしおりを消し、Word 形式のまま保存し直してください（行やマスの間で終わっているだけのしおりと、Word が自分で付ける最後に編集していた場所の印は、残してかまいません）";

// Word may draw two tables with nothing between them as one; the reader does not guess how.
export const TOUCHING_TABLES_MESSAGE =
  "この Word の文書には、間に段落のない二つの表が並んでいるところがあります。Word はこのような表を一つの表としてつなぐことがあり、ただし君にはどうつながるかを正しく読めません。元のファイルをコピーして、コピーで二つの表の間に空の段落を一つ入れ、Word 形式のまま保存し直してください";

export const droppedElementsMessage = (elements: readonly string[]): string =>
  `ただし君が読めない部分（${elements.join("、")}）があり、そこの文字が抜けてしまいます。ふりがな（ルビ）や特殊な記号などを外すか、PDF かテキストで保存し直してください`;

export const CHECKBOX_VALUE_MESSAGE =
  "Word のチェックボックスか、チェックボックスと取り違えられる参照の欄に、チェックの有無を確かに読み取れないものがあります（チェックの値の書き方が珍しい、変更履歴で削除した部分やコメントの中にある、別のチェックボックスを参照している、など）。変更履歴を承諾し、チェックボックスは作り直し、参照の欄は普通の文字に直して保存し直してから使ってください";

export const ALTERNATE_FIELD_MESSAGE =
  "Word ファイルの中に、互換のための書き分け（代替の内容）の中に置かれたフィールドがあり、Word と同じに読めるか確かめられません。そのフィールドを普通の文字に直してから使ってください";

export const FIELDS_TOO_DEEP_MESSAGE =
  "Word ファイルの中のフィールドの入れ子が多すぎて読めません。フィールドを普通の文字に直してから使ってください";

export const CELL_LAYOUT_MESSAGE =
  "Word の表に、マスがまたがる列数や結合の書き方が珍しいマスや、変更履歴で削除・結合したマスがあり、列の位置を保って読めません。変更履歴を承諾し、その表を作り直してから使ってください";

export const ALTERNATE_STRUCTURE_MESSAGE =
  "Word ファイルの中に、互換のための書き分け（代替の内容）で、このツールが読める形（文字の中の図形で、どの書き分けにも図形が一つだけあり、テキストボックスがあれば同じ中身、画像があればこのツールが読める同じ説明のもの）と違うものか、書き分けの中に脚注や文末脚注の参照があるものがあり、Word と同じに読めるか確かめられません。その部分を普通の文字や表に直してから使ってください";

export const CONTENT_CONTROL_SHAPE_MESSAGE =
  "Word の内容コントロール（入力欄など）に、中身の書き方が珍しいものがあり、Word と同じに読めるか確かめられません。その内容コントロールを作り直してから使ってください";

export const NOTE_REFERENCE_MESSAGE =
  "Word ファイルの中に、同じ脚注や文末脚注を二度以上参照している箇所か、どの注を指すか読み取れない参照があり、注を正しく読めません。注の参照を入れ直してから使ってください";

export const DELETED_MARK_MESSAGE =
  "Word ファイルの中に、段落の区切りを変更履歴で削除した段落があり、その後ろに普通の段落が続かないため、Word と同じ段落のつながりで読めるか確かめられません。元のファイルをコピーして、コピーで変更履歴を承諾し、Word 形式のまま保存し直してから使ってください";
export const MOVED_MARK_MESSAGE =
  "Word ファイルの中に、段落の区切りを変更履歴で移動した箇所があり、Word と同じ段落の並びで読めるか確かめられません。元のファイルをコピーして、コピーで変更履歴を承諾し、Word 形式のまま保存し直してから使ってください";
export const SHIFTED_ROW_MESSAGE =
  "Word の表に、行の先頭のマスを省いた行があり、列の位置を保って読めません。省いた先頭を空のマスで埋めてから使ってください";

export const FIELD_SHAPE_MESSAGE =
  "Word ファイルの中に、普通でない形のフィールドがあり、Word と同じに読めるか確かめられません。そのフィールドを普通の文字に直してから使ってください";

export const LONG_FIELD_MESSAGE =
  "Word ファイルの中に、命令が長すぎるか、空白が続きすぎているフィールド（ページ番号や参照など）があって読めません。そのフィールドを普通の文字に直してから使ってください";
