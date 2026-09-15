/**
 * Rückholweg ohne Nest (1830) — was eine Blase sagt, deren Bytes hier fehlen,
 * und wie sie sie holt.
 *
 * Zwei Quellen, zwei Fragen: der Halter-Topf (`media-holders.ts`) sagt, WELCHES
 * eigene Gerät die Bytes meldet; der Byte-Transport (`nest-byte-transport.ts`)
 * sagt, ob es GERADE erreichbar ist, und holt sie. Eingetragene Nest-Adressen
 * spielen hier keine Rolle — ein Chat-Anhang lag nie auf einem Nest.
 *
 * P16: „Original laden" gibt es nur, wenn ein Gerät, das die Bytes meldet, jetzt
 * erreichbar ist. Sonst sagt die Stelle, woran es liegt und welches Gerät sie
 * hätte (P14) — der Mensch kann es auflösen, indem er das Gerät einschaltet.
 */

import { isTauri } from "@/app/lib/tauri-bridge";
import { getAccountRoster } from "@/app/lib/account-devices";
import { mediaHoldersOf } from "@/app/lib/media-holders";
import { getNestByteTransport } from "@/app/lib/nest/nest-byte-transport";
import { storeRetrievedChatMedia, isChatMediaAbsent, type ChatMediaOrigin } from "@/app/lib/chat-media";

/** Ein eigenes Gerät, das die Bytes meldet; `name` null, wenn es keinen Namen trägt. */
export interface MediaHolderDevice {
  deviceId: string;
  name: string | null;
}

export type MissingMediaState =
  /** Ein meldendes Gerät ist gerade erreichbar — „Original laden" geht. */
  | { kind: "reachable"; holder: MediaHolderDevice }
  /** Geräte melden die Bytes, keines ist gerade erreichbar. */
  | { kind: "unreachable"; holders: MediaHolderDevice[] }
  /** Geräte melden die Bytes, aber holen geht nur in der App (Browser). */
  | { kind: "app-only"; holders: MediaHolderDevice[] }
  /** Kein eigenes Gerät meldet die Bytes. */
  | { kind: "none" };

function deviceOf(deviceId: string): MediaHolderDevice {
  const entry = getAccountRoster().find((d) => d.deviceId === deviceId);
  const name = entry?.name?.trim();
  return { deviceId, name: name || null };
}

/** Wie steht es um die Bytes von `mediaId` — aus Sicht dieses Geräts, jetzt. */
export function missingMediaState(mediaId: string): MissingMediaState {
  const holders = mediaHoldersOf(mediaId);
  if (!holders.length) return { kind: "none" };
  // Browser-Grenze (577k): der Byte-Transport läuft nur in der App.
  if (!isTauri()) return { kind: "app-only", holders: holders.map(deviceOf) };
  const transport = getNestByteTransport();
  const reachable = transport.isRunning() ? transport.reachableHolders(holders) : [];
  if (reachable.length) return { kind: "reachable", holder: deviceOf(reachable[0]) };
  return { kind: "unreachable", holders: holders.map(deviceOf) };
}

/**
 * Holt die Bytes von einem eigenen Gerät und legt sie unter DERSELBEN Id im
 * Chat-Speicher ab. `true` = liegen jetzt hier. Liegt zur Id schon etwas
 * (inzwischen angekommen, oder ein Spiegelbild), wird nichts überschrieben.
 */
export async function retrieveChatMedia(args: {
  mediaId: string;
  type?: string;
  origin: ChatMediaOrigin;
}): Promise<boolean> {
  if (!(await isChatMediaAbsent(args.mediaId))) return true;
  const got = await getNestByteTransport().fetchChatMedia(args.mediaId);
  if (!got) return false;
  // Zweite Prüfung: während des Holens kann die Datei auf anderem Weg
  // angekommen sein (Nachsenden, Spiegel) — dann bleibt, was da ist.
  if (!(await isChatMediaAbsent(args.mediaId))) return true;
  try {
    await storeRetrievedChatMedia({
      id: args.mediaId, type: args.type, mime: got.mime, origin: args.origin, bytes: got.bytes,
    });
    return true;
  } catch {
    return false; // z.B. Speicher voll — die Blase sagt es, nichts ist abgelegt
  }
}
