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
import { defineValuePot, registerSyncedValue } from "@/app/lib/sync-engine";
import { localKey } from "@/app/lib/local-store";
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

/** Once in the start chain (BackgroundPiece, before initSyncEngine). */
export function initNestEndpointsSync(): void {
  if (wired) return;
  wired = true;
  registerSyncedValue({
    pot: POT_NEST_ENDPOINTS,
    atKey: SYNC_AT_KEY,
    read: () => {
      const list = getNestByteTransport().getEndpoints();
      return list.length ? list : null;
    },
    apply: (value) => {
      // Not yet while the cards module loads: the value comes again.
      if (!cardsReady()) { void whenCards(); return false; }
      const list = cleanEndpoints(value);
      if (list === null) return true; // not a list: nothing to take, nothing to retry
      return getNestByteTransport().applySyncedEndpoints(list);
    },
    changeEvents: [NEST_ENDPOINTS_CHANGED_EVENT],
    afterApply: () => {
      if (typeof window === "undefined") return;
      try { window.dispatchEvent(new Event(NEST_ENDPOINTS_SYNCED_EVENT)); } catch { /* SSR/tests */ }
    },
  });
}
