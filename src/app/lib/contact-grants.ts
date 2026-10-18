/**
 * Verwalter-gesteuerte Kontakt-Freigaben fürs Kind (Kinderschutz, 550a).
 *
 * Der Signaling-Server darf NICHT wissen, wer mit wem befreundet ist
 * („wer mit wem"-Versprechen) und speichert NICHTS. Darum liegt das Anruf-Gate
 * allein auf dem Empfänger-Gerät: ANRUF ist für ALLE kontakte-only (Aras 550q) —
 * ein Fremder kommt nie durch (stiller Abwurf), egal welche FSK-Stufe. Nur ein
 * EUDI-FSK-16+-Konto kann die Fremd-Erreichbarkeit selbst freischalten (zum
 * Live-Gang global aus). Siehe `shouldDropIncomingFrom`/`strangerCallsAllowed`
 * in menschen-unknown.ts und das Geräte-Gate der nativen Hülle (native-call-gate.ts,
 * CallContactsStore.kt). Die frühere „ab FSK 12 entscheidet das Kind selbst"-Linie
 * (550a/550f) ist mit 550q ersetzt.
 *
 * Die früheren Anruf-Erlaubnis-Scheine (84a) sind mit 550a ENTFERNT (Aras: „keine
 * Erlaubnis-Zettel, Server speichert nichts"). Geblieben sind nur:
 * - `approveContactForChild` — fügt einen Kontakt beim Kind ein (Hold-und-Pull über
 *   die Verwalter-Outbox, kein Server-Speicher).
 * - `aregoland_call_grants` — Verwalter-Bookkeeping, welche Kontakte einem Kind
 *   freigegeben sind (UI-Status, Widerruf-Basis).
 * - Kontakt-Entzug (`notifyContactRevoked`) — Hold-und-Pull-Widerruf ans Kind, das
 *   den Kontakt entfernt; danach verwirft sein Gate jeden Anruf/jede Nachricht.
 *
 * Der Speicher-Schlüssel heißt weiter `aregoland_call_grants` und die Typen/Getter
 * weiter `CallGrant`/`loadCallGrants`: der Schlüssel liegt auf echten Verwalter-
 * Geräten, ein Umbenennen ohne Migration würde ihr Bookkeeping stillschweigend
 * verlieren (die UI zeigte „nicht freigegeben", ein Entzug fände nichts mehr zum
 * Widerrufen). Nur der Datei-Name ist gewandert — „permits" beschrieb die
 * ausgebaute Schein-Mechanik, „grants" die gebliebene Freigabe.
 */

import { logGuardianAnswerOut } from "@/app/lib/guardian-bridge-diag";
import type { ShareableName } from "@/app/lib/shareable-name";
import {
  signData,
  verifyAnyIdentitySignature,
  type SigningKey,
} from "@/app/auth/crypto";
import { isKeySelfCertifying } from "@/app/lib/learned-identity-keys";
import { loadIdentity, getSigningKey } from "@/app/auth/identity";
import { encryptGuardianSettingPayload } from "@/app/lib/guardian-settings-crypto";
import { noteGuardianAction } from "@/app/lib/guardian-audit-notify";
import { sendGuardianDelivery, removeGuardianDelivery, contactDeliveryKey } from "@/app/lib/guardian-delivery-outbox";
import { contactApprovalSignedData } from "@/app/lib/guardian-grant-signing";
import { relayToInbox } from "@/app/lib/inbox-relay";
import { ownChildGivenName } from "@/app/lib/guardian-children";
import { readLocalList, writeLocalList, localKey } from "@/app/lib/local-store";
import { definePot, registerSyncPot, syncUpsert, syncRemove } from "@/app/lib/sync-engine";
import { isResurrection } from "@/app/lib/device-sync-tombstones";

/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const GRANTS_KEY = localKey("aregoland_call_grants", { travels: "pot", pot: "call_grant" });

/**
 * 1707: Die Freigaben reisen. Bis hierher lagen sie nur auf dem Verwalter-Gerät,
 * auf dem freigegeben wurde — der zweite Verwalter sah keine, und zurücknehmen
 * konnte er darum auch keine (1707k). Zwei Wege füllen die Liste jetzt: der
 * Geräte-Abgleich für die eigenen Geräte (dieser Topf) und die Rückmeldung des
 * Kindes für jeden Verwalter ({@link adoptReportedGrant}, `child-guardian-state.ts`).
 * LWW über `issuedAt`, ein Zurücknehmen hinterlässt eine Lösch-Notiz.
 */
