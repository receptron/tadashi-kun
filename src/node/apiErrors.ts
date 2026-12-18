import Anthropic from "@anthropic-ai/sdk";
import type { ApiFailure, ApiFailureKind } from "../core/apiFailure.js";

const FIRST_SERVER_STATUS = 500;
const TOO_LONG = /too long|too large/i;

const statusOf = (error: unknown): number | null =>
  error instanceof Anthropic.APIError && typeof error.status === "number" ? error.status : null;

const kindOfStatus = (error: Error, status: number | null): ApiFailureKind => {
  if (error instanceof Anthropic.AuthenticationError) return "auth";
  if (error instanceof Anthropic.PermissionDeniedError) return "auth";
  if (error instanceof Anthropic.RateLimitError) return "rate-limit";
  if (error instanceof Anthropic.NotFoundError) return "model-not-found";
  if (error instanceof Anthropic.ContentTooLargeError) return "too-large";
  if (error instanceof Anthropic.BadRequestError && TOO_LONG.test(error.message))
    return "too-large";
  if (error instanceof Anthropic.RequestTimeoutError) return "server";
  return status !== null && status >= FIRST_SERVER_STATUS ? "server" : "rejected";
};

// The SDK parses the answer before returning it, so its own non-API errors mean an unreadable answer.
const kindOf = (error: unknown): ApiFailureKind => {
  if (error instanceof Anthropic.APIConnectionError) return "connection";
  if (error instanceof Anthropic.APIError) return kindOfStatus(error, statusOf(error));
  if (error instanceof Anthropic.CredentialsError) return "no-credentials";
  return error instanceof Anthropic.AnthropicError ? "unreadable-answer" : "unknown";
};

export const classifyApiError = (error: unknown): ApiFailure => ({
  kind: kindOf(error),
  status: statusOf(error),
  detail: error instanceof Error ? error.message : String(error),
});
