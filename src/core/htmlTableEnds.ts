import { Parser } from "htmlparser2";

export type TreeHandlers = {
  onOpen: (name: string, attributes: Record<string, string>) => void;
  onClose: (name: string, isImplied: boolean) => void;
  onText: (text: string) => void;
};

type OpenElement = { name: string; ended: boolean };

const CELLS = ["td", "th"];
const ROW_GROUPS = ["thead", "tbody", "tfoot"];
// htmlparser2 ends an omitted </td> or </tr> only when it is the innermost element, so a cell
// opening inside a paragraph of the previous cell would nest in it, hidden flag and all.
// A browser ends the open cell, row or row group of the same table instead.
const ENDED_BY = new Map<string, Set<string>>([
  ["td", new Set(CELLS)],
  ["th", new Set(CELLS)],
  ["tr", new Set([...CELLS, "tr"])],
  ...ROW_GROUPS.map((group): [string, Set<string>] => [
    group,
    new Set([...CELLS, "tr", ...ROW_GROUPS]),
  ]),
]);
// Elements that start a table of their own; nothing outside them is ended from inside.
const TABLE_SCOPES = new Set(["table", "template"]);
const TABLE_PARTS = new Set([...CELLS, "tr", ...ROW_GROUPS, ...TABLE_SCOPES]);

// Searched from the top, so the parts of the current cell are found in a step or two.
const innermostTablePart = (stack: OpenElement[], from = stack.length - 1): number => {
  const element = stack[from];
  if (element === undefined) return -1;
  if (!element.ended && TABLE_PARTS.has(element.name)) return from;
  return innermostTablePart(stack, from - 1);
};

const endFrom = (stack: OpenElement[], index: number, handlers: TreeHandlers): void => {
  stack
    .slice(index)
    .reverse()
    .filter((element) => !element.ended)
    .forEach((element) => {
      element.ended = true;
      handlers.onClose(element.name, true);
    });
};

const isOpen = (element: OpenElement | undefined): boolean =>
  element !== undefined && !element.ended;

// Outside a table a browser ignores table tags, so nothing is ended there.
const isInTable = (stack: OpenElement[], index: number): boolean => {
  const scope = stack
    .slice(0, index)
    .reduce<OpenElement | undefined>(
      (nearest, element) => (isOpen(element) && TABLE_SCOPES.has(element.name) ? element : nearest),
      undefined,
    );
  return scope?.name === "table";
};

// Only a cell holds other elements; anything else open above a row or a group was placed there
// by the parser, and a browser moves it out of the table rather than ending it.
const holdsNothingOpen = (stack: OpenElement[], index: number): boolean =>
  !stack.slice(index + 1).some(isOpen);

const endsHere = (stack: OpenElement[], index: number, ends: Set<string>): boolean => {
  const part = stack[index];
  if (part === undefined || !ends.has(part.name) || !isInTable(stack, index)) return false;
  return CELLS.includes(part.name) || holdsNothingOpen(stack, index);
};

// A row ends the open cell and then its row, so this repeats until the next part stays open.
const endOmitted = (stack: OpenElement[], name: string, handlers: TreeHandlers): void => {
  const ends = ENDED_BY.get(name);
  if (ends === undefined) return;
  const index = innermostTablePart(stack);
  if (!endsHere(stack, index, ends)) return;
  endFrom(stack, index, handlers);
  endOmitted(stack, name, handlers);
};

// Parses HTML and reports elements as a browser nests table cells, rows and row groups.
export const parseHtml = (html: string, handlers: TreeHandlers): void => {
  const stack: OpenElement[] = [];
  const parser = new Parser(
    {
      onopentag: (name, attributes) => {
        endOmitted(stack, name, handlers);
        stack.push({ name, ended: false });
        handlers.onOpen(name, attributes);
      },
      onclosetag: (name, isImplied) => {
        const element = stack.pop();
        if (element !== undefined && !element.ended) handlers.onClose(name, isImplied);
      },
      ontext: (text) => handlers.onText(text),
    },
    { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true },
  );
  parser.end(html);
};
