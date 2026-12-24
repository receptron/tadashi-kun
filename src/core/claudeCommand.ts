import type { CommandFailure } from "./commandFailure.js";

// The claude command's arguments; the answer's format goes in --json-schema when it is given.
export const claudeArgs = (model: string | null, jsonSchema: string | null): string[] => [
  "-p",
  "--output-format",
  "json",
  ...(jsonSchema === null ? [] : ["--json-schema", jsonSchema]),
  ...(model === null ? [] : ["--model", model]),
];

// The rejected token itself must be --json-schema: "unrecognized argument 'x' in --json-schema" is a
// refused value, and "--json-schema-file" another option.
const UNKNOWN_JSON_SCHEMA =
  /(unknown|unrecognized) (option|argument)[:\s]*['"`]?--json-schema(?![\w-])/iu;

// Only a claude that does not know the option is asked again without it; a schema it refused is not.
export const rejectsJsonSchemaOption = (failure: CommandFailure): boolean =>
  failure.kind === "exit" && UNKNOWN_JSON_SCHEMA.test(failure.stderr);
