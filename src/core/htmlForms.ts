import { Parser } from "htmlparser2";

// A value saved in a form control is not page text, so changing it would go unnoticed.
const NOT_A_VALUE = new Set(["hidden", "submit", "button", "reset", "image"]);

const holdsValue = (name: string, attributes: Record<string, string>): boolean => {
  if (name === "select") return true;
  if (name !== "input") return false;
  if (NOT_A_VALUE.has((attributes.type ?? "text").toLowerCase())) return false;
  return (attributes.value ?? "") !== "" || "checked" in attributes;
};

export const hasFormValues = (html: string): boolean => {
  const found = { value: false };
  const parser = new Parser(
    { onopentag: (name, attributes) => (found.value ||= holdsValue(name, attributes)) },
    { lowerCaseTags: true, lowerCaseAttributeNames: true },
  );
  parser.end(html);
  return found.value;
};

export const FORM_VALUES_MESSAGE =
  "入力欄や選択欄に入っている値は読めません。値を本文の文字に書き直してから使ってください";
