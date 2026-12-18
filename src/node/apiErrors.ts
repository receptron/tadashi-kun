import Anthropic from "@anthropic-ai/sdk";
import type { ApiFailure, ApiFailureKind } from "../core/apiFailure.js";

const FIRST_SERVER_STATUS = 500;
// The SDK's structured-output parser words its failure this way; any other SDK error stays unknown.
const PARSE_FAILURE_PREFIX = "Failed to parse structured output";

const statusOf = (error: unknown): number | null =>
  error instanceof Anthropic.APIError && typeof error.status === "number" ? error.status : null;

const kindOfStatus = (error: Error, status: number | null): ApiFailureKind => {
  if (error instanceof Anthropic.AuthenticationError) return "credentials";
  if (error instanceof Anthropic.RateLimitError) return "rate-limit";
  if (error instanceof Anthropic.RequestTimeoutError) return "server";
  return status !== null && status >= FIRST_SERVER_STATUS ? "server" : "rejected";
};

const kindOf = (error: unknown): ApiFailureKind => {
  if (error instanceof Anthropic.APIConnectionError) return "connection";
  if (error instanceof Anthropic.APIError) return kindOfStatus(error, statusOf(error));
  if (error instanceof Anthropic.CredentialsError) return "credentials";
  const parsing =
    error instanceof Anthropic.AnthropicError && error.message.startsWith(PARSE_FAILURE_PREFIX);
  return parsing ? "unreadable-answer" : "unknown";
};

export const classifyApiError = (error: unknown): ApiFailure => ({
  kind: kindOf(error),
  status: statusOf(error),
  detail: error instanceof Error ? error.message : String(error),
});
