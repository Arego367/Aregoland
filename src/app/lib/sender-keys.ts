import { writeLocal, localKey } from "@/app/lib/local-store";
import { judgeChannelSender, channelSenderIsOutsider } from "@/app/lib/space-member-gate";

// 1175c: Sender-Keys für Raum-Channel-E2E.
//
// Jedes Raum-Mitglied trägt pro Channel einen eigenen Sender-Key (AES-GCM-256,
// 32 zufällige Bytes Base64). Der Key wird vom Hauptgerät erzeugt, über die
// 1:1-libsignal-Session an alle anderen Raum-Mitglieder verteilt und lokal
// gespeichert. Beim Senden in den Channel verschlüsselt das Hauptgerät die
// Nachricht mit dem eigenen Sender-Key; alle Empfänger entschlüsseln mit dem
// zuvor erhaltenen Sender-Key des Absenders.
//
// Zwei Storage-Schichten:
//   * eigene Keys             — `aregoland_sender_keys`           — pro Channel
//   * empfangene Keys (N-1)   — `aregoland_received_sender_keys`  — pro Sender × Channel

const OWN_KEYS_STORAGE = localKey("aregoland_sender_keys", {
  stays: "secret",
  why: "Eigene Sender-Schlüssel je Kanal; jedes Gerät erzeugt seinen eigenen.",
});
const RECEIVED_KEYS_STORAGE = localKey("aregoland_received_sender_keys", {
  travels: "sender",
  how: "Jedes Mitglieds-Gerät stellt seinen Sender-Schlüssel jedem Gerät der Mitglieder einzeln zu.",
});

export interface OwnSenderKey {
  channelId: string;
  keyBase64: string;
  generatedAt: string;
  /**
   * 3510cf: the devices this key went to. A device in here that no longer
   * reads the channel (removed from its member's device list, from the house,
   * or from the channel's readers) still holds the key — so the key rotates
   * (`rotateOwnSenderKeysWhereReadersLeft`). Missing on keys from before:
   * the first check takes the current readers as the list.
   */
  sharedWith?: string[];
}

export interface ReceivedSenderKey {
  senderDeviceId: string;
  channelId: string;
  keyBase64: string;
  receivedAt: string;
}

// ── Eigene Sender-Keys ──────────────────────────────────────────────────────

function readOwn(): Record<string, OwnSenderKey> {
  try {
    return JSON.parse(localStorage.getItem(OWN_KEYS_STORAGE) ?? '{}') as Record<string, OwnSenderKey>;
  } catch {
    return {};
  }
}

function writeOwn(map: Record<string, OwnSenderKey>): void {
  writeLocal(OWN_KEYS_STORAGE, JSON.stringify(map));
}

export function loadOwnSenderKey(channelId: string): OwnSenderKey | null {
  return readOwn()[channelId] ?? null;
}

export function saveOwnSenderKey(entry: OwnSenderKey): void {
  const map = readOwn();
  map[entry.channelId] = entry;
  writeOwn(map);
}

/**
 * 3510cf: these devices now hold this own key. Only for the key still current
 * under that channel — a key replaced meanwhile keeps its new list.
 */
export function noteOwnSenderKeyShared(channelId: string, keyBase64: string, deviceIds: readonly string[]): void {
  const map = readOwn();
  const entry = map[channelId];
  if (!entry || entry.keyBase64 !== keyBase64) return;
  const shared = new Set(entry.sharedWith ?? []);
  const before = shared.size;
  for (const id of deviceIds) if (id) shared.add(id);
  if (entry.sharedWith && shared.size === before) return;
  map[channelId] = { ...entry, sharedWith: [...shared].sort() };
  writeOwn(map);
}

export function deleteOwnSenderKey(channelId: string): void {
  const map = readOwn();
  if (channelId in map) {
    delete map[channelId];
    writeOwn(map);
  }
}

// ── Empfangene Sender-Keys ──────────────────────────────────────────────────

type ReceivedMap = Record<string, Record<string, ReceivedSenderKey>>; // senderId → channelId → entry

function readReceived(): ReceivedMap {
  try {
    return JSON.parse(localStorage.getItem(RECEIVED_KEYS_STORAGE) ?? '{}') as ReceivedMap;
  } catch {
    return {};
  }
}

function writeReceived(map: ReceivedMap): void {
  writeLocal(RECEIVED_KEYS_STORAGE, JSON.stringify(map));
}

