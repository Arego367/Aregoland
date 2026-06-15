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

import { signData, type SigningKey } from "@/app/auth/crypto";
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
   * 454ar: Stabiler, unkenntlicher Widerruf-Code (zufällige 128-Bit-Hex, pro
   * child+contact konstant über alle Erneuerungen). Wandert in den signierten
   * Schein. Sperrt der Verwalter ihn am Server (revoked_call_permits), gilt der
   * Schein SOFORT als ungültig — auch offline, ohne dass der Server erfährt,
   * wer wen anrufen darf. Fehlt er (Alt-Schein vor 454ar), bleibt es beim
   * Ablauf über die Gültigkeit.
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

// ── Sofort-Widerruf am Server (454ar) ────────────────────────────────────────
//
// Bisher wirkte ein Widerruf nur über „Erneuerung stoppen → Schein läuft (bis zu
// 14 Tage) ab". Das ließ einen bösartigen Anrufer ein AUSGESCHALTETES Kind in
// diesem Fenster noch wecken. 454ar schließt das: der Verwalter meldet dem Server
// den unkenntlichen Widerruf-Code (rid) des Scheins; der Server merkt sich NUR
// „dieser Code ist ungültig" (keine Kontaktliste, nicht wer-mit-wem) und lehnt den
// Anruf-Weckruf mit diesem Schein ab dann sofort ab — auch offline. Der lokale
// Widerruf (Erneuerung stoppt) wirkt unabhängig vom Netz; dies ist die Sofort-Wirkung.

const PENDING_REVOKES_KEY = "aregoland_pending_call_revokes";

interface PendingRevoke { childId: string; rid: string; }

function loadPendingRevokes(): PendingRevoke[] {
  try {
    const raw = localStorage.getItem(PENDING_REVOKES_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}

function savePendingRevokes(list: PendingRevoke[]): void {
  try {
    if (list.length) localStorage.setItem(PENDING_REVOKES_KEY, JSON.stringify(list));
    else localStorage.removeItem(PENDING_REVOKES_KEY);
  } catch { /* ignore */ }
}

/** Schickt EINEN Widerruf-Code an den Server. true = erledigt (Erfolg ODER dauerhaft
 *  sinnlos) → nicht erneut versuchen; false = nur VORÜBERGEHEND gescheitert → im
 *  Wiederhol-Puffer behalten (454bg). */
async function postRevoke(
  signingKey: SigningKey, guardianId: string, childId: string, rid: string, publicKeyJwk: JsonWebKey,
): Promise<boolean> {
  const ts = new Date().toISOString();
  const sig = await signData(signingKey, childId + "revoke_contact" + rid + ts);
  const resp = await fetch("/child-settings/revoke-contact", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // 417r-Muster: den selbst-zertifizierenden Public-Key mitschicken, damit der
    // Server den Verwalter auch dann bestätigt, wenn dessen Schlüssel gerade nicht
    // live im WS bewiesen ist (Nachhol-Lauf beim App-Start vor dem WS-Login, 454bg).
    body: JSON.stringify({
      parent_id: guardianId, child_id: childId, rid, signature: sig, timestamp: ts,
      parent_public_key_jwk: publicKeyJwk,
    }),
  });
  if (resp.ok) return true;
  if (resp.status >= 400 && resp.status < 500) {
    // 454bg: NICHT jeden 4xx als „erledigt" werten. invalid_signature (Schlüssel
    // gerade nicht prüfbar), timestamp_expired und 429 (Rate-Limit) sind
    // VORÜBERGEHEND und lösen sich beim nächsten Lauf — sonst ginge der Widerruf
    // still verloren und das Offline-Fenster bliebe offen. Alles andere
    // (child_not_found, not_guardian, Alt-Server ohne Endpoint) ist dauerhaft.
    const code = await resp.json()
      .then((e) => (e && typeof e === "object" ? (e as { error?: string }).error : null))
      .catch(() => null);
    const transient = resp.status === 429 || code === "invalid_signature" || code === "timestamp_expired";
    return !transient;
  }
  return false; // 5xx → erneut versuchen
}

/**
 * 454ar: Meldet dem Server, dass diese Anruf-Scheine SOFORT ungültig sind. Der
 * unkenntliche rid landet in der Server-Sperrliste, ohne dass der Server Kind↔Kontakt
 * erfährt. Holt zuerst hängengebliebene Widerrufe nach (Wiederhol-Puffer), damit der
 * Widerruf auch dann greift, wenn der Verwalter beim Auslösen kurz offline war.
 * Best-effort: scheitert das Netz, bleibt der rid im Puffer und wird beim nächsten
 * Aufruf bzw. App-Start (flushPendingCallRevokes) nachgeholt.
 */
export async function revokeCallGrantsOnServer(
  grants: Array<{ childId: string; contactId?: string; rid?: string }>,
): Promise<void> {
  const id = loadIdentity();
  if (!id?.deviceId) return;
  let signingKey: SigningKey;
  try { signingKey = getSigningKey(id); } catch { return; }

  const queue: PendingRevoke[] = [...loadPendingRevokes()];
  for (const g of grants) {
    if (g.rid) queue.push({ childId: g.childId, rid: g.rid });
  }
  // Pro (childId,rid) nur einmal.
  const seen = new Set<string>();
  const unique = queue.filter((q) => {
    if (!q.childId || !q.rid) return false;
    const k = q.childId + "|" + q.rid;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  const stillPending: PendingRevoke[] = [];
  for (const q of unique) {
    try {
      const done = await postRevoke(signingKey, id.deviceId, q.childId, q.rid, id.publicKeyJwk);
      if (!done) stillPending.push(q);
    } catch {
      stillPending.push(q);
    }
  }
  savePendingRevokes(stillPending);
}

/** 454ar: Beim App-Start hängengebliebene Server-Widerrufe nachholen (No-op ohne Puffer). */
export async function flushPendingCallRevokes(): Promise<void> {
  if (!loadPendingRevokes().length) return;
  await revokeCallGrantsOnServer([]);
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
  const ts = new Date().toISOString();
  const sig = await signData(signingKey, childId + 'approve_contact' + contactDeviceId + ts);
  // 454ar: stabilen Widerruf-Code der Freigabe wiederverwenden (oder neu erzeugen),
  // damit jeder ausgestellte Schein denselben rid trägt und sofort sperrbar bleibt.
  const existingGrant = loadCallGrants().find((g) => g.childId === childId && g.contactId === contactDeviceId);
  const rid = existingGrant?.rid ?? genRid();
  const callPermit = await buildCallPermit(signingKey, guardianId, childId, contactDeviceId, rid);
  recordCallGrant({
    childId,
    contactId: contactDeviceId,
    contactDisplayName,
    contactPublicKeyJwk: contactPublicKeyJwk ?? undefined,
    rid,
  });
  let displayNameEncrypted = '';
  if (childPublicKeyJwk && contactDisplayName) {
    try {
      displayNameEncrypted = await encryptGuardianSettingPayload(childId, childPublicKeyJwk, contactDisplayName);
    } catch {
      displayNameEncrypted = '';
    }
  }
  const resp = await fetch("/child-settings/approve-contact", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      parent_id: guardianId,
      child_id: childId,
      contact_device_id: contactDeviceId,
      display_name_encrypted: displayNameEncrypted,
      contact_public_key_jwk: contactPublicKeyJwk ?? null,
      call_permit: callPermit,
      signature: sig,
      timestamp: ts,
    }),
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
