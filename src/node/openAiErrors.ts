import OpenAI from "openai";
import type { ApiFailure, ApiFailureKind } from "../core/apiFailure.js";

const FIRST_SERVER_STATUS = 500;

const statusOf = (error: unknown): number | null =>
  error instanceof OpenAI.APIError && typeof error.status === "number" ? error.status : null;

const kindOfStatus = (error: Error, status: number | null): ApiFailureKind => {
  if (error instanceof OpenAI.AuthenticationError) return "credentials";
  if (error instanceof OpenAI.RateLimitError) return "rate-limit";
  return status !== null && status >= FIRST_SERVER_STATUS ? "server" : "rejected";
};

const kindOf = (error: unknown): ApiFailureKind => {
  if (error instanceof OpenAI.APIConnectionError) return "connection";
  if (error instanceof OpenAI.APIError) return kindOfStatus(error, statusOf(error));
  return "unknown";
};

export const classifyOpenAiError = (error: unknown): ApiFailure => ({
  kind: kindOf(error),
  status: statusOf(error),
  detail: error instanceof Error ? error.message : String(error),
});