const POT_GRANT = definePot<CallGrant>("call_grant");

function grantId(childId: string, contactId: string): string {
  return childId && contactId ? `${childId}|${contactId}` : "";
}

// ── Verwalter-Seite: erteilte Freigaben merken (UI-Status, Widerruf-Basis) ────

export interface CallGrant {
  childId: string;
  contactId: string;
  contactDisplayName?: string;
  contactPublicKeyJwk?: JsonWebKey;
  /** Zeitpunkt der Freigabe (Unix-ms). */
  issuedAt: number;
}

export function loadCallGrants(): CallGrant[] {
  return readLocalList<CallGrant>(GRANTS_KEY);
}

/**
 * 1445: Der Aufruf warf bis dahin ungefangen — ein voller Speicher riss beim
 * Freigeben oder Zurücknehmen eines Kontakts die ganze Oberfläche mit
 * (`AppErrorBoundary`). Jetzt sagt er es: `false` = die Liste liegt nicht so da.
 * WICHTIG bei der Richtung: Beim WEGNEHMEN einer Freigabe bleibt die alte Liste
 * stehen, die Freigabe gilt also weiter, obwohl der Verwalter sie für aufgehoben
 * hält (**R1**, **R2**, **P1**). Genau darum darf hier nichts geschluckt werden.
 */
function saveCallGrants(list: CallGrant[]): boolean {
  return writeLocalList(GRANTS_KEY, list);
}

/** Hält eine erteilte Freigabe fest (idempotent pro child+contact, frischer issuedAt). */
function recordCallGrant(grant: Omit<CallGrant, "issuedAt"> & { issuedAt?: number }): boolean {
  if (!grant.childId || !grant.contactId) return false;
  const stored: CallGrant = {
    childId: grant.childId,
    contactId: grant.contactId,
    contactDisplayName: grant.contactDisplayName,
    contactPublicKeyJwk: grant.contactPublicKeyJwk,
    issuedAt: grant.issuedAt ?? Date.now(),
  };
  if (!putCallGrant(stored)) return false;
  syncUpsert(POT_GRANT, stored);
  return true;
}

/** Schreibt eine Freigabe, OHNE zu verteilen. */
function putCallGrant(grant: CallGrant): boolean {
  const list = loadCallGrants().filter(
    (g) => !(g.childId === grant.childId && g.contactId === grant.contactId),
  );
  list.push(grant);
  return saveCallGrants(list);
}

/** Entfernt eine Freigabe, OHNE zu verteilen. `false` = sie steht noch da. */
function dropCallGrant(childId: string, contactId: string): boolean {
  return saveCallGrants(loadCallGrants().filter((g) => !(g.childId === childId && g.contactId === contactId)));
}

/**
 * Entfernt eine Freigabe (Verwalter nimmt einen freigegebenen Kontakt zurück).
 * `false` = die Freigabe steht noch da (1445).
 */
export function removeCallGrant(childId: string, contactId: string): boolean {
  if (!dropCallGrant(childId, contactId)) return false;
  syncRemove(POT_GRANT, grantId(childId, contactId));
  return true;
}

/**
 * 1707: Was das Kind über eine Freigabe zurückmeldet, in die eigene Liste
 * übernehmen. `atMs` ist der Zeitpunkt, den der handelnde Verwalter
 * unterschrieben hat — beim Freigeben wie beim Zurücknehmen. Ein älterer Stand
 * überschreibt nie einen neueren, in keiner Richtung. `true`, wenn sich die
 * Liste geändert hat.
 */
