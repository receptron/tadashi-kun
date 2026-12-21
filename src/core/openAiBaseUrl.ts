export type OpenAiBaseUrl =
  { kind: "default" } | { kind: "given"; url: string } | { kind: "unreadable" };

const WEB_PROTOCOLS = ["http:", "https:"];

export const UNREADABLE_BASE_URL_MESSAGE =
  "OPENAI_BASE_URL を接続先の URL として使えません。http:// か https:// で始まり、利用者名やパスワードを含まない URL を指定するか、空にしてください";

// Decided once, for both what is sent and what doctor reports. A value that is set but is not a
// web address must stop the run: falling back to OpenAI would send the document somewhere the
// user did not choose. A "#…" is dropped, since the SDK would append its path after it.
export const readOpenAiBaseUrl = (env: Record<string, string | undefined>): OpenAiBaseUrl => {
  const value = (env.OPENAI_BASE_URL ?? "").trim();
  if (value.length === 0) return { kind: "default" };
  if (!URL.canParse(value)) return { kind: "unreadable" };
  const url = new URL(value);
  if (!WEB_PROTOCOLS.includes(url.protocol) || url.host.length === 0) return { kind: "unreadable" };
  // fetch refuses a URL with a user name or password before sending anything.
  if (url.username.length > 0 || url.password.length > 0) return { kind: "unreadable" };
  return { kind: "given", url: value.split("#")[0] };
};
