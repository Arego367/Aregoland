/**
 * Der Verwalter-Verlauf AUF DEM KIND-GERÄT (1375h).
 *
 * Aras, 1375g: „Wir sollten keine Listen auf dem Server halten. Es ist egal was
 * da auf dem Server verloren geht." Der Verlauf dessen, was Verwalter am Konto
 * eines Kindes getan haben, lag bis dahin 90 Tage in `guardian_audit_log` auf
 * dem Server — die einzige zeitgestempelte Ereignis-Liste über ein Paar im
 * ganzen Bestand (**S2**). Er zieht hierher.
 *
 * Was das Kind dadurch GEWINNT — der Server war für diesen Zweck schlecht:
 *  - **Ab Stufe 6 statt ab 12.** Der Server-Endpunkt gab den Verlauf dem Kind
 *    erst ab FSK 12 (`isSelf = requesterId === kindId && fsk >= 12`). Genau die
 *    Jahre, in denen ein Verwalter überhaupt etwas einstellen darf, sah das Kind
 *    also nichts.
 *  - **Dauerhaft statt 90 Tage.** Kein Ablauf, keine stille Deckelung.
 *  - **Unwegnehmbar.** Auf dem Server konnte ein Verwalter den ganzen Verlauf
 *    seines Kindes löschen (`DELETE /child-settings/data/:child_id`, gemessen in
 *    1375: 200, danach null Zeilen). Hier kommt er nicht heran.
 *
 * ── Wie ein Eintrag entsteht ────────────────────────────────────────────────
 *
 * Zwei Wege, und beide brauchen keinen Server-Speicher:
 *
 *  1. **Verwalter handelt** → der Eintrag entsteht aus dem Paket, das die
 *     Handlung ohnehin ans Kind bringt, sobald dessen Prüfung bestanden ist.
 *     Für die drei Handlungen, die bis 1375h gar kein Paket ans Kind schickten
 *     (Anker holen, Verknüpfung lösen, Daten herunterladen), gibt es ein eigenes
 *     (`guardian_audit_note`). Beide Wege laufen über die Hold-und-Pull-Outbox
 *     (483h), kommen also auch bei einem offline-Kind an — Minuten oder Jahre
 *     später.
 *  2. **Das Kind handelt selbst** (Verwalter entfernen ab Stufe 12) → sein
 *     eigenes Gerät schreibt den Eintrag direkt ({@link recordOwnAuditEntry}).
 *     Nichts reist, nichts ist zu prüfen.
 *
 * ── Woran die Echtheit hängt ───────────────────────────────────────────────
 *
 * Der offene Inbox-Relay authentifiziert seinen Absender nicht — jeder kann
 * einem Kind-Gerät ein Paket schicken. Ein Verlauf, in den Fremde schreiben
 * können, ist schlimmer als keiner. Geprüft wird darum die Unterschrift, die
 * die HANDLUNG ohnehin trägt (`guardian-grant-signing.ts`): dieselbe, die der
 * Server annehmen musste, damit sie überhaupt geschah.
 *
 * Kein eigener „Notiz"-Schlüssel und keine zweite Unterschrift: Bei einem
 * schlüssel-gebundenen Konto (Passkey / Android-Keystore) ist jedes `signData`
 * ein Fingerabdruck-Dialog. Eine zweite Unterschrift je Handlung hieße ein
 * zweiter Dialog je Handlung — und sie belegte nur, dass jemand eine Notiz
 * geschrieben hat, nicht dass er die Handlung autorisiert hat.
 *
 * Die drei Freigaben (Kontakt, Kalender-Abo, Haus-Beitritt) und die
 * Einstellungen kommen ohnehin schon beim Kind an und werden dort geprüft; sie
 * schreiben ihren Eintrag über {@link recordVerifiedGuardianAction} direkt nach
 * der bestandenen Prüfung. Nur die drei Handlungen ohne eigene Zustellung —
 * Anker holen, Verknüpfung lösen, Daten herunterladen — reisen als eigenes
 * Paket und werden hier in {@link acceptGuardianAuditNote} geprüft.
 *
 * VERSCHLOSSEN ist die Notiz NICHT, und das ist kein Versehen: Art, Kategorie
 * und Zeitpunkt hat der Server im selben Augenblick ohnehin in der Hand, weil er
 * die Handlung vermittelt — ein Umschlag verbürge nichts. Er brächte nur einen
 * Weg zum VERLIEREN: fehlt der Schlüssel eines Kind-Geräts, wird dieses Gerät
 * bei den verschlossenen Zustellungen übersprungen (`guardian-settings-send.ts`).
 * Bei einer Einstellung heilt das der nächste Anlauf, bei einem Verlaufs-Eintrag
 * wäre er für immer weg.
 *
 * Der KLARTEXT-NAME zu einer Freigabe („Kontakt Lena freigegeben") reist
 * unverändert NICHT hierher — er liegt allein auf den Verwalter-Geräten
 * (`guardian-audit-local.ts`, Weg A aus 368g). Das Kind sieht Art und Datum.
 *
 * ── Speicher ────────────────────────────────────────────────────────────────
 *
 * Eigener Topf am gemeinsamen Daten-Verteiler, gespiegelt über die Geräte des
 * Kindes, Insert-only (dedupe nach `id`). **Keine Frist und keine stille
 * Deckelung** — was das Kind einmal gesehen hat, bleibt (Auftrag 1375h). Braucht
 * der Speicher je eine Grenze, gehört sie ausgesprochen und nicht heimlich
 * eingezogen (**P14**).
 */