export function adoptReportedGrant(report: {
  childId: string;
  contactId: string;
  granted: boolean;
  atMs: number;
  contactDisplayName?: string;
  contactPublicKeyJwk?: JsonWebKey;
}): boolean {
  const { childId, contactId, granted, atMs } = report;
  const id = grantId(childId, contactId);
  if (!id || !Number.isFinite(atMs) || atMs <= 0) return false;
  const existing = loadCallGrants().find((g) => g.childId === childId && g.contactId === contactId);
  if (granted) {
    if (existing && existing.issuedAt >= atMs) return false;
    if (isResurrection(POT_GRANT, id, atMs)) return false;
    const stored: CallGrant = {
      childId,
      contactId,
      contactDisplayName: report.contactDisplayName || existing?.contactDisplayName,
      contactPublicKeyJwk: report.contactPublicKeyJwk ?? existing?.contactPublicKeyJwk,
      issuedAt: atMs,
    };
    if (!putCallGrant(stored)) return false;
    syncUpsert(POT_GRANT, stored);
    return true;
  }
  if (!existing || existing.issuedAt > atMs) return false;
  if (!dropCallGrant(childId, contactId)) return false;
  syncRemove(POT_GRANT, id, atMs);
  return true;
}

let grantSyncWired = false;

/**
 * Meldet die Freigaben am Geräte-Abgleich an (1707). `isMyChild` kommt als
 * Parameter: `guardian-children` hängt über die Kontakte schon an dieser Datei,
 * ein Import zurück schlösse den Kreis. Aufgerufen von `initGuardianMirrorSync`.
 */
export function initCallGrantSync(isMyChild: (childId: string) => boolean): void {
  if (grantSyncWired) return;
  grantSyncWired = true;
  registerSyncPot<CallGrant>({
    pot: POT_GRANT,
    idOf: (g) => grantId(g?.childId ?? "", g?.contactId ?? ""),
    updatedAtOf: (g) => (Number.isFinite(g?.issuedAt) ? new Date(g.issuedAt).toISOString() : ""),
    // Nur für eigene Kinder — ein entferntes Kind kommt über ein
    // Geschwister-Gerät nicht zurück (**R6**).
    accept: (g) => !!g && typeof g.contactId === "string" && isMyChild(g.childId),
    applyUpsert: (g) => {
      const existing = loadCallGrants().find((x) => x.childId === g.childId && x.contactId === g.contactId);
      if (existing && existing.issuedAt >= g.issuedAt) return false;
      return putCallGrant(g);
    },
    applyRemove: (id) => {
      const [childId, contactId] = id.split("|");
      const had = loadCallGrants().some((g) => g.childId === childId && g.contactId === contactId);
      return had && dropCallGrant(childId, contactId);
    },
    readState: loadCallGrants,
    afterApply: (applied, removed) => {
      if ((applied.length || removed.length) && typeof window !== "undefined") {
        window.dispatchEvent(new Event(CALL_GRANTS_UPDATED_EVENT));
      }
    },
  });
}

/** Feuert, wenn Freigaben von außen (eigenes Gerät oder Kind) hereinkamen. */
export const CALL_GRANTS_UPDATED_EVENT = "aregoland-call-grants-updated";

/**
 * 454i: Entfernt ALLE Freigaben dieses Kontakts über ALLE Kinder — fürs Entfernen
 * oder Blockieren eines Kontakts. Die Anruf-Freigabe soll die Kontakt-Beziehung
 * nicht überleben. Gibt die entfernten Freigaben zurück (Basis für die gezielte
 * Widerruf-Zustellung pro Kind). Auf Nicht-Verwalter-Geräten ein No-op.
 */
export function removeCallGrantsForContact(contactId: string): CallGrant[] {
  if (!contactId) return [];
  const all = loadCallGrants();
  const removed = all.filter((g) => g.contactId === contactId);
  if (removed.length && saveCallGrants(all.filter((g) => g.contactId !== contactId))) {
    for (const g of removed) syncRemove(POT_GRANT, grantId(g.childId, g.contactId));
  }
  return removed;
}

/**
 * 1707: Tilgt lokal jede Freigabe, deren Kind-Gerät `match` trifft — für ein
 * Kind, das nicht mehr zu diesem Konto gehört. Seit die Freigaben reisen, stehen hier auch die eines
 * ANDEREN Verwalters, samt Name und Schlüssel seines Kontakts; wer nicht mehr
 * Verwalter ist, behält sie nicht (**R6**). Keine Lösch-Notiz: die
 * Schwester-Geräte räumen aus demselben Anlass selbst, und angenommen wird dort
 * ohnehin nur für ein eigenes Kind.
 */
