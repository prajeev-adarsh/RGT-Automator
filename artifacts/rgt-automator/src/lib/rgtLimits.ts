// Shared client-side limits that mirror what the API accepts for .rgt banks.
// Keeping these in sync with the server avoids sending payloads that would be
// rejected, and lets us warn the user up front instead of after a failed call.

/** Max decoded size of a single Registration Bank (matches the server parser). */
export const MAX_RGT_BYTES = 512 * 1024; // 512 KiB

/** Max number of banks that can be combined in one compose (matches `sources`). */
export const MAX_BANKS = 32;

/** Human-friendly byte size for messages, e.g. "512 KB" or "1.2 MB". */
export function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.round(n / 1024)} KB`;
}