import { loadIdentity, wasEverVerwalter } from "@/app/auth/identity";
import { isMyGuardianDevice } from "@/app/lib/share-consent";
import { registerJsonArrayPot, syncUpsert, definePot } from "@/app/lib/sync-engine";
import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";

export const CHILD_GUARDIAN_AUDIT_KEY = localKey("aregoland_child_guardian_audit", { travels: "pot", pot: "child_guardian_audit" });
/** Topf-Name am gemeinsamen Daten-Verteiler. */
const POT_CHILD_AUDIT = definePot<ChildGuardianAuditEntry>("child_guardian_audit");
/** Update-Ereignis für die Anzeige (FamilyTab lädt den Verlauf neu). */
export const CHILD_AUDIT_UPDATED_EVENT = "aregoland-child-guardian-audit-updated";

/**
 * Ein Eintrag im Verlauf des Kindes: WAS ist geschehen, WANN, und WER hat
 * gehandelt. Mehr steht hier nicht — der Name zu einer Freigabe liegt auf den
 * Verwalter-Geräten.
 */
export interface ChildGuardianAuditEntry {
  /**
   * Kennung des Vorgangs, aus ihm selbst gerechnet ({@link childAuditEntryId})
   * und damit Dedupe-Schlüssel: dieselbe Handlung kommt über Live-Relay,
   * Outbox-Nachlauf und Geräte-Sync mehrfach an und steht trotzdem einmal da.
   */
  id: string;
  /** Wer gehandelt hat. Bei einer eigenen Handlung des Kindes: es selbst. */
  guardianId: string;
  /** Worum es ging (`contact_approval`, `konto`, `guardian_link`, …). */
  kategorie: string;
  /** Was geschah (`approve_contact`, `account_anchor_read`, …). */
  aktion: string;
  /** Zeitpunkt der Handlung (ISO), zugleich `updatedAt` des Topfs. */
  zeitstempel: string;
}

// ── Speicher ────────────────────────────────────────────────────────────────
//
// 3900d: the log's rules — the check of an entry, the dedupe by `id` (never
// overwritten), the id computed from the action, the signed string of each
// note kind and every check of a note and a rebind with its signature — are
// the core's (card 2, part `guardianAudit`). Who is a guardian of this account,
// resolving his key, the sync pot, the event and the console lines stay here.

function auditAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { guardianAudit: question });
}
function auditAct<T>(action: Record<string, unknown>): T {
  return actCard<T>(CoreCard.Account, { guardianAudit: action });
}

export function loadChildGuardianAudit(): ChildGuardianAuditEntry[] {
  return JSON.parse(auditAsk<string>({ q: "childLog" })) as ChildGuardianAuditEntry[];
}

function changed(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(CHILD_AUDIT_UPDATED_EVENT));
  }
}