export function dropCallGrantsForChildren(match: (childId: string) => boolean): number {
  const all = loadCallGrants();
  const rest = all.filter((g) => !match(g.childId));
  if (rest.length === all.length) return 0;
  return saveCallGrants(rest) ? all.length - rest.length : 0;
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
// 550a: Einen ablaufenden Schein als Backstop gibt es nicht mehr — der Widerruf gilt,
// sobald das Kind ihn entgegennimmt, und wird bis dahin gehalten. „Server weiß nicht,
// wer mit wem" bleibt gewahrt: der Relay leitet nur durch, speichert nichts.

/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const PENDING_CONTACT_REVOKES_KEY = localKey("aregoland_pending_contact_revokes", {
  stays: "transport",
  why: "Noch unquittierte Kontakt-Widerrufe, die dieses Verwalter-Gerät ans Kind zustellt.",
});

/** Ein vom Verwalter gehaltener, noch nicht quittierter Kontakt-Widerruf. Die
 *  Signatur wird bei jeder Zustellung frisch erzeugt (das Kind prüft keine
 *  Zeit-Frische), darum genügt es, child+contact+Zeitpunkt zu speichern. */
export interface PendingContactRevoke {
  childId: string;
  contactId: string;
  /** Zeitpunkt des Widerrufs (Unix-ms) — nur fürs Protokoll/Backoff-Start. */
  createdAt: number;
}

function loadPendingContactRevokes(): PendingContactRevoke[] {
  return readLocalList<PendingContactRevoke>(PENDING_CONTACT_REVOKES_KEY);
}

/**
 * 1445: `false` = der Widerruf ist nicht dauerhaft vorgemerkt. Er bleibt diese
 * Sitzung über in Reichweite (Nachhol-Brett in `local-store.ts`), damit
 * `hasPendingContactRevokes()` nicht „nichts offen" meldet und der Backoff ihn
 * weiter zustellt. Ein still verschwundener Widerruf ließe eine Freigabe
 * bestehen, die der Verwalter für aufgehoben hält (**R1**, **R2**).
 */
function savePendingContactRevokes(list: PendingContactRevoke[]): boolean {
  return writeLocalList(PENDING_CONTACT_REVOKES_KEY, list);
}

export function hasPendingContactRevokes(): boolean {
  return loadPendingContactRevokes().length > 0;
}

/** Merkt einen Widerruf dauerhaft vor (idempotent pro child+contact). */
function enqueuePendingContactRevoke(childId: string, contactId: string): boolean {
  if (!childId || !contactId) return false;
  const list = loadPendingContactRevokes();
  if (list.some((p) => p.childId === childId && p.contactId === contactId)) return true;
  list.push({ childId, contactId, createdAt: Date.now() });
  return savePendingContactRevokes(list);
}

/**
 * Entfernt einen gehaltenen Widerruf — aufgerufen, wenn das Kind ihn quittiert
 * (`child_contact_revoked_ack`) ODER der Kontakt erneut freigegeben wird (dann ist
 * der Widerruf gegenstandslos). Danach hört das Verwalter-Gerät auf, ihn zuzustellen.
 */
function removePendingContactRevoke(childId: string, contactId: string): void {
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
  delivery_at?: unknown;
}): Promise<void> {
  const childId = typeof msg?.child_id === "string" ? msg.child_id : null;
  const deliveryAt = typeof msg?.delivery_at === "string" && REVOKE_DELIVERY_AT_RE.test(msg.delivery_at) ? msg.delivery_at : "";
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
  // Id↔key binding: the delivered key MUST yield the child. 1949: through the
  // canonical answer — the raw comparison that stood here judged the FORMAT of
  // the id, so a stock `AC-` child could never clear its own revoke.
  if (!(await isKeySelfCertifying(childId, childJwk))) {
    console.warn("[454dc] child_contact_revoked_ack: fremder Schlüssel unter der Kind-Kennung — Quittung verworfen");
    return;
  }
  const valid = await verifyAnyIdentitySignature(
    childJwk,
    signature,
    contactRevokeAckSignedData(childId, contactId, timestamp, deliveryAt),
  );
  if (!valid) {
    console.warn("[454dc] child_contact_revoked_ack mit ungültiger Signatur verworfen");
    return;
  }
  // 2943 D11: a stamped ack names the held revoke it answers (the guardian's
  // own createdAt, sent as delivery_at) — no child clock is compared with the
  // guardian's. An ack for an older revoke of the same contact clears nothing.
  if (deliveryAt) {
    if (deliveryAt !== String(held.createdAt)) {
      console.warn("[454dc] child_contact_revoked_ack: Quittung für einen anderen Widerruf — verworfen");
      return;
    }
    removePendingContactRevoke(childId, contactId);
    return;
  }
  // Unstamped ack (child on an older version): the old comparison stays.
  const ackTime = Date.parse(timestamp);
  if (Number.isFinite(ackTime) && ackTime < held.createdAt) {
    console.warn("[454dc] child_contact_revoked_ack: Zeitstempel vor aktuellem Widerruf — Replay verworfen");
    return;
  }
  removePendingContactRevoke(childId, contactId);
}

