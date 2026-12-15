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

type FormScan = { found: boolean; open: boolean[]; hiddenDepth: number };

// A control nobody sees is not read as text either, so its value changes nothing.
const onOpen = (scan: FormScan, name: string, attributes: Record<string, string>): void => {
  const hidden = hides(name, attributes);
  scan.open.push(hidden);
  if (hidden) scan.hiddenDepth += 1;
  if (scan.hiddenDepth === 0 && holdsValue(name, attributes)) scan.found = true;
};

const onClose = (scan: FormScan): void => {
  if (scan.open.pop() === true) scan.hiddenDepth -= 1;
};

export const hasFormValues = (html: string): boolean => {
  const scan: FormScan = { found: false, open: [], hiddenDepth: 0 };
  const parser = new Parser(
    {
      onopentag: (name, attributes) => onOpen(scan, name, attributes),
      onclosetag: () => onClose(scan),
    },
    { lowerCaseTags: true, lowerCaseAttributeNames: true },
  );
  parser.end(html);
  return scan.found;
};

export const FORM_VALUES_MESSAGE =
  "入力欄や選択欄に入っている値は読めません。値を本文の文字に書き直してから使ってください";
