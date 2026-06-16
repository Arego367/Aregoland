/**
 * Anruf-Erlaubnis-Scheine (84a, Variante A — datensparsam).
 *
 * Problem: Der Signaling-Server darf NICHT wissen, wer mit wem befreundet ist
 * („wer mit wem"-Versprechen). Er kennt nur die Verwalter-Beziehung. Damit ein
 * Anruf-Push ein Kind nur dann weckt, wenn der Anrufer freigegeben ist, signiert
 * der Verwalter beim Freigeben eines Kontakts einen kleinen Schein:
 *   „Kontakt <contact> darf Kind <child> anklingeln, gültig bis <exp>".
 * Der Anrufer legt den Schein beim Anruf-Push vor; der Server prüft NUR die
 * Verwalter-Unterschrift und speichert keine Kontaktliste.
 *
 * Widerruf ohne serverseitige Sperrliste: kurze Gültigkeit + Erneuerung durch das
 * Verwalter-Gerät. Nimmt der Verwalter eine Freigabe zurück, erneuert er den Schein
 * nicht mehr → er läuft ab (spätestens nach PERMIT_TTL_MS).
 *
 * Zwei Rollen, zwei Speicher:
 * - Anrufer-Gerät: empfangene Scheine (`aregoland_call_permits`), beim Anruf vorgelegt.
 * - Verwalter-Gerät: erteilte Freigaben (`aregoland_call_grants`), Basis für die Erneuerung.
 */

import {
  signData,
  deriveDeviceIdFromJwk,
  verifyAnyIdentitySignature,
  type SigningKey,
} from "@/app/auth/crypto";
import { loadIdentity, getSigningKey } from "@/app/auth/identity";
import { encryptGuardianSettingPayload } from "@/app/lib/guardian-settings-crypto";
import { recordGuardianAudit } from "@/app/lib/guardian-audit-local";

/** Gültigkeitsdauer eines frisch ausgestellten Scheins: 14 Tage. */
export const PERMIT_TTL_MS = 14 * 24 * 60 * 60 * 1000;
/** Erneuern, sobald die letzte Ausstellung älter als 7 Tage ist (Verwalter-Gerät). */
export const PERMIT_RENEW_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

const PERMITS_KEY = "aregoland_call_permits";
const GRANTS_KEY = "aregoland_call_grants";

export interface CallPermit {
  v: 1;
  /** Aregoland-ID des angerufenen Kindes. */
  child: string;
  /** Aregoland-ID des freigegebenen Anrufers (Kontakts). */
  contact: string;
  /** Ablauf-Zeitpunkt als ISO-String. */
  exp: string;
  /** Aregoland-ID des ausstellenden Verwalters. */
  guardian: string;
  /** Base64-ECDSA-Signatur des Verwalters über den kanonischen Schein-String. */
  sig: string;
  /**
   * Stabiler Code (zufällige 128-Bit-Hex, pro child+contact konstant über alle
   * Erneuerungen), Teil des signierten Scheins. War in 454ar der serverseitige
   * Sofort-Sperr-Code; mit 454cx schlägt der Server über Widerrufe nichts mehr nach
   * (Aras 454cu). Der rid bleibt nur noch aus Abwärtskompatibilität im Schein/in der
   * Signatur (ausgestellte Scheine, Server-Daten-String). Der Widerruf läuft jetzt
   * client-gehalten (Verwalter hält, Kind holt; siehe notifyContactRevoked).
   */
  rid?: string;
}

/** Kanonischer String, über den der Verwalter signiert (muss server-seitig 1:1 passen).
 *  Mit rid (454ar) ist er Teil der Signatur — ein Server kann den Code also nicht
 *  herausstreichen, um die Sperre zu umgehen (Signatur bräche). */
function permitSigningString(child: string, contact: string, exp: string, rid?: string): string {
  return rid
    ? `callpermit:v1:${child}:${contact}:${exp}:${rid}`
    : `callpermit:v1:${child}:${contact}:${exp}`;
}

/** 454ar: zufälliger 128-Bit-Widerruf-Code (hex). Unkenntlich — verrät dem Server
 *  nichts über Kind/Kontakt, ist aber pro Freigabe stabil und sofort sperrbar. */
function genRid(): string {
  const buf = new Uint8Array(16);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
}

// ── Verwalter-Seite: Schein ausstellen ──────────────────────────────────────

