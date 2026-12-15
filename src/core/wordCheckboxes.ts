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
type Scope = Map<string, string>;
type CheckboxScan = { scopes: Scope[]; boxes: boolean[]; unreadable: boolean };

const scopeOf = (parent: Scope, attributes: Record<string, string>): Scope => {
  const declared = Object.entries(attributes).flatMap(([key, value]): [string, string][] => {
    if (key === "xmlns") return [["", value]];
    return key.startsWith("xmlns:") ? [[key.slice("xmlns:".length), value]] : [];
  });
  return declared.length === 0 ? parent : new Map([...parent, ...declared]);
};

// An attribute without a prefix has no namespace; an element without one takes the default.
const resolve = (scope: Scope, qualified: string, isElement: boolean): Name => {
  const colon = qualified.indexOf(":");
  if (colon === -1) return { namespace: isElement ? (scope.get("") ?? "") : "", local: qualified };
  return {
    namespace: scope.get(qualified.slice(0, colon)) ?? "",
    local: qualified.slice(colon + 1),
  };
};

const isCheckbox = ({ namespace, local }: Name): boolean =>
  (MAIN_NAMESPACES.has(namespace) && local === "checkBox") ||
  (WORD_2010_NAMESPACES.has(namespace) && local === "checkbox");

// The namespaces a checkbox state element's value attribute is read from, if it is one.
const valueNamespaces = ({ namespace, local }: Name): Set<string> | undefined => {
  if (MAIN_NAMESPACES.has(namespace) && (local === "checked" || local === "default"))
    return MAIN_NAMESPACES;
  return WORD_2010_NAMESPACES.has(namespace) && local === "checked"
    ? WORD_2010_NAMESPACES
    : undefined;
};

const hasUnreadableValue = (
  scope: Scope,
  element: Name,
  attributes: Record<string, string>,
): boolean => {
  const namespaces = valueNamespaces(element);
  if (namespaces === undefined) return false;
  return Object.entries(attributes).some(([key, value]) => {
    const attribute = resolve(scope, key, false);
    return (
      attribute.local === "val" && namespaces.has(attribute.namespace) && !READ_ALIKE.has(value)
    );
  });
};

const onOpen = (
  scan: CheckboxScan,
  qualified: string,
  attributes: Record<string, string>,
): void => {
  const scope = scopeOf(scan.scopes.at(-1) ?? new Map<string, string>(), attributes);
  const element = resolve(scope, qualified, true);
  const inBox = scan.boxes.at(-1) === true;
  if (inBox && hasUnreadableValue(scope, element, attributes)) scan.unreadable = true;
  scan.scopes.push(scope);
  scan.boxes.push(inBox || isCheckbox(element));
};

// Whether a Word part holds a checkbox whose tick mammoth could read differently from Word.
export const hasUnreadableCheckbox = (xml: string): boolean => {
  const scan: CheckboxScan = { scopes: [], boxes: [], unreadable: false };
  const parser = new Parser(
    {
      onopentag: (name, attributes) => onOpen(scan, name, attributes),
      onclosetag: () => {
        scan.scopes.pop();
        scan.boxes.pop();
      },
    },
    { xmlMode: true, decodeEntities: true },
  );
  parser.end(xml);
  return scan.unreadable;
};
