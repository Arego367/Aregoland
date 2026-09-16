/**
 * Rückholweg ohne Nest (1830) — was eine Stelle sagt, deren Bytes hier fehlen,
 * und wie sie sie holt. Gilt für Chat-Anhänge und für die Anhänge an
 * Kreis-Einträgen und Freigabe-Aufgaben (`group-attachments.ts`, 1759): ein
 * Halter-Topf, eine Anfrage, zwei Ablagen.
 *
 * Zwei Quellen, zwei Fragen: der Halter-Topf (`media-holders.ts`) sagt, WELCHES
 * eigene Gerät die Bytes meldet; der Byte-Transport (`nest-byte-transport.ts`)
 * sagt, ob es GERADE erreichbar ist, und holt sie. Eingetragene Nest-Adressen
 * spielen hier keine Rolle — ein Chat-Anhang lag nie auf einem Nest.
 *
 * P16: „Original laden" gibt es nur, wenn ein Gerät, das die Bytes meldet, jetzt
 * erreichbar ist. Sonst sagt die Stelle, woran es liegt und welches Gerät sie
 * hätte (P14) — der Mensch kann es auflösen, indem er das Gerät einschaltet.
 *
 * Und meldet NIEMAND, ist das noch kein Nein (1830f): der Topf ist ein Hinweis,
 * der Beleg ist die Antwort — ein Gerät mit älterer App-Fassung hält die Bytes,
 * ohne sie zu melden, und während des Ausrollens ist das der Normalfall. Ist
 * dann gerade ein eigenes Gerät erreichbar, gibt es den Such-Knopf: er
 * verspricht nicht die Datei, sondern eine Runde Fragen — und die findet
 * wirklich statt.
 */

import { isTauri } from "@/app/lib/tauri-bridge";
import { loadIdentity } from "@/app/auth/identity";
import { getAccountRoster } from "@/app/lib/account-devices";
import { mediaHoldersOf } from "@/app/lib/media-holders";
import { getNestByteTransport } from "@/app/lib/nest/nest-byte-transport";
import { storeRetrievedChatMedia, isChatMediaAbsent, type ChatMediaOrigin } from "@/app/lib/chat-media";
import { hasAttachment, putAttachment, type AttachmentBlob } from "@/app/lib/group-attachments";
import { bytesToBase64 } from "@/app/lib/nest/nest-byte-crypto";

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
  /**
   * Holen geht nur in der App (Browser). `holders` nennt die meldenden Geräte —
   * leer heißt: keines meldet, und ob doch eines sie hat, kann nur die App
   * nachsehen.
   */
  | { kind: "app-only"; holders: MediaHolderDevice[] }
  /** Keines meldet, aber ein eigenes Gerät ist erreichbar — eine Runde fragen. */
  | { kind: "ask" }
  /** Keines meldet und keines ist erreichbar; das Konto hat weitere Geräte. */
  | { kind: "others-offline" }
  /** Das Konto hat nur dieses Gerät — die Datei liegt wirklich nirgends. */
  | { kind: "none" };

function deviceOf(deviceId: string): MediaHolderDevice {
  const entry = getAccountRoster().find((d) => d.deviceId === deviceId);
  const name = entry?.name?.trim();
  return { deviceId, name: name || null };
}

/** Hat das Konto überhaupt ein zweites Gerät? Erst „nein" macht ein Ende wahr. */
function hasOtherAccountDevices(): boolean {
  const me = loadIdentity()?.deviceId;
  return getAccountRoster().some((d) => d.deviceId !== me);
}

/** Wie steht es um die Bytes von `mediaId` — aus Sicht dieses Geräts, jetzt. */
export function missingMediaState(mediaId: string): MissingMediaState {
  const holders = mediaHoldersOf(mediaId);
  // Browser-Grenze (577k): der Byte-Transport läuft nur in der App. Erreichbar
  // ist hier nichts messbar, darum sagt die Stelle nur, was sie weiß.
  if (!isTauri()) {
    if (holders.length) return { kind: "app-only", holders: holders.map(deviceOf) };
    return hasOtherAccountDevices() ? { kind: "app-only", holders: [] } : { kind: "none" };
  }
  const transport = getNestByteTransport();
  const running = transport.isRunning();
  if (holders.length) {
    const reachable = running ? transport.reachableHolders(holders) : [];
    if (reachable.length) return { kind: "reachable", holder: deviceOf(reachable[0]) };
    return { kind: "unreachable", holders: holders.map(deviceOf) };
  }
  // Niemand meldet. Das ist ein Hinweis, kein Beleg — erreichbare Geräte lassen
  // sich fragen (1830f), und erst ohne jedes andere Gerät ist hier Schluss.
  if (running && transport.hasReachableOwnDevice()) return { kind: "ask" };
  return hasOtherAccountDevices() ? { kind: "others-offline" } : { kind: "none" };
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
  const got = await getNestByteTransport().fetchHeldMedia(args.mediaId);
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

/**
 * Holt die Bytes eines Anhangs (Kreis-Eintrag, Freigabe-Aufgabe) von einem
 * eigenen Gerät und legt sie unter DERSELBEN Id im Anhang-Speicher ab. `true` =
 * liegen jetzt hier.
 *
 * Wohin der Anhang gehört (`groupId`, `scope`), sagt der Aufrufer — die Stelle,
 * die den Eintrag gerade zeigt, kennt ihn. Nichts davon kommt vom liefernden
 * Gerät, und es wird auch nicht noch einmal gegen den Container geprüft: wer
 * fragt, hat den Eintrag schon (1759g — sonst hinge die Antwort am selben
 * Riegel wie das erste Fächern).
 */
export async function retrieveAttachment(args: {
  attachmentId: string;
  groupId: string;
  scope?: AttachmentBlob["scope"];
}): Promise<boolean> {
  if (await hasAttachment(args.attachmentId)) return true;
  const got = await getNestByteTransport().fetchHeldMedia(args.attachmentId);
  if (!got) return false;
  // Während des Holens kann er auf dem Mitglieder-Weg angekommen sein.
  if (await hasAttachment(args.attachmentId)) return true;
  return putAttachment(args.attachmentId, {
    dataUrl: `data:${got.mime};base64,${bytesToBase64(got.bytes)}`,
    mime: got.mime,
    groupId: args.groupId,
    ...(args.scope ? { scope: args.scope } : {}),
  });
}
