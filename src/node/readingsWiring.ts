import { MAX_READINGS, MIN_READINGS } from "../core/readingSplits.js";
import type { Io } from "./pipeline.js";
import { createReadings, type Readings } from "./readingsStep.js";

const READINGS_COMMANDS: readonly string[] = ["check", "formalize"];

const READINGS_ONLY_THERE =
  "--readings は check と formalize でだけ使えます（例: tadashi-kun check --readings 3 出張規程.txt）";

const READINGS_COUNT = `--readings には、一つ目を含めて式に直す回数を ${MIN_READINGS} から ${MAX_READINGS} までの数で指定してください（例: --readings 3）`;

const COUNT_PATTERN = /^[0-9]+$/;

// The count as given, or null when it is not a whole number in range.
export const readingsCount = (value: string): number | null => {
  if (!COUNT_PATTERN.test(value.trim())) return null;
  const count = Number(value.trim());
  return count >= MIN_READINGS && count <= MAX_READINGS ? count : null;
};

// Asked before any command runs, so no other command reads, sends or saves anything first.
export const readingsOptionProblem = (
  command: string | undefined,
  value: string | undefined,
): string | null => {
  if (value === undefined) return null;
  if (!READINGS_COMMANDS.includes(command ?? "")) return READINGS_ONLY_THERE;
  return readingsCount(value) === null ? READINGS_COUNT : null;
};

export type ReadingsRunOptions = { readings?: string | undefined; yes?: boolean | undefined };

// Nothing is added unless asked for, so an ordinary run reads, sends and saves exactly as before.
export const readingsFor = (values: ReadingsRunOptions, io: Io): { readings?: Readings } => {
  const count = values.readings === undefined ? null : readingsCount(values.readings);
  return count === null
    ? {}
    : { readings: createReadings({ io, count, yes: values.yes === true }) };
};