const REVOKE_DELIVERY_AT_RE = /^\d{1,16}$/;

/**
 * 2943 D11: what the child signs in its revoke ack. With the package stamp
 * (`delivery_at` = the guardian's createdAt of the held revoke) it is bound in;
 * without it (older guardian) the string is the old one.
 */
export function contactRevokeAckSignedData(childId: string, contactId: string, timestamp: string, deliveryAt: string): string {
  return deliveryAt
    ? childId + "revoke_contact_child_ack" + contactId + timestamp + "|" + deliveryAt
    : childId + "revoke_contact_child_ack" + contactId + timestamp;
}

/** 2943 D11: the child side — normalises an incoming `delivery_at`. */
export function revokeDeliveryAt(raw: unknown): string {
  return typeof raw === "string" && REVOKE_DELIVERY_AT_RE.test(raw) ? raw : "";
}

// ── Relay-Zustellung (reine Server-Vermittlung, kein Speicher) ────────────────

// 483h: relayToInbox lebt in `inbox-relay.ts` (zyklusfrei für
// guardian-delivery-outbox.ts) und wird oben importiert, weil relayRevokeFor es
// nutzt. Die frühere Re-Export-Zeile ist weg — wer nur den Relay braucht,
// importiert ihn direkt aus `inbox-relay.ts`.

/**
 * Relayed EINEN Kontakt-Widerruf (child+contact) ans Kind. Frisch signiert: das Kind
 * prüft die Verwalter-Signatur und entfernt den Kontakt (sein Empfänger-Gate verwirft
 * danach jeden Anruf/jede Nachricht dieses Kontakts) und quittiert
 * (`child_contact_revoked_ack`).
 *
 * 550a: Die frühere zweite Zustellung an den Anrufer (`call_permit_revoked`) entfällt
 * — es gibt keine Anruf-Erlaubnis-Scheine mehr, die der Anrufer löschen müsste. Der
 * Schutz ist allein das Kind-Gate: ist der Kontakt beim Kind entfernt, verwirft das
 * Gate jeden weiteren Anruf — egal was der Anrufer noch versucht.
 */
async function relayRevokeFor(
  signingKey: SigningKey, guardianId: string, guardianJwk: JsonWebKey, childId: string, contactId: string,
  createdAt?: number,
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
    // 2943 D11: names the held revoke; the child signs it back into its ack.
    ...(typeof createdAt === "number" && Number.isFinite(createdAt) ? { delivery_at: String(createdAt) } : {}),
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
    // 835: Eine noch nicht quittierte FREIGABE-Zustellung für genau diesen
    // child+contact ist mit dem Widerruf gegenstandslos — sie muss aus der
    // Verwalter-Outbox raus. Sonst stellt das Verwalter-Gerät sie endlos weiter zu:
    // das Kind verwirft sie seit dem Replay-Schutz (guardian-grant-ledger.ts) als zu
    // alten Stand und quittiert sie nie, der Eintrag bliebe für immer hängen (nur bei
    // offline erteilter, nie zugestellter Freigabe möglich; eine schon quittierte ist
    // ohnehin weg). Symmetrisch zu removePendingContactRevoke beim (Re-)Freigeben.
    removeGuardianDelivery(g.childId, contactDeliveryKey(g.contactId));
    enqueuePendingContactRevoke(g.childId, g.contactId);
    // 2955hc: a revoke takes the contact away at the child — say so where the
    // release itself is logged, with the contact's short id.
    logGuardianAnswerOut("child_contact_revoked", `queued · ${g.contactId.slice(0, 6)}`);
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
    await relayRevokeFor(signingKey, id.deviceId, id.publicKeyJwk, p.childId, p.contactId, p.createdAt);
  }
}

