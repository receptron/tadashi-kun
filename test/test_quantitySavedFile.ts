import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { parseSavedJson } from "../src/core/savedJson.js";
import { runCli } from "./cliRun.js";
import { examplePath, loadExample } from "./helpers.js";
import { compared, comparedFormalization } from "./quantityHelpers.js";

const NAME = "出張規程-修正版";
const FRACTION = "5.9999999999999999";
const RAW = "@@RAW@@";
const DEEP = 20000;

const savedObject = (): Record<string, unknown> => {
  const saved: unknown = JSON.parse(readFileSync(examplePath(`${NAME}.tadashi.json`), "utf8"));
  assert.ok(typeof saved === "object" && saved !== null);
  return { ...saved };
};

// The bundled formula with one compared predicate whose value is written as given.
const comparedFormula = (value: string): string => {
  const formula = loadExample(`${NAME}.tadashi.json`);
  const extra = comparedFormalization([], [compared("Over", ">", 0)], []);
  const text = JSON.stringify({
    ...formula,
    predicates: [...formula.predicates, ...extra.predicates],
    quantities: extra.quantities,
  });
  return text.replace('"value":0', `"value":${value}`);
};

const savedText = (fields: Record<string, string>): string => {
  const placed = Object.fromEntries(Object.keys(fields).map((key) => [key, `${RAW}${key}`]));
  const text = JSON.stringify({ ...savedObject(), ...placed }, null, 2);
  return Object.entries(fields).reduce(
    (written, [key, raw]) => written.replace(`"${RAW}${key}"`, raw),
    text,
  );
};

const verify = (text: string | null) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-saved-"));
  try {
    const source = path.join(dir, `${NAME}.txt`);
    const stateFile = path.join(dir, `${NAME}.tadashi.json`);
    copyFileSync(examplePath(`${NAME}.txt`), source);
    if (text === null) copyFileSync(examplePath(`${NAME}.tadashi.json`), stateFile);
    else writeFileSync(stateFile, text);
    return runCli("verify", source, "--no-lean");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

describe("only the formulas' compared values are judged by their text", () => {
  it("a broken saved permissions block is set aside as before", () => {
    const control = verify(null);
    assert.equal(control.status, 0, control.stderr);
    const fractional = `{"predicates":[{"id":"P","comparison":{"quantity":"X","operator":"=","value":${FRACTION}}}]}`;
    const deep = `${"[".repeat(DEEP)}${"]".repeat(DEEP)}`;
    [fractional, deep].forEach((permissions) => {
      const result = verify(savedText({ permissions }));
      assert.equal(result.status, control.status, result.stderr);
      assert.doesNotMatch(result.stderr, /整数ではありません|Maximum call stack/);
    });
  });

  it("a rounded fraction in the formula stops the check", () => {
    assert.equal(verify(savedText({ formalization: comparedFormula("6") })).status, 0);
    const result = verify(savedText({ formalization: comparedFormula(FRACTION) }));
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /「5.9999999999999999」は整数ではありません/);
  });

  it("a rounded fraction in a formula half made stops the check too", () => {
    const formalizing = (value: string) =>
      `{"formalization":${comparedFormula(value)},"sectionsDone":1,"sectionCount":2}`;
    assert.doesNotThrow(() => parseSavedJson(savedText({ formalizing: formalizing("6") })));
    const text = savedText({ formalizing: formalizing(FRACTION) });
    assert.throws(() => parseSavedJson(text), /整数ではありません/);
    const result = verify(text);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /「5.9999999999999999」は整数ではありません/);
  });

  it("the last of a repeated key is the one judged, as JSON.parse keeps it", () => {
    const formula = comparedFormula("6");
    const twice = `{"formalization":${comparedFormula(FRACTION)},"formalization":${formula}}`;
    assert.doesNotThrow(() => parseSavedJson(twice));
    const reversed = `{"formalization":${formula},"formalization":${comparedFormula(FRACTION)}}`;
    assert.throws(() => parseSavedJson(reversed), /整数ではありません/);
  });
});

describe("the token pass behind the compared values", () => {
  it("reads an escaped key as JSON.parse does", () => {
    const escaped = comparedFormula(FRACTION).replace('"value":', '"val\\u0075e":');
    assert.match(escaped, /val\\u0075e/);
    assert.throws(
      () => parseSavedJson(savedText({ formalization: escaped })),
      /整数ではありません/,
    );
  });

  it("walks deep saved permissions beside a compared formula without running out of stack", () => {
    const deep = `${"[".repeat(DEEP)}${"]".repeat(DEEP)}`;
    const exact = verify(savedText({ formalization: comparedFormula("6"), permissions: deep }));
    assert.equal(exact.status, 0, exact.stderr);
    const fraction = savedText({ formalization: comparedFormula(FRACTION), permissions: deep });
    assert.throws(() => parseSavedJson(fraction), /整数ではありません/);
  });
});
