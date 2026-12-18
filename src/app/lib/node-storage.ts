/**
 * 5527g — A NODE'S HOUSE STORAGE FROM THE APP (card 6.73 „The house storage
 * from the app", designer order 5527p point 6).
 *
 * Read and set over the house line, straight to the node — never through our
 * server (`daemon/node-storage-settings.js`):
 *   `node_storage_ask` → `node_storage` (the secret only as `secretSet`),
 *   `node_storage_set` → `node_storage_result` (`moving`: the node moves the
 *   house's data into the new storage at its restart).
 * Only the founder's and his admins' devices are answered (`not_allowed`
 * otherwise). The line reaches one main node of the house; a page for another
 * node answers `wrong_node` without asking.
 */
import { houseLineNode, onHouseLineFrame, onHouseLineOpen, sendOnHouseLine } from "@/app/lib/house-line";

export interface NodeStorage {
  endpoint: string;
  bucket: string;
  accessKey: string;
  region: string;
  /** A secret key is set on the node (it is never sent back). */
  secretSet: boolean;
  /** The last move into a new storage failed; the old one stays in use. */
  moveFailed: boolean;
}

export type NodeStorageError = "no_line" | "wrong_node" | "not_allowed" | "unreachable" | "invalid" | "busy" | "not_saved" | "no_answer";

/** The node tries the new storage (up to 30 s) before it answers a set. */
const SET_WAIT_MS = 45_000;
const ASK_WAIT_MS = 15_000;

function reqId(): string {
  const b = crypto.getRandomValues(new Uint8Array(9));
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

function exchange(spaceId: string, nodeId: string, frame: Record<string, unknown>, answerType: string, waitMs: number): Promise<Record<string, unknown>> {
  if (houseLineNode(spaceId) !== nodeId) {
    return Promise.reject(houseLineNode(spaceId) ? "wrong_node" : "no_line");
  }
  const id = reqId();
  return new Promise((resolve, reject) => {
    let stop: () => void = () => {};
    const timer = setTimeout(() => { stop(); reject("no_answer"); }, waitMs);
    stop = onHouseLineFrame((lineSpace, f) => {
      if (lineSpace !== spaceId || f.type !== answerType || f.reqId !== id) return;
      clearTimeout(timer);
      stop();
      resolve(f as Record<string, unknown>);
    });
    if (!sendOnHouseLine(spaceId, { ...frame, spaceId, nodeId, reqId: id })) {
      clearTimeout(timer);
      stop();
      reject("no_line");
    }
  });
}

const ERRORS: readonly NodeStorageError[] = ["wrong_node", "not_allowed", "unreachable", "invalid", "busy", "not_saved"];
const errorOf = (f: Record<string, unknown>): NodeStorageError =>
  (ERRORS as readonly string[]).includes(String(f.error)) ? (f.error as NodeStorageError) : "not_saved";
const text = (v: unknown): string => (typeof v === "string" ? v : "");

/** The node's storage as it uses it now. Rejects with a {@link NodeStorageError}. */
export async function readNodeStorage(spaceId: string, nodeId: string): Promise<NodeStorage> {
  const f = await exchange(spaceId, nodeId, { type: "node_storage_ask" }, "node_storage", ASK_WAIT_MS);
  if (f.ok !== true) throw errorOf(f);
  return {
    endpoint: text(f.endpoint), bucket: text(f.bucket), accessKey: text(f.accessKey), region: text(f.region),
    secretSet: f.secretSet === true, moveFailed: !!f.moveFailed,
  };
}

/**
 * Sets the node's storage; an empty `secretKey` keeps the one set. Resolves
 * with `moving` (the node moves the house's data at its restart). Rejects
 * with a {@link NodeStorageError}.
 */
export async function saveNodeStorage(spaceId: string, nodeId: string, s: { endpoint: string; bucket: string; accessKey: string; secretKey: string; region: string }): Promise<{ moving: boolean }> {
  const f = await exchange(spaceId, nodeId, {
    type: "node_storage_set",
    endpoint: s.endpoint.trim(), bucket: s.bucket.trim(), accessKey: s.accessKey.trim(), secretKey: s.secretKey, region: s.region.trim(),
  }, "node_storage_result", SET_WAIT_MS);
  if (f.ok !== true) throw errorOf(f);
  return { moving: f.moving === true };
}

/**
 * 5527ae: after a set with `moving`, the node restarts and moves the house's
 * data before its line opens again. Resolves once the line is back and the
 * node answered: `moved` true, or false when the move failed (the old storage
 * stays). `cancelled()` ends the wait (the page was left).
 */
export function waitForNodeMove(spaceId: string, nodeId: string, cancelled: () => boolean): Promise<boolean | null> {
  return new Promise((resolve) => {
    const stop = onHouseLineOpen((lineSpace) => {
      if (lineSpace !== spaceId) return;
      if (cancelled()) { stop(); resolve(null); return; }
      readNodeStorage(spaceId, nodeId).then((st) => { stop(); resolve(!st.moveFailed); }).catch(() => { /* the next opening asks again */ });
    });
  });
}
