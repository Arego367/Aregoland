/**
 * Kurzlebige Zufalls-Kennung für Anruf-Weckrufe (Deckblatt 905 Schritt A).
 *
 * PROBLEM: Der Anruf-Weckruf über den Google-Push (FCM) trug die Anruf-Raum-ID
 * im Klartext (`room` = `deriveRoomId(a, b)` = beide Arego-IDs, sortiert und mit
 * `:` verbunden). FCM-Datenfelder sind NICHT Ende-zu-Ende verschlüsselt — Google
 * las damit bei jedem Anruf-Weckruf mit, WER WEN anruft, mit eigenem Zeitstempel.
 * Der Web-Push-Weg ist davon nicht betroffen (RFC 8291 verschlüsselt die Nutzlast
 * für den Push-Dienst unlesbar) und trägt den Raum weiterhin im Klartext.
 *
 * LÖSUNG: Statt des Raums gehen zwei kurzlebige Zufallswerte über den Push:
 *   • `rn` — ein frischer Zufalls-Wert (Nonce), pro Push neu gewürfelt.
 *   • `rt` — `SHA-256(rn ‖ 0x00 ‖ room)`, auf 16 Byte gekürzt.
 * Der Vermittler sieht damit bei jedem Push ein anderes, für ihn bedeutungsloses
 * Paar — auch zwei Pushes desselben Anrufs (Klingeln und Rücknahme) sehen für ihn
 * unverwandt aus. Wer den Raum kennt, kann `rt` nachrechnen und so prüfen, ob ein
 * Kandidat passt; wer ihn nicht kennt, kann aus `rn`/`rt` nichts gewinnen (die
 * Arego-IDs sind Schlüssel-Fingerabdrücke, also nicht erratbar, und das frische
 * `rn` macht jede Vorberechnung wertlos).
 *
 * KEIN Server-Speicher (eiserne Regel): der Vermittler würfelt `rn` beim Senden,
 * rechnet `rt` aus und vergisst beides sofort — er muss sich nichts merken, weil
 * das Empfangsgerät die Kennung allein aus seinem eigenen Wissen auflöst.
 *
 * Gegenstück in der nativen Android-Hülle: `CallRoomToken.kt` (identisches
 * Verfahren, damit die Hülle den Raum schon vor dem Aufwachen der WebView
 * auflösen kann). Sender-Seite: `sendFcmCall` in `signaling-server/server.js`.
 */

const NONCE_BYTES = 12;
const TAG_BYTES = 16;

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Rechnet die Kennung für einen KONKRETEN Raum nach. Trennzeichen ist ein
 * Null-Byte, das in keiner Arego-ID und in keinem Nonce vorkommt — damit lässt
 * sich die Aufteilung zwischen Nonce und Raum nicht verschieben.
 */
export async function callRoomTag(nonce: string, room: string): Promise<string> {
  const data = new TextEncoder().encode(`${nonce}\u0000${room}`);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return toBase64Url(digest.subarray(0, TAG_BYTES));
}

/** Erzeugt eine frische Kennung für einen Raum (Sender-Seite, auch für Tests). */
/**
 * 3509p: the label a GROUP ring's room is blinded under. A group ring's push
 * carries `rt = SHA-256(rn ‖ 0x00 ‖ "group-ring" ‖ 0x00 ‖ room)` — the same
 * shape as any call push for the push provider (it learns no kind), but a
 * different tag for the receiver: a group-labelled tag never matches as a
 * plain one, so the same person's DIRECT call can never pass the wider group
 * gate (`groupRooms`, native-call-gate.ts). Reference vector (all four
 * implementations): nonce `Tk9OQ0UtMTIzNA`, room `aaaa1111:bbbb2222` →
 * `urI8iustFliQ1iczdcRXDw` (plain: `Y5wB74qehsHvnU5mbJ9UqQ`).
 */
export const GROUP_RING_LABEL = 'group-ring';

export function groupRingTag(nonce: string, room: string): Promise<string> {
  return callRoomTag(nonce, `${GROUP_RING_LABEL}\u0000${room}`);
}

/** 3509p: the room a group-labelled tag stands for, among `candidates`. */
export async function resolveGroupRingToken(
  nonce: string,
  tag: string,
  candidates: Iterable<string>,
): Promise<string | null> {
  if (!nonce || !tag) return null;
  for (const room of new Set(candidates)) {
    if (room && (await groupRingTag(nonce, room)) === tag) return room;
  }
  return null;
}

export async function blindCallRoom(room: string): Promise<{ rn: string; rt: string }> {
  const raw = new Uint8Array(NONCE_BYTES);
  crypto.getRandomValues(raw);
  const rn = toBase64Url(raw);
  return { rn, rt: await callRoomTag(rn, room) };
}

/**
 * Löst eine Kennung gegen die Räume auf, die dieses Gerät ohnehin kennt.
 * Gibt den passenden Raum zurück oder null, wenn keiner passt (dann gehört der
 * Weckruf zu niemandem, den wir kennen).
 */
export async function resolveCallRoomToken(
  nonce: string,
  tag: string,
  candidates: Iterable<string>,
): Promise<string | null> {
  if (!nonce || !tag) return null;
  const seen = new Set<string>();
  for (const room of candidates) {
    if (!room || seen.has(room)) continue;
    seen.add(room);
    if ((await callRoomTag(nonce, room)) === tag) return room;
  }
  return null;
}

/**
 * Anruf-Räume, an denen dieses Gerät gerade selbst beteiligt ist — die Kandidaten,
 * die aus der Kontaktliste allein NICHT hervorgehen (etwa ein über den
 * Verwalter-/Kind-Verbund aufgelöstes Gerät, das in keinem Kontakt steht).
 * Rein lokal und flüchtig: nur im Arbeitsspeicher, nichts wird gespeichert und
 * nichts verlässt das Gerät.
 *
 * Ohne diesen Merker verstummte der Wähl-Bildschirm des Anrufers bei einem
 * solchen Anruf nicht mehr, wenn der Angerufene ablehnt (`callreject`) — die
 * Kennung ließe sich dort gegen nichts auflösen.
 */
const CALL_ROOM_TTL_MS = 5 * 60_000;
const notedCallRooms = new Map<string, number>();

export function noteCallRoom(room: string): void {
  if (!room) return;
  notedCallRooms.set(room, Date.now());
}

export function recentCallRooms(): string[] {
  const cutoff = Date.now() - CALL_ROOM_TTL_MS;
  for (const [room, at] of notedCallRooms) {
    if (at < cutoff) notedCallRooms.delete(room);
  }
  return [...notedCallRooms.keys()];
}
