/**
 * Ungelesen-Markierung für Haus-Kanäle (873u).
 *
 * **Das Problem:** Der Haus-Chat hatte gar keine Ungelesen-Anzeige. Das Feld
 * `unreadCount` am Kanal wurde nur auf 0 gesetzt (beim Öffnen), nie erhöht — wer
 * ein Haus verließ und zurückkam, sah nicht, dass etwas gekommen war.
 *
 * **Warum nicht einfach mitzählen:** Die Chat-Verbindung eines Kanals besteht nur,
 * WÄHREND man ihn offen hat. Nachrichten fremder Kanäle erreichen das Gerät also
 * nie — man kann sie nicht zählen, solange man nicht hineinsieht.
 *
 * **Der Weg, der ohne Dauer-Verbindung funktioniert:** Beim Senden schreibt der
 * Absender `lastMessageTime` an den Kanal (siehe `sendSpaceChatMsg`), und dieser
 * Kanal-Stand reist über den normalen Haus-Abgleich zu allen Mitgliedern — auch
 * ohne Chat-Verbindung. Wir merken uns lokal, bis wann wir einen Kanal gelesen
 * haben, und vergleichen: ist `lastMessageTime` neuer, gibt es Neues.
 *
 * Ergebnis ist bewusst ein PUNKT („da ist Neues"), keine Zahl: Wie VIELE
 * Nachrichten es sind, weiß das Gerät ehrlich nicht, solange es sie nicht geholt
 * hat. Eine erfundene Zahl wäre schlechter als ein klarer Punkt.
 *
 * Rein lokal (localStorage), kein Server, kein Netz.
 */

import { writeLocal, localKey } from "@/app/lib/local-store";
const READ_KEY = localKey("aregoland_space_chat_read", {
  stays: "device",
  why: "Bis wann DIESES Gerät einen Haus-Kanal gelesen hat.",
});

type ReadMap = Record<string, string>; // channelId → ISO-Zeit des letzten Lesens

function loadReadMap(): ReadMap {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = JSON.parse(localStorage.getItem(READ_KEY) ?? "{}");
    return raw && typeof raw === "object" ? (raw as ReadMap) : {};
  } catch {
    return {};
  }
}

function saveReadMap(map: ReadMap): void {
  if (typeof localStorage === "undefined") return;
  writeLocal(READ_KEY, JSON.stringify(map));
}

/**
 * Kanal als gelesen markieren (beim Öffnen und beim Schließen). `upTo` ist die
 * Zeit der neuesten bekannten Nachricht; ohne Angabe „jetzt".
 *
 * Nur vorwärts: eine ältere Marke überschreibt eine neuere nicht (sonst käme ein
 * schon gelesener Kanal durch einen Nachzügler-Abgleich wieder als „neu" hoch).
 */
export function markChannelRead(channelId: string, upTo?: string): void {
  if (!channelId) return;
  const map = loadReadMap();
  const next = upTo && !Number.isNaN(Date.parse(upTo)) ? upTo : new Date().toISOString();
  const prev = map[channelId];
  if (prev && Date.parse(prev) >= Date.parse(next)) return;
  map[channelId] = next;
  saveReadMap(map);
}

/** Wann wurde dieser Kanal zuletzt gelesen? (ms, 0 = noch nie) */
export function channelReadAt(channelId: string): number {
  const raw = loadReadMap()[channelId];
  const ms = raw ? Date.parse(raw) : NaN;
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * Hat dieser Kanal Neues seit dem letzten Lesen? Vergleicht den mit-gesyncten
 * `lastMessageTime` gegen die lokale Lese-Marke.
 *
 * Ein noch nie geöffneter Kanal gilt NICHT automatisch als „neu" — sonst leuchtete
 * beim Beitritt jeder Bestands-Kanal auf. Stattdessen zählt er ab dem ersten
 * Abgleich: Ohne Lese-Marke wird die erste bekannte Kanal-Zeit als gelesen
 * angenommen (siehe `seedChannelRead`).
 */
export function channelHasUnseen(channel: { id: string; lastMessageTime?: string }): boolean {
  if (!channel?.id || !channel.lastMessageTime) return false;
  const last = Date.parse(channel.lastMessageTime);
  if (Number.isNaN(last)) return false;
  const read = channelReadAt(channel.id);
  if (read === 0) return false; // ungeseedet → erst seeden, dann vergleichen
  return last > read;
}

/**
 * Erst-Markierung für Kanäle, die noch keine Lese-Marke haben (frischer Beitritt,
 * erstes Sehen eines Kanals). Damit leuchtet nicht der gesamte Bestand auf; erst
 * was DANACH kommt, gilt als neu.
 */
export function seedChannelRead(channels: readonly { id: string; lastMessageTime?: string }[]): void {
  if (!channels?.length) return;
  const map = loadReadMap();
  let changed = false;
  for (const ch of channels) {
    if (!ch?.id || map[ch.id]) continue;
    map[ch.id] = ch.lastMessageTime && !Number.isNaN(Date.parse(ch.lastMessageTime))
      ? ch.lastMessageTime
      : new Date().toISOString();
    changed = true;
  }
  if (changed) saveReadMap(map);
}

/** Wie viele Kanäle eines Hauses haben Neues? (für den Punkt am Haus) */
export function countUnseenChannels(
  channels: readonly { id: string; lastMessageTime?: string }[] | undefined,
): number {
  if (!channels?.length) return 0;
  let n = 0;
  for (const ch of channels) if (channelHasUnseen(ch)) n += 1;
  return n;
}

/** Lese-Marken eines gelöschten Hauses/Kanals aufräumen. */
export function forgetChannelRead(channelIds: readonly string[]): void {
  if (!channelIds?.length) return;
  const map = loadReadMap();
  let changed = false;
  for (const id of channelIds) {
    if (map[id]) { delete map[id]; changed = true; }
  }
  if (changed) saveReadMap(map);
}