/** Der Verlauf, jüngster Eintrag zuerst — so zeigt ihn die Oberfläche. */
export function loadChildGuardianAuditNewestFirst(): ChildGuardianAuditEntry[] {
  return JSON.parse(auditAsk<string>({ q: "childNewestFirst" })) as ChildGuardianAuditEntry[];
}

/** A new entry the core stored: the event, then the pot. */
function spread(out: { inserted: boolean; entry?: string }): void {
  if (!out.inserted || !out.entry) return;
  changed();
  syncUpsert(POT_CHILD_AUDIT, JSON.parse(out.entry) as ChildGuardianAuditEntry);
}

/**
 * Die Kennung eines Vorgangs im Verlauf des Kindes — aus dem Vorgang selbst
 * gerechnet, nicht mitgeschickt: von der Unterschrift der Handlung gedeckt,
 * dieselbe bei jedem Eintreffen derselben Notiz (siehe Kopf).
 */
export function childAuditEntryId(
  guardianId: string,
  kategorie: string,
  aktion: string,
  timestamp: string,
): string {
  // 4456bu: the id form, the guard, who may write and the pot are the core's (part `guardianAudit`).
  return auditAsk<string>({ q: "entryId", guardian: String(guardianId), kategorie: String(kategorie), aktion: String(aktion), timestamp: String(timestamp) });
}

// ── Schreibseite ────────────────────────────────────────────────────────────

/**
 * Das Kind hat selbst gehandelt (heute: seinen Verwalter entfernt, ab Stufe 12).
 * Kein Zustellweg, keine Prüfung — die Handlung geschah auf diesem Gerät.
 */
export function recordOwnAuditEntry(kategorie: string, aktion: string): void {
  const me = loadIdentity()?.deviceId;
  if (!me) return;
  spread(auditAct({ op: "recordOwn", me, kategorie, aktion }));
}

/**
 * Eine Verwalter-Handlung, deren Echtheit der Aufrufer BEREITS geprüft hat.
 *
 * Aufrufen also NUR hinter einer bestandenen Signaturprüfung. Wer das an einer
 * ungeprüften Stelle tut, macht den Verlauf beschreibbar (**S13**).
 */
export function recordVerifiedGuardianAction(
  guardianId: string,
  kategorie: string,
  aktion: string,
  timestamp: string,
): void {
  if (!auditAdmits(guardianId, kategorie, aktion)) return;
  spread(auditAct({ op: "recordVerified", guardian: guardianId, kategorie, aktion, timestamp: String(timestamp) }));
}

/**
 * Der signierte String, der zu einer Art gehört — oder `null`, wenn diese Art
 * gar nicht als eigenes Paket reisen darf (**S10**: keine Antwort ist ein Nein).
 */
export function noteSignedData(childId: string, aktion: string, timestamp: string): string | null {
  return auditAsk<string | null>({ q: "noteData", child: String(childId), aktion: String(aktion), timestamp: String(timestamp) });
}

/** 3536g: why a guardian's audit note was refused (see {@link acceptGuardianAuditNote}). */
export type AuditNoteRefusal =
  | "other-child" | "incomplete" | "bad-time" | "unknown-action"
  | "not-a-guardian" | "no-key" | "bad-signature";

const NOTE_WARNINGS: Record<string, string> = {
  "other-child": "[1375h] Verlaufs-Notiz für ein anderes Konto verworfen",
  incomplete: "[1375h] Verlaufs-Notiz unvollständig verworfen",
  "bad-time": "[1375h] Verlaufs-Notiz mit unlesbarem Zeitpunkt verworfen",
  "unknown-action": "[1375h] Verlaufs-Notiz mit einer Art ohne eigenen Zustellweg verworfen:",
  "not-a-guardian": "[1375h] Verlaufs-Notiz von einem Fremden verworfen",
  "no-key": "[1375h] Verlaufs-Notiz: Verwalter-Schlüssel nicht auflösbar — verworfen",
  "bad-signature": "[1375h] Verlaufs-Notiz mit ungültiger Unterschrift verworfen",
};

