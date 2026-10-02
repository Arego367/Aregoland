/**
 * Why this device could not look into its own media storage (0.1.69, „Wenn das
 * Gerät nicht nachsehen konnte"). Three reasons the device actually knows, and
 * they do not merge:
 *
 *  - `held`   — another window holds the storage (`onblocked` on open; the
 *               stores reject with `<store>_db_blocked`).
 *  - `denied` — the browser grants no storage: `indexedDB` is missing (the
 *               stores reject with `<store>_db_missing`) or opening throws a
 *               `SecurityError`.
 *  - `failed` — anything else while opening or reading. No cause is guessed
 *               into the other two (P16).
 */
export type StorageReadFailure = "held" | "denied" | "failed";

export function classifyStorageReadError(error: unknown): StorageReadFailure {
  const name = (error as { name?: unknown })?.name;
  const message = (error as { message?: unknown })?.message;
  if (typeof message === "string" && message.endsWith("_db_blocked")) return "held";
  if (typeof message === "string" && message.endsWith("_db_missing")) return "denied";
  if (name === "SecurityError") return "denied";
  return "failed";
}

/** The outcome of one read: what lies here (`null` = checked, not here), or why it could not be checked. */
export type StorageRead<T> = { value: T | null; failure: null } | { value: null; failure: StorageReadFailure };

export async function readStorage<T>(read: () => Promise<T | null>): Promise<StorageRead<T>> {
  try {
    return { value: (await read()) ?? null, failure: null };
  } catch (error) {
    return { value: null, failure: classifyStorageReadError(error) };
  }
}