// ── Verwalter-Freigabe ans Kind pushen (gemeinsamer Pfad) ────────────────────

/**
 * Gibt einen Kontakt beim Kind frei: signiert die Freigabe, merkt sie lokal
 * (Verwalter-Bookkeeping) und pusht sie über `/child-settings/approve-contact` ans
 * Kind-Gerät (markiert ihn dort guardians-genehmigt). 550a: KEIN Anruf-Erlaubnis-
 * Schein mehr — das Anruf-Gate liegt allein auf dem Empfänger-Gerät (Kontaktliste).
 *
 * Gemeinsam genutzt von:
 * - Verwalter-Inbox: fremde Anfrage annehmen (FamilyTab).
 * - „Beim Kind einfügen" im Kontakt-Profil (Aufgabe 81) — eigener Kontakt
 *   direkt beim Kind eingesetzt, ohne Umweg über die Inbox.
 *
 * Der Server verifiziert die Verwalter-Signatur und dass `parent_id` ein
 * Verwalter des Kindes ist — die eigentliche Schutzgrenze liegt also serverseitig.
 */
/**
 * 2958lx: the server refused an approval because the guardian device's hourly
 * budget is used up. `retryAfterSec` = when the next one goes through (null
 * when the server did not say).
 */
export class ApprovalRateLimited extends Error {
  constructor(readonly retryAfterSec: number | null) {
    super("approve-contact: rate limited");
  }
  /** Whole minutes until the next try, at least 1 — null when unknown. */
  get minutes(): number | null {
    return this.retryAfterSec === null ? null : Math.max(1, Math.ceil(this.retryAfterSec / 60));
  }
}

