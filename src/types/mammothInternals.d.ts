// mammoth publishes no types for these; the results are checked at runtime before use.
declare module "mammoth/lib/zipfile.js" {
  export function openArrayBuffer(buffer: Uint8Array): Promise<unknown>;
  export function splitPath(path: string): { dirname: string; basename: string };
  export function joinPath(...paths: string[]): string;
}

declare module "mammoth/lib/docx/docx-reader.js" {
  export function _findPartPaths(docxFile: unknown): Promise<unknown>;
}

declare module "mammoth/lib/xml/reader.js" {
  export function readString(xml: string, namespaceMap: Record<string, string>): Promise<unknown>;
}

declare module "mammoth/lib/xml/xmldom.js" {
  export function parseFromString(xml: string): unknown;
}
