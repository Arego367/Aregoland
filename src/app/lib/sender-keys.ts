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

const OWN_KEYS_STORAGE = 'aregoland_sender_keys';
const RECEIVED_KEYS_STORAGE = 'aregoland_received_sender_keys';

export interface OwnSenderKey {
  channelId: string;
  keyBase64: string;
  generatedAt: string;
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
  try { localStorage.setItem(OWN_KEYS_STORAGE, JSON.stringify(map)); } catch { /* quota */ }
}

export function loadOwnSenderKey(channelId: string): OwnSenderKey | null {
  return readOwn()[channelId] ?? null;
}

export function saveOwnSenderKey(entry: OwnSenderKey): void {
  const map = readOwn();
  map[entry.channelId] = entry;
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
  try { localStorage.setItem(RECEIVED_KEYS_STORAGE, JSON.stringify(map)); } catch { /* quota */ }
}

export function loadReceivedSenderKey(
  senderDeviceId: string,
  channelId: string,
): ReceivedSenderKey | null {
  return readReceived()[senderDeviceId]?.[channelId] ?? null;
}

export function saveReceivedSenderKey(entry: ReceivedSenderKey): void {
  const map = readReceived();
  if (!map[entry.senderDeviceId]) map[entry.senderDeviceId] = {};
  map[entry.senderDeviceId][entry.channelId] = entry;
  writeReceived(map);
  dispatchSenderKeysChanged(entry.channelId);
}

/**
 * Liefert die Aregoland-IDs aller Absender, von denen wir einen Sender-Key für
 * diesen Channel gespeichert haben. Wird vom Ready-Check (Backward-Compat,
 * 1175c Schritt 8) benutzt.
 */
export function listSendersWithReceivedKey(channelId: string): string[] {
  const map = readReceived();
  const senders: string[] = [];
  for (const [senderId, byChannel] of Object.entries(map)) {
    if (byChannel[channelId]) senders.push(senderId);
  }
  return senders;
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
