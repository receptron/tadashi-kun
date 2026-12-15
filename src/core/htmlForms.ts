import { Parser } from "htmlparser2";
import { hides } from "./htmlVisibility.js";

// A value saved in a form control is not page text, so changing it would go unnoticed.
const NOT_A_VALUE = new Set(["hidden", "submit", "button", "reset", "image"]);

const holdsValue = (name: string, attributes: Record<string, string>): boolean => {
  if (name === "select") return true;
  if (name !== "input") return false;
  if (NOT_A_VALUE.has((attributes.type ?? "text").toLowerCase())) return false;
  return (attributes.value ?? "") !== "" || "checked" in attributes;
};

type FormScan = {
  holdsValue: boolean;
  controlInSuggestions: boolean;
  suggestionsJustEnded: boolean;
  open: boolean[];
  hiddenDepth: number;
};

// A control nobody sees is not read as text either, so its value changes nothing.
const onOpen = (scan: FormScan, name: string, attributes: Record<string, string>): void => {
  if (scan.suggestionsJustEnded) scan.controlInSuggestions = true;
  scan.suggestionsJustEnded = false;
  const hidden = hides(name, attributes);
  scan.open.push(hidden);
  if (hidden) scan.hiddenDepth += 1;
  if (scan.hiddenDepth === 0 && holdsValue(name, attributes)) scan.holdsValue = true;
};

// The parser ends a datalist when a form control opens right inside it, so where the list
// really ends is lost; the controls after it would be read as page text. Only an element
// opening straight after the implied end shows that; the end of the file or of a parent does not.
const onClose = (scan: FormScan, name: string, isImplied: boolean): void => {
  scan.suggestionsJustEnded = name === "datalist" && isImplied;
  if (scan.open.pop() === true) scan.hiddenDepth -= 1;
};

export const FORM_VALUES_MESSAGE =
  "入力欄や選択欄に入っている値は読めません。値を本文の文字に書き直してから使ってください";

export const SUGGESTION_CONTROLS_MESSAGE =
  "入力欄の候補の一覧（datalist）の中に、入力欄や選択欄、ボタンがあります。どこまでが候補か分からないので読めません。候補の一覧を消すか、本文の文字に書き直してから使ってください";

// The reason a web page cannot be read as it is, or null when it can.
export const formProblem = (html: string): string | null => {
  const scan: FormScan = {
    holdsValue: false,
    controlInSuggestions: false,
    suggestionsJustEnded: false,
    open: [],
    hiddenDepth: 0,
  };
  const parser = new Parser(
    {
      onopentag: (name, attributes) => onOpen(scan, name, attributes),
      onclosetag: (name, isImplied) => onClose(scan, name, isImplied),
      ontext: () => {
        scan.suggestionsJustEnded = false;
      },
    },
    { lowerCaseTags: true, lowerCaseAttributeNames: true },
  );
  parser.end(html);
  if (scan.controlInSuggestions) return SUGGESTION_CONTROLS_MESSAGE;
  return scan.holdsValue ? FORM_VALUES_MESSAGE : null;
};
