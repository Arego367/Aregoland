/**
 * Relay parcels whose deposit has not succeeded yet, across an app restart
 * (6826, card 4 4.132) — the store behind `relay-mailbox.ts`.
 *
 * WHY. The queue resends only over a standing line, and a failed deposit was
 * tried again from memory only. An app closed before the deposit got through
 * left the send with its sender, for exactly the recipient the relay mailbox
 * is there for: one without a Nest. A parcel is therefore written here BEFORE
 * its first request and deleted once the relay holds it (or refuses it for
 * good); what still lies here at the next start is laid then, when its message
 * still waits in the queue.
 *
 * AT REST. The parcel is the sealed one that goes to the relay (PWv1 to the
 * recipient device; this device cannot open it either). Together with what
 * names it — the device, the receipts, the mailbox — it is sealed once more
 * under the device's at-rest key (`media-at-rest.ts`). In the clear lie only
 * the blinded mailbox address and parcel id, the size and the time.
 *
 * A row that does not open is deleted. Nothing here is the only copy of
 * anything: the message itself waits in the delivery queue. So the hand-over
 * to a native app leaves this database out (`native/handover.ts`).
 */

import { openBlob, sealBlob } from "@/app/lib/media-at-rest";

const DB_NAME = "aregoland-relay-deposits";
const STORE = "parcels";

export interface HeldDeposit {
  /** `<box>|<parcel id>` — both blinded. */
  key: string;
  /** The identity that sent it: another profile on this device leaves it alone. */
  me: string;
  peerId: string;
  /** What the message's receipt clears in the queue. */
  receipts: string[];
  /** 7218: of a chat message — its ids, and what takes the parcel back from the relay. */
  msgIds?: string[];
  secret?: string;
  /** When it was first to be laid (ms). */
  at: number;
  sealed: Uint8Array;
}

interface Row { key: string; at: number; bytes: number; blob: Blob }

const aadOf = (key: string): string => `relay-deposit|${key}`;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE, { keyPath: "key" }); };
    req.onsuccess = () => {
      req.result.onclose = () => { if (dbPromise === opening) dbPromise = null; };
      // The account's deletion must not wait for this connection.
      req.result.onversionchange = () => { req.result.close(); if (dbPromise === opening) dbPromise = null; };
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
  dbPromise = opening;
  opening.catch(() => { if (dbPromise === opening) dbPromise = null; });
  return opening;
}

/** One transaction; `run` gives the request whose result is wanted. */
async function withStore<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = run(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("transaction aborted"));
  });
}

const rows = async (): Promise<Row[]> => ((await withStore<Row[]>("readonly", (s) => s.getAll())) ?? []).sort((a, b) => a.at - b.at);

/** Keeps one parcel; the oldest go when there are more than `max` or more than `maxBytes` together. */
export async function keepDeposit(d: HeldDeposit, max: number, maxBytes: number): Promise<void> {
  const meta = new TextEncoder().encode(JSON.stringify({ me: d.me, peerId: d.peerId, receipts: d.receipts, msgIds: d.msgIds, secret: d.secret }));
  const head = new Uint8Array(4);
  new DataView(head.buffer).setUint32(0, meta.length);
  const blob = await sealBlob(new Blob([head, meta, d.sealed as BlobPart]), aadOf(d.key));
  const all = (await rows()).filter((r) => r.key !== d.key);
  const gone: string[] = [];
  let count = all.length + 1;
  let bytes = all.reduce((n, r) => n + r.bytes, d.sealed.length);
  for (const r of all) {
    if (count <= max && bytes <= maxBytes) break;
    gone.push(r.key);
    count--;
    bytes -= r.bytes;
  }
  await withStore("readwrite", (s) => {
    for (const k of gone) s.delete(k);
    s.put({ key: d.key, at: d.at, bytes: d.sealed.length, blob } satisfies Row);
  });
}

export async function dropDeposit(key: string): Promise<void> {
  await withStore("readwrite", (s) => { s.delete(key); });
}

/** What this identity still holds, oldest first; rows older than `keepMs` or that do not open are deleted. */
export async function heldDeposits(me: string, keepMs: number, now: number = Date.now()): Promise<HeldDeposit[]> {
  const out: HeldDeposit[] = [];
  for (const r of await rows()) {
    if (now - r.at >= keepMs) { await dropDeposit(r.key); continue; }
    try {
      const plain = new Uint8Array(await (await openBlob(r.blob, aadOf(r.key), "")).arrayBuffer());
      const len = new DataView(plain.buffer).getUint32(0);
      const meta = JSON.parse(new TextDecoder().decode(plain.subarray(4, 4 + len))) as { me: string; peerId: string; receipts: string[]; msgIds?: string[]; secret?: string };
      if (meta.me === me) out.push({ key: r.key, at: r.at, ...meta, sealed: plain.slice(4 + len) });
    } catch {
      await dropDeposit(r.key);
    }
  }
  return out;
}