export async function approveContactForChild(args: {
  signingKey: SigningKey;
  guardianId: string;
  childId: string;
  contactDeviceId: string;
  contactDisplayName: ShareableName;
  contactPublicKeyJwk?: JsonWebKey | null;
  /**
   * 368c: Identitäts-Public-Key des Kindes (PWCv1-Anker, über
   * `getChildPublicKey`). Damit wird der Kontakt-Anzeigename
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
  // 2943 D9: removed only AFTER the server accepted the approval (below) —
  // a refused re-approval left neither grant nor revoke, and the child kept
  // the contact.
  const ts = new Date().toISOString();
  // Erst verschlüsseln, DANN signieren: der Ciphertext ist Teil des signierten
  // Strings (siehe unten), muss also vorher feststehen.
  // 3329as: is the contact one of MY OWN children, the name I gave it goes —
  // its shared profile name is usually hidden, and the child saw an AL-ID.
  const nameToSend = ownChildGivenName(contactDeviceId) ?? contactDisplayName;
  let displayNameEncrypted = '';
  if (childPublicKeyJwk && nameToSend) {
    try {
      displayNameEncrypted = await encryptGuardianSettingPayload(childId, childPublicKeyJwk, nameToSend);
    } catch {
      displayNameEncrypted = '';
    }
  }
  // 3329as (Aras: „Das sollte in Diagnose Daten sichtbar sein"): a release
  // without a name says so, and why — the child will show an identifier.
  if (!displayNameEncrypted) {
    logGuardianAnswerOut('child_contact_approved', !nameToSend ? 'name_missing · no_name' : !childPublicKeyJwk ? 'name_missing · no_child_key' : 'name_missing · seal_failed');
  }
  // Der verschlüsselte Name gehört IN die Signatur. Sonst deckt sie nur
  // child+contact+Zeit ab, und der Server könnte einen ECHTEN, für dieses Kind
  // gültigen Namens-Blob aus einer ANDEREN Freigabe umhängen (er sieht alle
  // Pakete durchs Relay laufen): Blob aus „Oma" an die Freigabe für „Lena"
  // gehängt → das Kind entschlüsselt sauber und zeigt „Oma" bei Lenas ID, die
  // Signatur bliebe gültig. Der leere Ciphertext ('') wird mitsigniert — so kann
  // der Server auch dann keinen Blob nachschieben, wenn der Verwalter mangels
  // Kind-Schlüssel gar keinen Namen mitschickt.
  const sig = await signData(signingKey, contactApprovalSignedData(childId, contactDeviceId, ts, displayNameEncrypted));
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
      signature: sig,
      timestamp: ts,
    }),
  });
  // 467: Lehnt der Server die Freigabe ab (Rate-Limit, Signatur-Versatz,
  // not_guardian …), darf sie NICHT als Erfolg gelten — sonst zeigt das
  // Verwalter-Gerät „freigegeben" und merkt die Freigabe lokal als erteilt,
  // während beim Kind NIE ein Kontakt ankommt (genau der gemeldete Befund).
  // Hart abbrechen, bevor irgendetwas lokal als erteilt
  // festgehalten wird; die aufrufenden UIs (FamilyTab „Kontakte freigeben",
  // ContactDetailModal „Beim Kind einfügen", Inbox-Annehmen) fangen den Fehler
  // und zeigen ihn an.
  if (!resp.ok) {
    // 2958lx: the guardian limit slides over an hour — the server says when
    // the next approval goes through, and the card names that time.
    if (resp.status === 429) {
      const body = await resp.json().catch(() => null) as { retry_after?: unknown } | null;
      const sec = Number(body?.retry_after ?? resp.headers.get("Retry-After"));
      throw new ApprovalRateLimited(Number.isFinite(sec) && sec > 0 ? sec : null);
    }
    throw new Error(`approve-contact fehlgeschlagen: HTTP ${resp.status}`);
  }
  removePendingContactRevoke(childId, contactDeviceId);
  // Erst NACH bestätigter Server-Annahme die Freigabe lokal merken. So bleibt kein
  // „Phantom-Grant" einer abgelehnten Freigabe zurück, der die Liste fälschlich als
  // „schon freigegeben" markieren würde.
  recordCallGrant({
    childId,
    contactId: contactDeviceId,
    contactDisplayName,
    contactPublicKeyJwk: contactPublicKeyJwk ?? undefined,
    // 1707: der unterschriebene Zeitpunkt — derselbe, den das Kind zurückmeldet.
    issuedAt: Date.parse(ts),
  });
  // 483h: Kein Server-Offline-Puffer mehr (guardian_settings_sync). Die Freigabe
  // wird lokal gehalten und über den Inbox-Relay (Hold-und-Pull, Weck-Ruf +
  // Backoff) ans Kind geschickt, bis es quittiert — auch wenn es offline ist.
  // 368c: Der Relay reicht das Paket UNVERSCHLÜSSELT über den Server durch — ein
  // Klartext-Name wäre für ihn lesbar. Der Anzeigename reist hier deshalb nur als
  // Ciphertext, und der ist oben mitsigniert (also weder les- noch austauschbar).
  // Ohne Kind-Schlüssel bleibt der Name weg und das Kind zeigt die Kontakt-ID,
  // bis der Schlüssel gelernt ist (374).
  sendGuardianDelivery(childId, contactDeliveryKey(contactDeviceId), {
    type: "child_contact_approved",
    parent_id: guardianId,
    child_id: childId,
    contact_device_id: contactDeviceId,
    display_name_encrypted: displayNameEncrypted,
    contact_public_key_jwk: contactPublicKeyJwk ?? null,
    parent_public_key_jwk: parentPublicKeyJwk,
    signature: sig,
    timestamp: ts,
  });
  // 1375h/i: Der Vorgang kommt in beide Verläufe — den eigenen und den des
  // Kindes. Nicht mehr an der Server-Zeilen-Nummer aufgehängt: der Verlauf zieht
  // vom Server auf die Geräte (Aras 1375g), und der Klartext-Name bleibt dabei
  // wie bisher allein hier (368g, Weg A). Ohne Namen wird der Eintrag trotzdem
  // geschrieben — Art und Datum sind das, worauf es dem Kind ankommt.
  noteGuardianAction({ deviceId: guardianId }, childId, "contact_approval", "approve_contact", {
    detail: contactDisplayName || "",
    signedTimestamp: ts,
  });
}