/** The sender's key: from the shared resolution, never from the package alone (**S17**). */
async function senderKey(
  check: { guardianId: string; fallback: string | null },
  resolveKey: (guardianId: string, fallback: JsonWebKey | null) => Promise<JsonWebKey | null>,
): Promise<JsonWebKey | null> {
  const fallback = check.fallback === null ? null : (JSON.parse(check.fallback) as JsonWebKey);
  try {
    return await resolveKey(check.guardianId, fallback);
  } catch {
    return null;
  }
}

/**
 * Eine hereingekommene Verlaufs-Notiz prüfen und ablegen. Liefert `true`, wenn
 * sie angenommen wurde — der Aufrufer quittiert dann dem Verwalter, damit dessen
 * Outbox sie loslässt.
 *
 * Vier Riegel, alle fail-closed (**S10**):
 *  1. Die Notiz gilt DIESEM Konto (`child_id` = eigene Kennung).
 *  2. Der Absender hatte je Verwalterschaft über dieses Konto. Nicht „ist es
 *     gerade": die Notiz über das Lösen kommt in dem Augenblick, in dem er
 *     keiner mehr ist ({@link wasEverVerwalter}). 4222c: `isMyGuardianDevice`
 *     — the anchored guardian device OR one proven to be of the same account
 *     (3329); a note from the guardian's second device was refused before.
 *  3. Der Schlüssel kommt aus `resolveKey` — derselben Auflösung, die auch die
 *     Kontakt-Freigabe nutzt. Der beigelegte Schlüssel wird also NIE ungeprüft
 *     geglaubt (**S17**).
 *  4. Die Unterschrift ist die der HANDLUNG selbst, nicht die einer Notiz.
 *
 * Riegel 1 and the form are checked by the core, 2 and 3 here, 4 by the core
 * again with the key (it runs 1 once more). Auch eine schon bekannte Notiz gilt
 * als angenommen: der Verwalter soll seine Outbox loslassen können (836).
 */
export async function acceptGuardianAuditNote(
  payload: Record<string, unknown>,
  resolveKey: (guardianId: string, fallback: JsonWebKey | null) => Promise<JsonWebKey | null>,
  /**
   * 3536g: told why a note was refused — a closed set of words, no identifier.
   * Before, every refusal was a console line only: a guardian resent the same
   * notes every minute for hours (#100, #107) and no report said why the child
   * never acknowledged them.
   */
  onRefused?: (reason: AuditNoteRefusal) => void,
): Promise<boolean> {
  const refuse = (reason: AuditNoteRefusal): false => {
    if (reason === "unknown-action") console.warn(NOTE_WARNINGS[reason], payload.aktion);
    else console.warn(NOTE_WARNINGS[reason]);
    try { onRefused?.(reason); } catch { /* the refusal stands either way */ }
    return false;
  };
  const me = loadIdentity()?.deviceId;
  if (!me) return false;
  const text = JSON.stringify(payload);
  const check = auditAsk<{ refused?: AuditNoteRefusal; guardianId: string; fallback: string | null }>({ q: "noteCheck", me, payload: text });
  if (check.refused) return refuse(check.refused);
  if (!auditWriterMay(isMyGuardianDevice(check.guardianId), wasEverVerwalter(check.guardianId))) return refuse("not-a-guardian");
  const jwk = await senderKey(check, resolveKey);
  if (!jwk) return refuse("no-key");
  const out = auditAct<{ refused?: AuditNoteRefusal; inserted?: boolean; entry?: string }>({ op: "noteAccept", me, payload: text, jwk: JSON.stringify(jwk) });
  if (out.refused) return refuse(out.refused);
  spread({ inserted: out.inserted === true, entry: out.entry });
  return true;
}

const REBIND_WARNINGS: Record<string, string> = {
  "other-child": "[1375r] Neu gebundene Notizen für ein anderes Konto verworfen",
  incomplete: "[1375r] Neu gebundene Notizen unvollständig verworfen",
  unreadable: "[1375r] Neu gebundene Notizen: unlesbarer Eintrag — ganze Liste verworfen",
  "unknown-action": "[1375r] Neu gebundene Notizen: Art ohne eigenen Zustellweg — verworfen",
  "not-a-guardian": "[1375r] Neu gebundene Notizen von einem Fremden verworfen",
  "no-key": "[1375r] Neu gebundene Notizen: Verwalter-Schlüssel nicht auflösbar — verworfen",
  "bad-signature": "[1375r] Neu gebundene Notizen mit ungültiger Unterschrift verworfen",
};

