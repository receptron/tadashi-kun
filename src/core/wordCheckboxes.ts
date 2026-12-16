import { Parser } from "htmlparser2";

const MAIN_NAMESPACES = new Set([
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  "http://purl.oclc.org/ooxml/wordprocessingml/main",
]);
const WORD_2010_NAMESPACES = new Set(["http://schemas.microsoft.com/office/word/2010/wordml"]);
// mammoth reads every value but "0" and "false" as ticked, while Word also accepts "off" for
// unticked; any value outside the ones both read alike is refused rather than guessed.
const READ_ALIKE = new Set(["0", "1", "true", "false", "on"]);

export const CHECKBOX_VALUE_MESSAGE =
  "Word のチェックボックスに、チェックの有無を読み取れない書き方があります。そのチェックボックスをいったん付け外しして保存し直してから使ってください";

type Name = { namespace: string; local: string };
// Each scope holds only what its element declares, so deep nesting costs one link per element.
type Scope = { declared: Map<string, string>; parent: Scope | undefined };
// mammoth collects a field's instruction in one buffer, emptied at each field start, and turns
// any field whose buffer mentions FORMCHECKBOX into a checkbox when the field separates or ends.
type Field = { parsed: boolean; hasCheckBox: boolean };
type CheckboxScan = {
  scopes: Scope[];
  boxes: boolean[];
  fields: Field[];
  instruction: string[];
  inInstruction: boolean[];
  unreadable: boolean;
};

const lookup = (scope: Scope | undefined, prefix: string): string | undefined =>
  scope === undefined ? undefined : (scope.declared.get(prefix) ?? lookup(scope.parent, prefix));

const scopeOf = (parent: Scope | undefined, attributes: Record<string, string>): Scope => {
  const declared = Object.entries(attributes).flatMap(([key, value]): [string, string][] => {
    if (key === "xmlns") return [["", value]];
    return key.startsWith("xmlns:") ? [[key.slice("xmlns:".length), value]] : [];
  });
  return { declared: new Map(declared), parent };
};

// An attribute without a prefix has no namespace; an element without one takes the default.
const resolve = (scope: Scope, qualified: string, isElement: boolean): Name => {
  const colon = qualified.indexOf(":");
  if (colon === -1)
    return { namespace: isElement ? (lookup(scope, "") ?? "") : "", local: qualified };
  return {
    namespace: lookup(scope, qualified.slice(0, colon)) ?? "",
    local: qualified.slice(colon + 1),
  };
};

const isMain = (name: Name, local: string): boolean =>
  MAIN_NAMESPACES.has(name.namespace) && name.local === local;

const isCheckbox = (name: Name): boolean =>
  isMain(name, "checkBox") ||
  (WORD_2010_NAMESPACES.has(name.namespace) && name.local === "checkbox");

// The namespaces a checkbox state element's value attribute is read from, if it is one.
const valueNamespaces = ({ namespace, local }: Name): Set<string> | undefined => {
  if (MAIN_NAMESPACES.has(namespace) && (local === "checked" || local === "default"))
    return MAIN_NAMESPACES;
  return WORD_2010_NAMESPACES.has(namespace) && local === "checked"
    ? WORD_2010_NAMESPACES
    : undefined;
};

const attributeValue = (
  scope: Scope,
  attributes: Record<string, string>,
  local: string,
  namespaces: Set<string>,
): string[] =>
  Object.entries(attributes).flatMap(([key, value]) => {
    const attribute = resolve(scope, key, false);
    return attribute.local === local && namespaces.has(attribute.namespace) ? [value] : [];
  });

const hasUnreadableValue = (
  scope: Scope,
  element: Name,
  attributes: Record<string, string>,
): boolean => {
  const namespaces = valueNamespaces(element);
  if (namespaces === undefined) return false;
  return attributeValue(scope, attributes, "val", namespaces).some((v) => !READ_ALIKE.has(v));
};

const HYPERLINK = /^\s*HYPERLINK\s+(\\l\s+)?(?:"(.*)"|([^\\]\S*))/;
const MENTIONS_CHECKBOX = /\s*FORMCHECKBOX\s*/;
const STARTS_AS_CHECKBOX = /^\s*FORMCHECKBOX(?:\s|$)/;

// Only a FORMCHECKBOX field, with its tick stored in the field, is a checkbox in Word too.
const parseField = (scan: CheckboxScan, field: Field): void => {
  const instruction = scan.instruction.join("");
  field.parsed = true;
  if (HYPERLINK.test(instruction) || !MENTIONS_CHECKBOX.test(instruction)) return;
  if (!STARTS_AS_CHECKBOX.test(instruction) || !field.hasCheckBox) scan.unreadable = true;
};

const onFieldCharacter = (scan: CheckboxScan, type: string | undefined): void => {
  if (type === "begin") {
    scan.fields.push({ parsed: false, hasCheckBox: false });
    scan.instruction = [];
    return;
  }
  const field = type === "end" ? scan.fields.pop() : scan.fields.at(-1);
  if (field !== undefined && !field.parsed && (type === "end" || type === "separate"))
    parseField(scan, field);
};

const onFieldParts = (
  scan: CheckboxScan,
  scope: Scope,
  element: Name,
  attributes: Record<string, string>,
): void => {
  if (isMain(element, "fldChar")) {
    const [type] = attributeValue(scope, attributes, "fldCharType", MAIN_NAMESPACES);
    onFieldCharacter(scan, type);
  }
  if (isMain(element, "checkBox")) {
    const field = scan.fields.at(-1);
    if (field !== undefined && !field.parsed) field.hasCheckBox = true;
  }
};

const onOpen = (
  scan: CheckboxScan,
  qualified: string,
  attributes: Record<string, string>,
): void => {
  const scope = scopeOf(scan.scopes.at(-1), attributes);
  const element = resolve(scope, qualified, true);
  const inBox = scan.boxes.at(-1) === true;
  if (inBox && hasUnreadableValue(scope, element, attributes)) scan.unreadable = true;
  onFieldParts(scan, scope, element, attributes);
  scan.scopes.push(scope);
  scan.boxes.push(inBox || isCheckbox(element));
  scan.inInstruction.push(scan.inInstruction.at(-1) === true || isMain(element, "instrText"));
};

const onClose = (scan: CheckboxScan): void => {
  scan.scopes.pop();
  scan.boxes.pop();
  scan.inInstruction.pop();
};

// Whether a Word part holds a checkbox whose tick mammoth could read differently from Word.
export const hasUnreadableCheckbox = (xml: string): boolean => {
  const scan: CheckboxScan = {
    scopes: [],
    boxes: [],
    fields: [],
    instruction: [],
    inInstruction: [],
    unreadable: false,
  };
  const parser = new Parser(
    {
      onopentag: (name, attributes) => onOpen(scan, name, attributes),
      onclosetag: () => onClose(scan),
      ontext: (text) => {
        if (scan.inInstruction.at(-1) === true) scan.instruction.push(text);
      },
    },
    { xmlMode: true, decodeEntities: true },
  );
  parser.end(xml);
  return scan.unreadable;
};
