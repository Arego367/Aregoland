/**
 * The Nest's addresses travel to the account's other devices (4237t, CEO on
 * 4237s; card 10 10.61, 0.78). Before, `aregoland_nest_endpoints` was
 * `unserved`: a Nest added on the Linux PC never showed on the linked Windows
 * PC until its address was typed there too (P61 walk 4237r).
 *
 * One value pot at the sync engine (`nest_endpoints`, last write wins over the
 * whole list, E2E over the own-device channel, no server). The list is small
 * and changes rarely (add, remove, the Nest's device id learned), so the whole
 * list is the value; two devices adding two different Nests at the same moment
 * is the one case where the later list wins — the other address is added again
 * by hand.
 *
 * An EMPTY list counts as no value (`null`) until someone really removed the
 * last Nest (then the engine holds a stamp and the empty list travels): a
 * device that never had a Nest must not offer its `[]` and wipe a sister's
 * list that has no stamp yet (every list from before 4237t has none).
 */
import { defineValuePot, potTravels, registerSyncedValue, type SyncPot } from "@/app/lib/sync-engine";
import { syncBackfillOnce } from "@/app/lib/sync-backfill";
import { localKey, readLocal } from "@/app/lib/local-store";
import { logDiag } from "@/app/lib/diagnostics";
import { CoreCard, cardsReady, queryCard, whenCards } from "@/app/lib/core/app-core";
import {
  getNestByteTransport, NEST_ENDPOINTS_CHANGED_EVENT, NEST_ENDPOINTS_SYNCED_EVENT, type NestDeviceEndpoint,
} from "@/app/lib/nest/nest-byte-transport";

const POT_NEST_ENDPOINTS = defineValuePot("nest_endpoints");
const SYNC_AT_KEY = localKey("aregoland_nest_endpoints_at", {
  stays: "transport",
  why: "Änderungs-Stempel des Nest-Adressen-Topfs; die Adressen reisen, der Stempel ist Buchhaltung des Verteilers auf diesem Gerät.",
});

/** The protocol `new URL` reads from an entry's address — the platform's parse (null: none). */
function protocolOf(e: unknown): string | null {
  const url = e && typeof e === "object" ? (e as { url?: unknown }).url : undefined;
  if (typeof url !== "string") return null;
  try { return new URL(url).protocol; } catch { return null; }
}

/**
 * A list from another device, cleaned: http(s) addresses only, each once, a
 * device id if it is a string (card 10 part `nestCard`, 4459g). Asks the
 * cards module.
 */
export function cleanEndpoints(value: unknown): NestDeviceEndpoint[] | null {
  const protos = Array.isArray(value) ? value.map(protocolOf) : [];
  const text = queryCard<string | null>(CoreCard.Cloud, {
    nestCard: { q: "clean", value: value === undefined ? undefined : JSON.stringify(value), protos: JSON.stringify(protos) },
  });
  return text === null ? null : (JSON.parse(text) as NestDeviceEndpoint[]);
}

let wired = false;

/** The value pot's one entry, as the engine carries it (`sync-engine.ts`, VALUE_ID). */
interface EndpointsItem { id: "v"; value: NestDeviceEndpoint[]; updatedAt: string }
/** A list that never carried a change stamp: older than every stamped one. */
const NO_STAMP = "1970-01-01T00:00:00.000Z";

/**
 * 6264: a list stored before this pot existed (4237t, 3.11) has no row in the
 * engine's change history, so no delta ever carried it — a sister device
 * that was already linked never got it (Aras' PC had no Nest while his phone
 * had). Once per device the list is announced like a change, with its own
 * stamp or, without one, the oldest time: it fills a sister that has no list
 * stand at all and never beats a list a sister changed itself.
 */
function backfillEndpoints(triesLeft: number): void {
  const pot = POT_NEST_ENDPOINTS as unknown as SyncPot<EndpointsItem>;
  // The engine wires its value pots after this file; the marker must not be
  // spent on a pot it does not carry yet.
  if (!potTravels(pot)) {
    if (triesLeft > 0) setTimeout(() => backfillEndpoints(triesLeft - 1), 5_000);
    return;
  }
  syncBackfillOnce(pot, () => {
    const list = getNestByteTransport().getStoredEndpoints();
    if (!list.length) return [];
    const at = readLocal(SYNC_AT_KEY) || NO_STAMP;
    logDiag("sync", "nest addresses offered once", `n=${list.length} stamp=${at === NO_STAMP ? "none" : "own"}`);
    return [{ id: "v", value: list, updatedAt: at }];
  });
}

/** Once in the start chain (BackgroundPiece, before initSyncEngine). */
export function initNestEndpointsSync(): void {
  if (wired) return;
  wired = true;
  registerSyncedValue({
    pot: POT_NEST_ENDPOINTS,
    atKey: SYNC_AT_KEY,
    read: () => {
      const list = getNestByteTransport().getStoredEndpoints();
      return list.length ? list : null;
    },
    apply: (value) => {
      // Not yet while the cards module loads: the value comes again.
      if (!cardsReady()) { void whenCards(); return false; }
      const list = cleanEndpoints(value);
      if (list === null) return true; // not a list: nothing to take, nothing to retry
      const ok = getNestByteTransport().applySyncedEndpoints(list);
      logDiag("sync", "nest addresses taken", `n=${list.length} ok=${ok}`);
      return ok;
    },
    changeEvents: [NEST_ENDPOINTS_CHANGED_EVENT],
    afterApply: () => {
      if (typeof window === "undefined") return;
      try { window.dispatchEvent(new Event(NEST_ENDPOINTS_SYNCED_EVENT)); } catch { /* SSR/tests */ }
    },
  });
  // After the start chain (the engine is wired in the same tick, later).
  void whenCards().then(() => backfillEndpoints(6));
}