/**
 * 1375r — Neu gebundene Notizen annehmen: Handlungen, die an ein VERLORENES
 * Gerät dieses Kindes gingen, weitergereicht an dieses (Ersatz-)Gerät, mit EINER
 * Unterschrift des Verwalters über die ganze Liste (Domäne
 * `guardian_audit_rebind`, siehe `guardianAuditRebindSignedData`).
 *
 * Dieselben vier Riegel wie bei einer frischen Notiz. ALLES ODER NICHTS: Die
 * Unterschrift deckt die ganze Liste. Stimmt sie nicht, kommt kein einziger
 * Eintrag herein — sonst könnte ein Relay einzelne Einträge dazuschmuggeln und
 * der Rest bürgte für sie. Der Zeitpunkt bleibt der des ECHTEN Vorgangs, eine
 * neu gebundene Notiz steht neben einer frisch zugestellten also nicht doppelt.
 */
export async function acceptGuardianAuditRebind(
  payload: Record<string, unknown>,
  resolveKey: (guardianId: string, fallback: JsonWebKey | null) => Promise<JsonWebKey | null>,
): Promise<boolean> {
  const refuse = (reason: string): false => {
    const line = REBIND_WARNINGS[reason];
    if (line) console.warn(line);
    return false;
  };
  const me = loadIdentity()?.deviceId;
  if (!me) return false;
  const text = JSON.stringify(payload);
  const check = auditAsk<{ refused?: string; guardianId: string; fallback: string | null }>({ q: "rebindCheck", me, payload: text });
  if (check.refused) return refuse(check.refused);
  if (!auditWriterMay(isMyGuardianDevice(check.guardianId), wasEverVerwalter(check.guardianId))) return refuse("not-a-guardian");
  const jwk = await senderKey(check, resolveKey);
  if (!jwk) return refuse("no-key");
  const out = auditAct<{ refused?: string; inserted?: string[] }>({ op: "rebindAccept", me, payload: text, jwk: JSON.stringify(jwk) });
  if (out.refused) return refuse(out.refused);
  for (const entry of out.inserted ?? []) spread({ inserted: true, entry });
  return true;
}

// ── Registrierung am Verteiler ──────────────────────────────────────────────

/** A guardian's action is noted only with an id, a category and an action. */
export function auditAdmits(guardianId: string, kategorie: string, aktion: string): boolean {
  return auditAsk<boolean>({ q: "admits", guardian: String(guardianId ?? ""), kategorie: String(kategorie ?? ""), aktion: String(aktion ?? "") });
}

/** Who may write a child's history: a guardian of it now, or one it ever had. */
export function auditWriterMay(current: boolean, former: boolean): boolean {
  return auditAsk<boolean>({ q: "writerMay", current: !!current, former: !!former });
}

/** The pot id and time of a history entry. */
export function childAuditPotId(e: ChildGuardianAuditEntry): string {
  return auditAsk<string>({ q: "potId", entry: e ?? null });
}
export function childAuditPotAt(e: ChildGuardianAuditEntry): string {
  return auditAsk<string>({ q: "potAt", entry: e ?? null });
}

let wired = false;

/**
 * Insert-only-Topf: Einträge werden nie geändert und nie gelöscht. `accept`
 * lässt nur wohlgeformte Einträge herein — ein eigenes Gerät ist zwar
 * vertrauenswürdig, aber ein kaputter Eintrag würde die ganze Liste
 * unbrauchbar machen (`new Date(undefined)` beim Sortieren).
 */
export function initChildGuardianAuditSync(): void {
  if (wired) return;
  wired = true;
  registerJsonArrayPot<ChildGuardianAuditEntry>({
    pot: POT_CHILD_AUDIT,
    storageKey: CHILD_GUARDIAN_AUDIT_KEY,
    idOf: (e) => childAuditPotId(e),
    updatedAtOf: (e) => childAuditPotAt(e),
    changeEvents: [CHILD_AUDIT_UPDATED_EVENT],
    accept: (e) => auditAsk<boolean>({ q: "childValid", entry: JSON.stringify(e ?? null) }),
  });
}
