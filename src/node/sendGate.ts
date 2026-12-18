import type { GenerateJson } from "./llm.js";

export class SendDeclined extends Error {
  constructor() {
    super("言語モデルに送る前に止めました");
    this.name = "SendDeclined";
  }
}

// The per-section wrappers keep the original error as the cause, so the decline is found there.
export const isSendDeclined = (error: unknown): boolean =>
  error instanceof SendDeclined ||
  (error instanceof Error && error.cause !== undefined && isSendDeclined(error.cause));

// Asked at the first real request, so resuming saved work that needs no request never asks.
export const askedBeforeFirstSend = (
  generate: GenerateJson,
  consent: () => Promise<boolean>,
): GenerateJson => {
  const decision: { pending: Promise<boolean> | null } = { pending: null };
  return async (schema, prompt) => {
    decision.pending ??= consent();
    if (!(await decision.pending)) throw new SendDeclined();
    return generate(schema, prompt);
  };
};
