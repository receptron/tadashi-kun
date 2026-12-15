const tryDecode = (bytes: Uint8Array, encoding: string): string | null => {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
};

// Files saved by older Japanese Windows tools are Shift_JIS; reading them as UTF-8 would
// silently turn every sentence into replacement characters.
export const decodeText = (bytes: Uint8Array): string | null =>
  tryDecode(bytes, "utf-8") ?? tryDecode(bytes, "shift_jis");