/**
 * DER RIEGEL (1262): Wer nicht mehr im Haus ist, dessen Nachrichten sind hier
 * nicht mehr lesbar — nicht „verboten", sondern UNMOEGLICH (S12).
 *
 * Diese Funktion ist die eine Stelle, durch die jede Entschluesselung einer
 * FREMDEN Kanal-Nachricht muss: Chat-Verlauf, Nachlieferung, Datei-Stuecke,
 * Anruf-Ton. Wer hier keinen Schluessel bekommt, bekommt keinen Klartext — egal
 * ueber welchen Empfangsweg die Nachricht kam, egal welche Kanal-Art es ist und
 * egal, was ein umgebauter Client des Absenders behauptet.
 *
 * WARUM HIER UND NICHT AM EMPFANGSWEG: Ein Riegel je Empfangsweg ist ein Riegel,
 * der beim naechsten Empfangsweg fehlt — und beim Kanal-Chat gab es genau das:
 * eine Rollen-Pruefung auf einem Mitglieder-Stand, der beim Oeffnen des Kanals
 * eingefroren wurde. Wer rausgeworfen wurde, WAEHREND der Kanal offen war, lief
 * bis zum naechsten Oeffnen weiter durch. Hier wird bei JEDER Frage frisch
 * nachgesehen; es gibt kein Fenster.
 *
 * VERWEIGERT WIRD IMMER, WEGGEWORFEN NUR MIT BELEG. Unmoeglich wird das
 * Mitlesen durch das Verweigern — es gibt keinen zweiten Weg an dieses
 * Schluesselmaterial. Das Wegwerfen ist das Aufraeumen dahinter (R6), und es
 * haengt am Entfernungs-Grabstein (`removed`), nicht schon am blossen Fehlen im
 * Roster (`unknown`).
 *
 * Der Grund steht ausfuehrlich bei `judgeChannelSender`, kurz: `unknown` heisst
 * auch „mein Roster ist noch nicht so weit". Ein frisch beigetretenes Mitglied
 * verteilt seinen Schluessel, sobald ES den Kanal oeffnet, und der Beweis
 * seiner Zugehoerigkeit reist auf einem anderen Weg. Wer den Schluessel dabei
 * WEGWIRFT, ist ihn dauerhaft los — nachgereicht wird er erst beim naechsten
 * Kanal-Oeffnen des Absenders. Aus einem geloesten Wettlauf wuerde ein neuer.
 *
 * UNBEKANNTER KANAL BLEIBT UNANGETASTET (`no-space`): Gruppen-Anruf-Schluessel
 * (`call:group:<id>`) gehoeren zu keinem Haus, und ein Haus, das dieses Geraet
 * gar nicht hat, kann keine Mitgliedschaft entscheiden.
 */
export function loadReceivedSenderKey(
  senderDeviceId: string,
  channelId: string,
): ReceivedSenderKey | null {
  const entry = readReceived()[senderDeviceId]?.[channelId] ?? null;
  if (!entry) return null;
  const verdict = judgeChannelSender(channelId, senderDeviceId);
  if (!channelSenderIsOutsider(verdict)) return entry;
  if (verdict === "removed") dropReceivedSenderKey(senderDeviceId, channelId);
  return null;
}

/** Einen einzelnen empfangenen Schluessel wegwerfen (Absender x Kanal). */
function dropReceivedSenderKey(senderDeviceId: string, channelId: string): void {
  const map = readReceived();
  const byChannel = map[senderDeviceId];
  if (!byChannel || !(channelId in byChannel)) return;
  delete byChannel[channelId];
  if (Object.keys(byChannel).length === 0) delete map[senderDeviceId];
  writeReceived(map);
}

/**
 * 1262: Schon die Annahme weist ab, wenn ein Grabstein die Entfernung BELEGT.
 * Ein Rausgeworfener kann einen FRISCHEN Sender-Schluessel nachschieben — die
 * 1:1-Signal-Sitzung zu seinen frueheren Mitgliedern besteht ja weiter, sie ist
 * eine Kontakt-Sache und keine Haus-Sache; ihn erst abzulegen und beim naechsten
 * Aufraeumen wieder wegzuwerfen waere umstaendlich.
 *
 * Ein blosses `unknown` weist hier NICHT ab, und das ist der Punkt: sonst
 * verloere genau der Fall seinen Schluessel, der ihn gerade erst schickt — das
 * neue Mitglied, dessen Beitritt mich noch nicht erreicht hat, und das frisch
 * verknuepfte Geschwister-Geraet. Beide werden trotzdem nicht gelesen: der
 * Lese-Riegel verweigert bei `unknown` genauso. Abgewiesen wird also nur, was
 * BELEGT nicht mehr dazugehoert; alles andere darf liegen, bis es gebraucht
 * oder aufgeraeumt wird.
 */
export function saveReceivedSenderKey(entry: ReceivedSenderKey): void {
  if (judgeChannelSender(entry.channelId, entry.senderDeviceId) === "removed") return;
  const map = readReceived();
  if (!map[entry.senderDeviceId]) map[entry.senderDeviceId] = {};
  map[entry.senderDeviceId][entry.channelId] = entry;
  writeReceived(map);
  dispatchSenderKeysChanged(entry.channelId);
}

/**
 * Räumt alle empfangenen Keys EINES Channels auf (11.12: Gruppen-Call-Ende —
 * die `call:group:<callId>`-Schlüssel sind flüchtig und der Call kommt nie
 * wieder, sonst sammeln sich Leichen an).
 */
export function deleteReceivedSenderKeysForChannel(channelId: string): void {
  const map = readReceived();
  let changed = false;
  for (const byChannel of Object.values(map)) {
    if (channelId in byChannel) {
      delete byChannel[channelId];
      changed = true;
    }
  }
  if (changed) writeReceived(map);
}

