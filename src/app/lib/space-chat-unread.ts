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

import { writeLocal, readLocal, localKey } from "@/app/lib/local-store";
const READ_KEY = localKey("aregoland_space_chat_read", {
  stays: "device",
  why: "Bis wann DIESES Gerät einen Haus-Kanal gelesen hat.",
});

/**
 * 1646bg: Ein Kanal, von dem dieses Gerät WEISS, dass ihm Beiträge fehlen.
 *
 * **Warum der Punkt allein nicht reichte** (gemessen, 1641u): Er hängt an der
 * Kanal-Zeit, und die wird von einer einzigen Live-Nachricht eingeholt. Das
 * Gerät hatte dann 1..200 und 601, die Kanal-Zeit stand auf 601, die Lese-Marke
 * ebenfalls — und die App meldete Ruhe, während 400 Beiträge fehlten. Der Punkt
 * beantwortete „ist etwas NEUER als meine Marke?", und darauf war die Antwort
 * ehrlich nein. Die Frage war die falsche.
 *
 * **Die richtige Frage ist „habe ich hier alles gesehen?"** — und für die ist
 * eine Lücke in der Mitte genauso ein Nein wie etwas Neues obendrauf. Für den
 * Menschen ist beides dasselbe: da ist etwas, das er nicht gesehen hat.
 *
 * Der Merker steht NICHT auf einer Vermutung: er wird gesetzt, wenn ein Mitglied
 * es gesagt hat (`more` am Nachhol-Rahmen, `computeGapAnswer` in gossip.ts), und
 * fällt, wenn ein Mitglied das Gegenteil sagt. Ohne Auskunft bleibt er stehen,
 * wie er steht — eine Lücke, von der niemand mehr erzählt, ist nicht weg.
 *
 * Er überlebt den Neustart, weil die Lücke ihn auch überlebt.
 */
const GAP_KEY = localKey("aregoland_space_chat_gap", {
  stays: "device",
  why: "In welchem Haus-Kanal DIESES Gerät weiß, dass ihm Beiträge fehlen.",
});

type ReadMap = Record<string, string>; // channelId → ISO-Zeit des letzten Lesens

/**
 * How far into the future a time may lie before it counts as untrustworthy.
 * Message times come from the author's clock (and are free to set for a
 * modified client): a read mark at a far-future time would silence the dot of
 * the channel for good, every later message being "older" than the mark.
 * Ten minutes absorb ordinary clock drift between devices.
 */
const MAX_FUTURE_SKEW_MS = 10 * 60 * 1000;

/** A parsed time clamped to "now + skew" — `NaN` stays `NaN`. */
function clampToNow(ms: number, now: number = Date.now()): number {
  return Number.isNaN(ms) ? ms : Math.min(ms, now + MAX_FUTURE_SKEW_MS);
}

function loadReadMap(): ReadMap {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = JSON.parse(readLocal(READ_KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as ReadMap) : {};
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
  const now = Date.now();
  const parsed = upTo ? Date.parse(upTo) : NaN;
  // Never further ahead than "now + skew" (see MAX_FUTURE_SKEW_MS).
  const nextMs = Number.isNaN(parsed) ? now : clampToNow(parsed, now);
  const next = new Date(nextMs).toISOString();
  const prev = map[channelId];
  const prevMs = prev ? Date.parse(prev) : NaN;
  // A stored mark beyond the allowed future (written before this clamp) is
  // not a "newer" mark — it is overwritten, not kept.
  if (!Number.isNaN(prevMs) && prevMs <= now + MAX_FUTURE_SKEW_MS && prevMs >= nextMs) return;
  map[channelId] = next;
  saveReadMap(map);
}

/** Wann wurde dieser Kanal zuletzt gelesen? (ms, 0 = noch nie) */
export function channelReadAt(channelId: string): number {
  const raw = loadReadMap()[channelId];
  const ms = clampToNow(raw ? Date.parse(raw) : NaN);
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
  if (!channel?.id) return false;
  // 1646bg: Eine bekannte Lücke ist ein Nein auf „habe ich hier alles gesehen?",
  // und zwar unabhängig von jeder Zeit-Marke — sie liegt ja UNTER ihr. Sie steht
  // darum VOR dem Vergleich: ohne das meldete genau der Kanal Ruhe, in dem 400
  // Beiträge fehlen (**P16**).
  if (channelHasGap(channel.id)) return true;
  if (!channel.lastMessageTime) return false;
  const last = Date.parse(channel.lastMessageTime);
  if (Number.isNaN(last)) return false;
  // A channel time far in the future is no statement about "new since I read":
  // it would light the dot for good (no read mark can legally reach it). It is
  // ignored until a real message time replaces it.
  if (last > Date.now() + MAX_FUTURE_SKEW_MS) return false;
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
    const at = ch.lastMessageTime ? clampToNow(Date.parse(ch.lastMessageTime)) : NaN;
    map[ch.id] = new Date(Number.isNaN(at) ? Date.now() : at).toISOString();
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

// ── 1646bg: Der Lücken-Merker ────────────────────────────────────────────────

function loadGapSet(): Record<string, true> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = JSON.parse(readLocal(GAP_KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, true>) : {};
  } catch {
    return {};
  }
}

/**
 * Vermerken, ob diesem Gerät in einem Kanal Beiträge fehlen.
 *
 * Aufgerufen wird das NUR mit einer Auskunft, die wirklich kam — wer nichts
 * gehört hat, ruft gar nicht erst (**S10**: keine Antwort ist keine Aussage).
 */
export function noteChannelGap(channelId: string, hasGap: boolean): void {
  if (!channelId) return;
  const set = loadGapSet();
  if (!!set[channelId] === hasGap) return;
  if (hasGap) set[channelId] = true; else delete set[channelId];
  writeLocal(GAP_KEY, JSON.stringify(set));
}

/** Weiß dieses Gerät von fehlenden Beiträgen in diesem Kanal? */
export function channelHasGap(channelId: string): boolean {
  return !!channelId && !!loadGapSet()[channelId];
}

/**
 * Lese-Marken und Lücken-Merker eines gelöschten Hauses/Kanals aufräumen.
 * Called by the purge (`space-purge.ts`: house leave and channel delete).
 */
export function forgetChannelRead(channelIds: readonly string[]): void {
  if (!channelIds?.length) return;
  const map = loadReadMap();
  let changed = false;
  for (const id of channelIds) {
    if (map[id]) { delete map[id]; changed = true; }
  }
  if (changed) saveReadMap(map);
  // 1646bg: Der Merker gehört demselben Kanal — er geht mit ihm. Bewusst in
  // DIESEM Aufruf und nicht als zweite Funktion daneben: eine zweite
  // Aufräum-Stelle ist eine, die jemand vergisst (**S12**).
  const set = loadGapSet();
  let gapChanged = false;
  for (const id of channelIds) {
    if (set[id]) { delete set[id]; gapChanged = true; }
  }
  if (gapChanged) writeLocal(GAP_KEY, JSON.stringify(set));
}
