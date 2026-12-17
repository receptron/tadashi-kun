import { MAIN_NAMESPACES, walkXmlTree, xmlName } from "./wordXmlTree.js";

export const mainValue = (attributes: Record<string, string>, local: string): string | undefined =>
  Object.entries(attributes).find(([key]) => {
    const name = xmlName(key);
    return name.local === local && MAIN_NAMESPACES.has(name.namespace);
  })?.[1];

// The table styles a Word styles part defines, named or not; Word joins touching tables by these.
export const definedTableStyles = (part: unknown): string[] => {
  const found: string[] = [];
  walkXmlTree(part, {
    onOpen: (name, attributes) => {
      if (!MAIN_NAMESPACES.has(name.namespace) || name.local !== "style") return;
      const id = mainValue(attributes, "styleId");
      if (mainValue(attributes, "type") === "table" && id !== undefined) found.push(id);
    },
    onClose: () => undefined,
    onText: () => undefined,
  });
  return found;
};