/**
 * 1262: Das VORSORGLICHE Wegraeumen — alle empfangenen Schluessel, deren
 * Absender im Haus des jeweiligen Kanals nichts mehr zu suchen hat.
 *
 * Der eigentliche Riegel sitzt im Lese-Weg (`loadReceivedSenderKey`) und
 * braucht diesen Lauf nicht: er entscheidet frisch, auch wenn hier nie jemand
 * aufraeumt. Aber ein Schluessel, der nichts mehr aufschliessen darf, hat
 * keinen Zweck mehr und soll darum nicht bis zum naechsten Lese-Versuch liegen
 * bleiben (R6) — und wer nie liest, raeumte ihn sonst nie weg.
 *
 * Weggeworfen wird nur, was ein Entfernungs-Grabstein BELEGT (`removed`), nicht
 * schon, was im Roster fehlt (`unknown`) — Begruendung bei `judgeChannelSender`.
 * Ein Grabstein kann irgendwann aus der gedeckelten Liste fallen; dann bleibt
 * der Schluessel liegen, und das ist in Ordnung: lesbar wird er dadurch nicht,
 * der Lese-Riegel verweigert weiterhin.
 *
 * Angeworfen wird er dort, wo die Mitglieder-Aenderung ohnehin schon
 * Schluessel-Arbeit ausloest (`reconcileSpaceSenderKeys`): dieselbe eine
 * Stelle, nur die Gegenrichtung. Bisher rotierte sie nur den EIGENEN Schluessel
 * — damit konnte der Rausgeworfene nichts Neues mehr LESEN. Dass die
 * Verbliebenen SEINEN Schluessel behielten und ihn damit weiter lesen konnten,
 * fiel niemandem auf, weil an derselben Stelle schon etwas Richtiges stand.
 *
 * Liefert die Zahl der weggeworfenen Eintraege (fuer Prueflaeufe).
 */
export function pruneReceivedSenderKeysOfNonMembers(): number {
  const map = readReceived();
  let dropped = 0;
  for (const senderId of Object.keys(map)) {
    const byChannel = map[senderId];
    if (!byChannel || typeof byChannel !== "object") continue;
    for (const channelId of Object.keys(byChannel)) {
      if (judgeChannelSender(channelId, senderId) !== "removed") continue;
      delete byChannel[channelId];
      dropped++;
    }
    if (Object.keys(byChannel).length === 0) delete map[senderId];
  }
  if (dropped > 0) writeReceived(map);
  return dropped;
}

/** Räumt alle empfangenen Keys eines Absenders auf (z.B. nach Austritt). */
export function dropReceivedSenderKeysOf(senderDeviceId: string): void {
  const map = readReceived();
  if (map[senderDeviceId]) {
    delete map[senderDeviceId];
    writeReceived(map);
  }
}

// ── Change-Event ────────────────────────────────────────────────────────────

const SENDER_KEYS_CHANGED_EVENT = 'aregoland:sender-keys-changed';

export function dispatchSenderKeysChanged(channelId: string | null): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(SENDER_KEYS_CHANGED_EVENT, { detail: { channelId } }),
  );
}

export function subscribeSenderKeysChanged(
  handler: (channelId: string | null) => void,
): () => void {
  if (typeof window === 'undefined') return () => {};
  const onCustom = (e: Event) => {
    const detail = (e as CustomEvent<{ channelId?: string }>).detail;
    handler(detail?.channelId ?? null);
  };
  window.addEventListener(SENDER_KEYS_CHANGED_EVENT, onCustom);
  return () => {
    window.removeEventListener(SENDER_KEYS_CHANGED_EVENT, onCustom);
  };
}

// ── Ready-Heuristik (Schloss-Icon, Encrypted-Send-Schalter) ─────────────────

/**
 * Channel ist „Sender-Keys-ready" wenn:
 *   * ich einen eigenen Sender-Key habe (kann verschlüsselt senden), UND
 *   * ich von **jedem anderen Mitglied** einen Sender-Key empfangen habe
 *     (kann jede neue Nachricht jedes anderen Mitglieds entschlüsseln).
 *
 * Davor bleibt der Channel im Plaintext-Modus. Sobald die Heuristik kippt,
 * sendet das eigene Gerät verschlüsselt.
 *
 * HINWEIS HAUS-GENERALÜBERHOLUNG (678): Ist ein Mitglied von einem Nicht-
 * Hauptgerät beigetreten, verteilt es nie einen eigenen Sender-Key
 * (Origination ist Hauptgerät-gegated) — diese Heuristik kippt dann NIE auf
 * ready, das Amber-Schloss bleibt dauerhaft. Lücke + vorgeschlagener Weg:
 * Kopf-Kommentar in `sender-key-distribution.ts`.
 */
export function isChannelEncryptedReady(
  channelId: string,
  myDeviceId: string,
  memberIds: string[],
): boolean {
  if (!loadOwnSenderKey(channelId)) return false;
  const others = memberIds.filter(id => id !== myDeviceId);
  if (others.length === 0) return false; // 1-Mitglied-Channel: Plaintext (kein Empfänger)
  const received = readReceived();
  return others.every(id => !!received[id]?.[channelId]);
}