/**
 * Stellt einen frisch signierten Schein aus (Verwalter-Gerät).
 * @param ttlMs Gültigkeitsdauer ab jetzt (Default PERMIT_TTL_MS).
 */
export async function buildCallPermit(
  signingKey: SigningKey,
  guardianId: string,
  childId: string,
  contactId: string,
  rid?: string,
  ttlMs: number = PERMIT_TTL_MS,
): Promise<CallPermit> {
  const exp = new Date(Date.now() + ttlMs).toISOString();
  const sig = await signData(signingKey, permitSigningString(childId, contactId, exp, rid));
  const permit: CallPermit = { v: 1, child: childId, contact: contactId, exp, guardian: guardianId, sig };
  if (rid) permit.rid = rid;
  return permit;
}

// ── Anrufer-Seite: empfangene Scheine speichern + abrufen ────────────────────

export function loadCallPermits(): CallPermit[] {
  try {
    const raw = localStorage.getItem(PERMITS_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** Speichert einen empfangenen Schein. Pro (child, guardian) bleibt nur der jüngste. */
export function storeCallPermit(permit: CallPermit): void {
  if (!permit || permit.v !== 1 || !permit.child || !permit.contact || !permit.exp) return;
  const list = loadCallPermits().filter(
    (p) => !(p.child === permit.child && p.guardian === permit.guardian),
  );
  list.push(permit);
  localStorage.setItem(PERMITS_KEY, JSON.stringify(list));
}

/**
 * Liefert einen noch gültigen Schein für den Anruf an `childId` (oder null).
 * Abgelaufene Scheine werden dabei nebenbei aussortiert.
 */
export function getCallPermitFor(childId: string): CallPermit | null {
  const now = Date.now();
  const list = loadCallPermits();
  const valid = list.filter((p) => new Date(p.exp).getTime() > now);
  if (valid.length !== list.length) localStorage.setItem(PERMITS_KEY, JSON.stringify(valid));
  return valid.find((p) => p.child === childId) ?? null;
}

/**
 * 454z (Weg B, Anrufer-Seite): Löscht alle gespeicherten Anruf-Scheine für dieses
 * Kind. Empfängt der Anrufer den Widerruf des Verwalters (`call_permit_revoked`),
 * ist sein Schein ungültig — er räumt ihn lokal weg, sodass er das Kind nicht mehr
 * zu wecken versucht. Stiller Cleanup (keine Anzeige). Der harte Fall (bösartiger
 * Anrufer behält den Schein, Kind offline) ist mit 454cx NICHT mehr serverseitig
 * sofort gedeckt — der Schein läuft als Backstop nach ≤14 Tagen aus (Aras 454cu).
 */
export function removeCallPermitsForChild(childId: string, guardianId?: string): void {
  if (!childId) return;
  const list = loadCallPermits();
  // Mit guardianId nur den Schein DIESES Verwalters für das Kind entfernen
  // (454cg: der verifizierte Widerruf bindet genau diesen Verwalter; ein anderer
  // Verwalter desselben Kindes behält seinen Schein).
  const filtered = guardianId
    ? list.filter((p) => !(p.child === childId && p.guardian === guardianId))
    : list.filter((p) => p.child !== childId);
  if (filtered.length !== list.length) localStorage.setItem(PERMITS_KEY, JSON.stringify(filtered));
}

/**
 * 454cg (Anrufer-Seite): Verifizierter Widerruf eines Anruf-Scheins.
 *
 * Der Anrufer kennt den Verwalter nicht direkt — er hat aber den vom Verwalter
 * signierten Schein (`CallPermit.guardian` + `.sig`). Darum prüft er den Widerruf
 * mit denselben Mitteln wie den Schein selbst: der mitgelieferte Verwalter-
 * Schlüssel MUSS den Verwalter-Fingerabdruck ergeben (ID↔Schlüssel-Bindung,
 * 454r-Prinzip) UND die Signatur über `child+aktion+contact+ts` muss stimmen.
 * Erst dann wird der Schein dieses Verwalters für dieses Kind gelöscht. So kann
 * ein fremder Absender keinen gültigen Schein wegräumen (schon vorher fail-safe,
 * jetzt zusätzlich fälschungssicher).
 */
export async function handleCallPermitRevoked(
  msg: {
    child_id?: unknown;
    contact_device_id?: unknown;
    parent_id?: unknown;
    parent_public_key_jwk?: unknown;
    signature?: unknown;
    timestamp?: unknown;
  },
  selfDeviceId: string | undefined,
): Promise<void> {
  const childId = typeof msg?.child_id === "string" ? msg.child_id : null;
  const contactId = typeof msg?.contact_device_id === "string" ? msg.contact_device_id : null;
  const parentId = typeof msg?.parent_id === "string" ? msg.parent_id : null;
  const parentJwk =
    msg?.parent_public_key_jwk && typeof msg.parent_public_key_jwk === "object"
      ? (msg.parent_public_key_jwk as JsonWebKey)
      : null;
  const signature = typeof msg?.signature === "string" ? msg.signature : null;
  const timestamp = typeof msg?.timestamp === "string" ? msg.timestamp : null;
  // Der Relay zielt auf die Anrufer-Inbox: nur handeln, wenn der Widerruf an die
  // eigene ID adressiert ist.
  if (!childId || !contactId || contactId !== selfDeviceId) return;
  if (!parentId || !parentJwk || !signature || !timestamp) {
    console.warn("[454cg] call_permit_revoked ohne Signatur verworfen");
    return;
  }
  // Nur einen tatsächlich vorliegenden Schein dieses Verwalters antasten.
  const hasGuardianPermit = loadCallPermits().some(
    (p) => p.child === childId && p.guardian === parentId,
  );
  if (!hasGuardianPermit) return;
  // ID↔Schlüssel-Bindung: der gelieferte Schlüssel MUSS den Verwalter ergeben.
  let derived: string;
  try {
    derived = await deriveDeviceIdFromJwk(parentJwk);
  } catch {
    return;
  }
  if (derived !== parentId) {
    console.warn("[454cg] call_permit_revoked: Schlüssel passt nicht zum Verwalter — verworfen");
    return;
  }
  const valid = await verifyAnyIdentitySignature(
    parentJwk,
    signature,
    childId + "revoke_call_permit" + contactId + timestamp,
  );
  if (!valid) {
    console.warn("[454cg] call_permit_revoked mit ungültiger Signatur verworfen");
    return;
  }
  removeCallPermitsForChild(childId, parentId);
}

// ── Verwalter-Seite: erteilte Freigaben merken (Basis für Erneuerung) ────────

export interface CallGrant {
  childId: string;
  contactId: string;
  contactDisplayName?: string;
  contactPublicKeyJwk?: JsonWebKey;
  /** Zeitpunkt der letzten Schein-Ausstellung (Unix-ms). */
  issuedAt: number;
  /** 454ar: stabiler Widerruf-Code dieser Freigabe (siehe CallPermit.rid). */
  rid?: string;
}

export function loadCallGrants(): CallGrant[] {
  try {
    const raw = localStorage.getItem(GRANTS_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function saveCallGrants(list: CallGrant[]): void {
  localStorage.setItem(GRANTS_KEY, JSON.stringify(list));
}

/** Hält eine erteilte Freigabe fest (idempotent pro child+contact, frischer issuedAt). */
export function recordCallGrant(grant: Omit<CallGrant, "issuedAt"> & { issuedAt?: number }): void {
  if (!grant.childId || !grant.contactId) return;
  const all = loadCallGrants();
  const existing = all.find((g) => g.childId === grant.childId && g.contactId === grant.contactId);
  const list = all.filter(
    (g) => !(g.childId === grant.childId && g.contactId === grant.contactId),
  );
  list.push({
    childId: grant.childId,
    contactId: grant.contactId,
    contactDisplayName: grant.contactDisplayName,
    contactPublicKeyJwk: grant.contactPublicKeyJwk,
    issuedAt: grant.issuedAt ?? Date.now(),
    // 454ar: stabilen Widerruf-Code über Erneuerungen hinweg beibehalten.
    rid: grant.rid ?? existing?.rid ?? genRid(),
  });
  saveCallGrants(list);
}

/**
 * 454ar: Liefert den stabilen Widerruf-Code (rid) der Freigabe child+contact —
 * erzeugt und persistiert einen, falls noch keiner existiert (Erst-Freigabe oder
 * Alt-Freigabe vor 454ar). Der rid wandert in jeden ausgestellten Schein und ist
 * der unkenntliche Code, mit dem der Server den Schein sofort sperren kann.
 */
export function ensureGrantRid(childId: string, contactId: string): string {
  const list = loadCallGrants();
  const g = list.find((x) => x.childId === childId && x.contactId === contactId);
  if (g?.rid) return g.rid;
  const rid = genRid();
  if (g) { g.rid = rid; saveCallGrants(list); }
  return rid;
}

/** Entfernt eine Freigabe — danach erneuert das Verwalter-Gerät den Schein nicht mehr (= Widerruf). */
export function removeCallGrant(childId: string, contactId: string): void {
  saveCallGrants(loadCallGrants().filter((g) => !(g.childId === childId && g.contactId === contactId)));
}

/**
 * 454i: Entfernt ALLE Freigaben dieses Kontakts über ALLE Kinder — fürs Entfernen
 * oder Blockieren eines Kontakts. Die Anruf-Freigabe soll die Kontakt-Beziehung
 * nicht überleben: ist der Kontakt weg, wird kein Schein mehr erneuert. Gibt die
 * entfernten Freigaben zurück (Basis für eine spätere gezielte Widerruf-Zustellung
 * pro Kind). Auf Nicht-Verwalter-Geräten ein No-op (dort gibt es keine Freigaben).
 */
export function removeCallGrantsForContact(contactId: string): CallGrant[] {
  if (!contactId) return [];
  const all = loadCallGrants();
  const removed = all.filter((g) => g.contactId === contactId);
  if (removed.length) saveCallGrants(all.filter((g) => g.contactId !== contactId));
  return removed;
}

/** Markiert eine Freigabe als gerade erneuert (setzt issuedAt). */
export function markGrantIssued(childId: string, contactId: string): void {
  const list = loadCallGrants().map((g) =>
    g.childId === childId && g.contactId === contactId ? { ...g, issuedAt: Date.now() } : g,
  );
  saveCallGrants(list);
}

// ── Widerruf client-gehalten: Hold-und-Pull (454cx, ersetzt 454ar/454z-Best-Effort) ──
//
// Aras-Linie (454cu): Der Server hält/merkt/sperrt über Widerrufe NICHTS. Ein
// Kontakt-Entzug bleibt auf dem VERWALTER-Gerät liegen, solange nötig (kein Ablauf,
// kein Server-Speicher), und wird dem Kind beim Online-Gehen zugestellt. Der frühere
// einmalige ~9s-Best-Effort (454z) wird damit zur dauerhaften, gedrosselten
// Wiederhol-Zustellung:
//  - Das Verwalter-Gerät merkt jeden Widerruf in `aregoland_pending_contact_revokes`.
//  - Es relayed ihn sofort und danach in WACHSENDEN Abständen erneut (Backoff,
//    App-Treiber), bis das Kind quittiert (`child_contact_revoked_ack`) — dann fällt
//    der Eintrag weg.
//  - Kommt das Kind online, fragt es seine Verwalter aktiv nach offenen Updates
//    (`child_pull_contact_revokes`); der Verwalter relayed dann seine offenen
//    Widerrufe für dieses Kind erneut (Pull).
// Der Anruf-Schein läuft als Backstop nach ≤14 Tagen ohnehin aus. „Server weiß nicht,
// wer mit wem" bleibt gewahrt: der Relay leitet nur durch, speichert nichts.

const PENDING_CONTACT_REVOKES_KEY = "aregoland_pending_contact_revokes";

/** Ein vom Verwalter gehaltener, noch nicht quittierter Kontakt-Widerruf. Die
 *  Signatur wird bei jeder Zustellung frisch erzeugt (das Kind prüft keine
 *  Zeit-Frische), darum genügt es, child+contact+Zeitpunkt zu speichern. */
export interface PendingContactRevoke {
  childId: string;
  contactId: string;
  /** Zeitpunkt des Widerrufs (Unix-ms) — nur fürs Protokoll/Backoff-Start. */
  createdAt: number;
}

export function loadPendingContactRevokes(): PendingContactRevoke[] {
  try {
    const raw = localStorage.getItem(PENDING_CONTACT_REVOKES_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}

function savePendingContactRevokes(list: PendingContactRevoke[]): void {
  try {
    if (list.length) localStorage.setItem(PENDING_CONTACT_REVOKES_KEY, JSON.stringify(list));
    else localStorage.removeItem(PENDING_CONTACT_REVOKES_KEY);
  } catch { /* ignore */ }
}

export function hasPendingContactRevokes(): boolean {
  return loadPendingContactRevokes().length > 0;
}

/** Merkt einen Widerruf dauerhaft vor (idempotent pro child+contact). */
function enqueuePendingContactRevoke(childId: string, contactId: string): void {
  if (!childId || !contactId) return;
  const list = loadPendingContactRevokes();
  if (list.some((p) => p.childId === childId && p.contactId === contactId)) return;
  list.push({ childId, contactId, createdAt: Date.now() });
  savePendingContactRevokes(list);
}

/**
 * Entfernt einen gehaltenen Widerruf — aufgerufen, wenn das Kind ihn quittiert
 * (`child_contact_revoked_ack`) ODER der Kontakt erneut freigegeben wird (dann ist
 * der Widerruf gegenstandslos). Danach hört das Verwalter-Gerät auf, ihn zuzustellen.
 */
export function removePendingContactRevoke(childId: string, contactId: string): void {
  if (!childId || !contactId) return;
  const list = loadPendingContactRevokes();
  const filtered = list.filter((p) => !(p.childId === childId && p.contactId === contactId));
  if (filtered.length !== list.length) savePendingContactRevokes(filtered);
}

/**
 * 454dc: Verwalter-seitiger, FÄLSCHUNGSSICHERER Empfang der Kind-Quittung
 * (`child_contact_revoked_ack`). Die Quittung war bis 454dc UNSIGNED, und der
 * Dispatch rief `removePendingContactRevoke` ohne jede Echtheitsprüfung. Ein
 * bösartiger Kontakt X, der `child_id` kennt (war Kontakt) und `parent_id` aus
 * der `call_permit_revoked`-Nachricht (454cg) gelernt hat, konnte dem Verwalter
 * eine GEFÄLSCHTE Quittung an `inbox:<parent_id>` schicken und so den gehaltenen
 * Widerruf löschen — der Verwalter hörte auf zuzustellen, der Kind-Pull fand
 * nichts mehr, das offline-gewesene Kind erfuhr den Widerruf NIE. Anders als
 * 454cg (ungesignt = nur Reichweite WEG, fail-safe) FÜGT diese Lücke Reichweite
 * HINZU (Widerruf unterdrückt = fail-OPEN). Jetzt prüft der Verwalter die
 * Quittung wie eine Schein-Nachricht: der mitgelieferte Kind-Schlüssel MUSS den
 * Kind-Fingerabdruck ergeben (ID↔Schlüssel-Bindung, 454r-Prinzip) UND die
 * Signatur über `child+'revoke_contact_child_ack'+contact+ts` muss stimmen. So
 * kann nur das echte Kind (Besitz des Identitäts-Schlüssels) quittieren.
 *
 * Replay-Schutz: Eine abgefangene Quittung eines FRÜHEREN Widerrufs trägt einen
 * Zeitstempel vor dem `createdAt` des aktuell gehaltenen Eintrags und darf einen
 * nach einer Re-Freigabe NEU erstellten Widerruf nicht löschen. Liegt der Ack
 * davor → ignorieren. Sicherheit bleibt davon unberührt: das Kind hat den Kontakt
 * ohnehin schon lokal entfernt; ein verworfener Ack lässt nur die (gedrosselte)
 * Verwalter-Wiederholung weiterlaufen — nie umgekehrt.
 */
export async function handleContactRevokedAck(msg: {
  child_id?: unknown;
  contact_device_id?: unknown;
  child_public_key_jwk?: unknown;
  signature?: unknown;
  timestamp?: unknown;
}): Promise<void> {
  const childId = typeof msg?.child_id === "string" ? msg.child_id : null;
  const contactId = typeof msg?.contact_device_id === "string" ? msg.contact_device_id : null;
  const childJwk =
    msg?.child_public_key_jwk && typeof msg.child_public_key_jwk === "object"
      ? (msg.child_public_key_jwk as JsonWebKey)
      : null;
  const signature = typeof msg?.signature === "string" ? msg.signature : null;
  const timestamp = typeof msg?.timestamp === "string" ? msg.timestamp : null;
  if (!childId || !contactId) return;
  if (!childJwk || !signature || !timestamp) {
    console.warn("[454dc] child_contact_revoked_ack ohne Signatur verworfen");
    return;
  }
  // Nur einen tatsächlich gehaltenen Widerruf antasten (existiert ohnehin nur,
  // wenn dieses Verwalter-Gerät ihn erstellt hat).
  const held = loadPendingContactRevokes().find(
    (p) => p.childId === childId && p.contactId === contactId,
  );
  if (!held) return;
  // ID↔Schlüssel-Bindung: der gelieferte Schlüssel MUSS das Kind ergeben.
  let derived: string;
  try { derived = await deriveDeviceIdFromJwk(childJwk); }
  catch { return; }
  if (derived !== childId) {
    console.warn("[454dc] child_contact_revoked_ack: Schlüssel passt nicht zum Kind — verworfen");
    return;
  }
  const valid = await verifyAnyIdentitySignature(
    childJwk,
    signature,
    childId + "revoke_contact_child_ack" + contactId + timestamp,
  );
  if (!valid) {
    console.warn("[454dc] child_contact_revoked_ack mit ungültiger Signatur verworfen");
    return;
  }
  const ackTime = Date.parse(timestamp);
  if (Number.isFinite(ackTime) && ackTime < held.createdAt) {
    console.warn("[454dc] child_contact_revoked_ack: Zeitstempel vor aktuellem Widerruf — Replay verworfen");
    return;
  }
  removePendingContactRevoke(childId, contactId);
}

// ── Relay-Zustellung (reine Server-Vermittlung, kein Speicher) ────────────────

/**
 * Schickt EINE typisierte Nachricht über den Server-Relay an `inbox:<targetId>`.
 * Reine Vermittlung wie contact_reverse: der Server speichert nichts, leitet nur
 * an online-Geräte weiter (+ Multi-Device-Fallback/Weckruf). Best-effort mit ein
 * paar Wiederholungen über ~9s, falls das Ziel im Widerruf-Moment kurz weg ist.
 * Die DAUERHAFTE Zustellung über lange Offline-Zeiten leistet der Backoff-Treiber
 * (`flushPendingContactRevokes`) + der Kind-Pull — nicht diese eine WS-Sitzung.
 */
export function relayToInbox(targetId: string, message: Record<string, unknown>): void {
  if (!targetId) return;
  if (typeof WebSocket === "undefined" || typeof location === "undefined") return;
  try {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${proto}://${location.host}/ws-signal`);
    const text = JSON.stringify(message);
    const delays = [0, 1500, 4000, 9000];
    const timers: ReturnType<typeof setTimeout>[] = [];
    const send = () => {
      try { if (ws.readyState === WebSocket.OPEN) ws.send(text); } catch { /* ignore */ }
    };
    ws.onopen = () => {
      try { ws.send(JSON.stringify({ type: "join", roomId: `inbox:${targetId}` })); } catch { /* ignore */ }
      for (const d of delays) timers.push(setTimeout(send, d));
      timers.push(setTimeout(() => { try { ws.close(); } catch { /* ignore */ } }, delays[delays.length - 1] + 1500));
    };
    ws.onerror = () => {
      for (const t of timers) clearTimeout(t);
      try { ws.close(); } catch { /* ignore */ }
    };
  } catch { /* best-effort */ }
}

/**
 * Relayed EINEN Widerruf (child+contact) an Kind UND Anrufer. Frisch signiert:
 *  (a) ans Kind „child_contact_revoked" — das Kind prüft die Verwalter-Signatur und
 *      entfernt den Kontakt (sein Empfänger-Gate verwirft danach jeden Anruf/jede
 *      Nachricht dieses Kontakts) und quittiert (`child_contact_revoked_ack`).
 *  (b) an den Anrufer „call_permit_revoked" — ein ehrlicher Anrufer löscht den
 *      Schein und versucht nicht mehr zu wecken (signiert + ID-gebunden, 454cg).
 */
async function relayRevokeFor(
  signingKey: SigningKey, guardianId: string, guardianJwk: JsonWebKey, childId: string, contactId: string,
): Promise<void> {
  const ts = new Date().toISOString();
  // Signatur deckt child + Aktion + Kontakt + Zeit — das Kind bindet den Widerruf
  // eindeutig auf genau diesen Kontakt und verwirft Fälschungen.
  let childSig: string;
  try { childSig = await signData(signingKey, childId + "revoke_contact_child" + contactId + ts); }
  catch { return; }
  relayToInbox(childId, {
    type: "child_contact_revoked",
    parent_id: guardianId,
    // 467: Verwalter-Key mitschicken (self-zertifizierend), falls das Kind den
    // Verwalter nicht als Kontakt kennt — sonst scheiterte die Widerruf-Signatur-
    // prüfung still und der Kontakt bliebe trotz Widerruf bestehen.
    parent_public_key_jwk: guardianJwk,
    child_id: childId,
    contact_device_id: contactId,
    signature: childSig,
    timestamp: ts,
  });
  // Eigene, distinkte Aktion, damit Kind- und Anrufer-Signatur nicht vertauschbar
  // sind. Der Anrufer kennt den Verwalter nicht — der Verwalter-Schlüssel reist
  // selbst-zertifizierend mit, der Anrufer rechnet ihn gegen die ID nach (454cg).
  let callerSig: string;
  try { callerSig = await signData(signingKey, childId + "revoke_call_permit" + contactId + ts); }
  catch { callerSig = ""; }
  relayToInbox(contactId, {
    type: "call_permit_revoked",
    parent_id: guardianId,
    parent_public_key_jwk: guardianJwk,
    child_id: childId,
    contact_device_id: contactId,
    signature: callerSig,
    timestamp: ts,
  });
}

/**
 * 454cx: Meldet einen Widerruf an und stellt ihn sofort zu. Der Widerruf wird
 * dauerhaft gemerkt (Hold) und sofort relayed; bleibt das Kind offline, holen ihn
 * der Backoff-Treiber (`flushPendingContactRevokes`) und der Kind-Pull nach.
 */
export async function notifyContactRevoked(
  grants: Array<{ childId: string; contactId?: string }>,
): Promise<void> {
  const seen = new Set<string>();
  for (const g of grants) {
    if (!g.childId || !g.contactId) continue;
    const k = g.childId + "|" + g.contactId;
    if (seen.has(k)) continue;
    seen.add(k);
    enqueuePendingContactRevoke(g.childId, g.contactId);
  }
  await flushPendingContactRevokes();
}

/**
 * 454cx: Stellt offene, gehaltene Widerrufe (erneut) zu. Vom Backoff-Treiber
 * (App.tsx) in wachsenden Abständen aufgerufen und beim Kind-Pull
 * (`child_pull_contact_revokes`) — dann auf das anfragende Kind gefiltert. No-op
 * ohne offene Widerrufe oder ohne Identität.
 */
export async function flushPendingContactRevokes(forChildId?: string): Promise<void> {
  const pending = loadPendingContactRevokes().filter(
    (p) => !forChildId || p.childId === forChildId,
  );
  if (!pending.length) return;
  const id = loadIdentity();
  if (!id?.deviceId) return;
  let signingKey: SigningKey;
  try { signingKey = getSigningKey(id); } catch { return; }
  for (const p of pending) {
    await relayRevokeFor(signingKey, id.deviceId, id.publicKeyJwk, p.childId, p.contactId);
  }
}

// ── Verwalter-Freigabe ans Kind pushen (gemeinsamer Pfad) ────────────────────

/**
 * Gibt einen Kontakt beim Kind frei: signiert die Freigabe, stellt den
 * Anruf-Erlaubnis-Schein (84a) aus, merkt die Freigabe lokal (Basis für die
 * Erneuerung) und pusht sie über `/child-settings/approve-contact` ans
 * Kind-Gerät (markiert ihn dort guardians-genehmigt).
 *
 * Gemeinsam genutzt von:
 * - Verwalter-Inbox: fremde Anfrage annehmen (FamilyTab).
 * - „Beim Kind einfügen" im Kontakt-Profil (Aufgabe 81) — eigener Kontakt
 *   direkt beim Kind eingesetzt, ohne Umweg über die Inbox.
 *
 * Der Server verifiziert die Verwalter-Signatur und dass `parent_id` ein
 * Verwalter des Kindes ist — die eigentliche Schutzgrenze liegt also serverseitig.
 */
export async function approveContactForChild(args: {
  signingKey: SigningKey;
  guardianId: string;
  childId: string;
  contactDeviceId: string;
  contactDisplayName: string;
  contactPublicKeyJwk?: JsonWebKey | null;
  /**
   * 368c: Identitäts-Public-Key des Kindes (PWCv1-Anker, aus
   * `linked_children[].public_key_jwk`). Damit wird der Kontakt-Anzeigename
   * Ende-zu-Ende fürs Kind verschlüsselt, sodass der Server ihn nicht im
   * Klartext zu sehen bekommt. Fehlt er, wird der Name weggelassen (das Kind
   * fällt auf die Kontakt-ID zurück) — niemals als Klartext gesendet.
   */
  childPublicKeyJwk?: JsonWebKey | null;
}): Promise<void> {
  const { signingKey, guardianId, childId, contactDeviceId, contactDisplayName, contactPublicKeyJwk, childPublicKeyJwk } = args;
  // 454cx: Eine (erneute) Freigabe macht einen gehaltenen Widerruf für genau diesen
  // child+contact gegenstandslos — sonst würde das Verwalter-Gerät dem Kind weiter
  // „entfernen" zustellen, obwohl es den Kontakt gerade wieder erlaubt.
  removePendingContactRevoke(childId, contactDeviceId);
  const ts = new Date().toISOString();
  const sig = await signData(signingKey, childId + 'approve_contact' + contactDeviceId + ts);
  // 454ar: stabilen Widerruf-Code der Freigabe wiederverwenden (oder neu erzeugen),
  // damit jeder ausgestellte Schein denselben rid trägt und sofort sperrbar bleibt.
  const existingGrant = loadCallGrants().find((g) => g.childId === childId && g.contactId === contactDeviceId);
  const rid = existingGrant?.rid ?? genRid();
  const callPermit = await buildCallPermit(signingKey, guardianId, childId, contactDeviceId, rid);
  let displayNameEncrypted = '';
  if (childPublicKeyJwk && contactDisplayName) {
    try {
      displayNameEncrypted = await encryptGuardianSettingPayload(childId, childPublicKeyJwk, contactDisplayName);
    } catch {
      displayNameEncrypted = '';
    }
  }
  // 467: Den eigenen Verwalter-Public-Key mitschicken. Das Kind kennt den
  // Verwalter oft NICHT als Kontakt — dann scheiterte die Signaturprüfung still
  // und der Kontakt kam nie an. Der Schlüssel ist self-zertifizierend an die
  // Verwalter-ID gebunden (Fingerabdruck = ID), das Kind rechnet das nach
  // (resolveGuardianPublicKey → isKeySelfCertifying), bevor es ihn nutzt.
  const me = loadIdentity();
  const parentPublicKeyJwk = me && me.deviceId === guardianId ? me.publicKeyJwk : null;
  const resp = await fetch("/child-settings/approve-contact", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      parent_id: guardianId,
      child_id: childId,
      contact_device_id: contactDeviceId,
      display_name_encrypted: displayNameEncrypted,
      contact_public_key_jwk: contactPublicKeyJwk ?? null,
      parent_public_key_jwk: parentPublicKeyJwk,
      call_permit: callPermit,
      signature: sig,
      timestamp: ts,
    }),
  });
  // 467: Lehnt der Server die Freigabe ab (Rate-Limit, Signatur-Versatz,
  // not_guardian …), darf sie NICHT als Erfolg gelten — sonst zeigt das
  // Verwalter-Gerät „freigegeben", merkt die Freigabe lokal als erteilt und
  // erneuert ab da Scheine, während beim Kind NIE ein Kontakt ankommt (genau
  // der gemeldete Befund). Hart abbrechen, bevor irgendetwas lokal als erteilt
  // festgehalten wird; die aufrufenden UIs (FamilyTab „Kontakte freigeben",
  // ContactDetailModal „Beim Kind einfügen", Inbox-Annehmen) fangen den Fehler
  // und zeigen ihn an.
  if (!resp.ok) {
    throw new Error(`approve-contact fehlgeschlagen: HTTP ${resp.status}`);
  }
  // Erst NACH bestätigter Server-Annahme die Freigabe lokal merken (Basis für die
  // Schein-Erneuerung). So bleibt kein „Phantom-Grant" einer abgelehnten Freigabe
  // zurück, der die Liste fälschlich als „schon freigegeben" markieren würde.
  recordCallGrant({
    childId,
    contactId: contactDeviceId,
    contactDisplayName,
    contactPublicKeyJwk: contactPublicKeyJwk ?? undefined,
    rid,
  });
  // 368l: Den Klartext-Namen NUR lokal + geräte-synchron festhalten — der Server
  // hält vom Verlauf nur Art + Datum (368g). JOIN über die Server-Audit-ID.
  if (contactDisplayName) {
    try {
      const data = await resp.json();
      if (typeof data?.audit_id === "number") {
        recordGuardianAudit({
          auditId: data.audit_id,
          childId,
          guardianId,
          kategorie: "contact_approval",
          aktion: "approve_contact",
          detail: contactDisplayName,
          zeitstempel: ts,
        });
      }
    } catch { /* keine audit_id lesbar — Anzeige fällt auf reine Art zurück */ }
  }
}
