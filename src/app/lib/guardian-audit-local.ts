/**
 * Der Verwalter-Verlauf AUF DEM VERWALTER-GERÄT (1375i).
 *
 * Aras, 1375g: „Wir sollten keine Listen auf dem Server halten." Der Verlauf der
 * eigenen Verwalter-Handlungen lag bis dahin auf dem Server
 * (`guardian_audit_log`, 90 Tage) und hier nur eine BEILAGE dazu: der
 * Klartext-Name („Kontakt Lena freigegeben"), angehängt per `auditId` an die
 * Server-Zeile und geschrieben nur von zwei der zehn Arten. Fiele die Tabelle,
 * verlöre der Aktivität-Tab damit Liste UND Schlüssel.
 *
 * Seit 1375i trägt dieser Topf den ganzen Eintrag: Art, Kategorie, Zeitpunkt,
 * Handelnder, betroffenes Kind — und den Namen, wo es einen gibt. Eigene
 * Kennung statt der Server-Zeilen-Nummer, also kein Server im Spiel.
 *
 * ── Zwei Verläufe, absichtlich getrennt ─────────────────────────────────────
 *
 * Der Verwalter hat diesen, das Kind seinen eigenen
 * (`child-guardian-audit.ts`). Sie werden NICHT abgeglichen und sollen es nicht
 * sein: Der Name zu einer Freigabe bleibt allein hier (Weg A aus 368g — der
 * Server hielt nie eine Verknüpfung „Kind ↔ konkreter Kontakt/Raum", und ein
 * Abgleich brächte sie über den Umweg wieder herein), und der Verlauf des
 * Kindes gehört dem Kind, nicht dem Verwalter. Was hier steht, ist:
 * **was habe ICH getan.**
 *
 * Was ein Kind allein tut (`removed_by_child`, Verwalter entfernen ab Stufe 12)
 * steht darum nur in dessen Verlauf. Verloren geht dadurch nichts: wer entfernt
 * wurde, ist kein Verwalter mehr, und der Server-Verlauf war ihm ab diesem
 * Augenblick ohnehin verschlossen (`isGuardianMatch`).
 *
 * ── Speicher ────────────────────────────────────────────────────────────────
 *
 * Topf `guardian_audit` am gemeinsamen Daten-Verteiler, gespiegelt über die
 * eigenen Geräte, Insert-only (dedupe nach `id`), FIFO-Grenze 200 — alles
 * unverändert. Bestands-Einträge aus der Beilage-Zeit werden beim Lesen auf die
 * neue Form gehoben und behalten ihren Platz (**S15**: ein Umbau bringt den Weg
 * für die alten Daten mit).
 */

import { registerSyncPot, syncUpsert, definePot } from "@/app/lib/sync-engine";
import { localKey } from "@/app/lib/local-store";
import { actCard, CoreCard } from "@/app/lib/core/app-core";

export const GUARDIAN_AUDIT_KEY = localKey("aregoland_guardian_audit_detail", { travels: "pot", pot: "guardian_audit" });
/** Topf-Name am gemeinsamen Daten-Verteiler. */
const POT_GUARDIAN_AUDIT = definePot<GuardianAuditEntry>("guardian_audit");
// (3900d: at most 200 entries — the core's cap.)

/** Update-Event für die Anzeige (FamilyTab lädt den Verlauf neu). */
export const GUARDIAN_AUDIT_UPDATED_EVENT = "aregoland-guardian-audit-updated";

/** Ein Eintrag im Verlauf des Verwalters. */
export interface GuardianAuditEntry {
  /**
   * Eigene Kennung des Vorgangs, vom handelnden Gerät vergeben — zugleich
   * Dedupe-Schlüssel. Bis 1375i war das die Zeilen-Nummer aus
   * `guardian_audit_log`; gehobene Alt-Einträge tragen `srv:<nummer>`, damit
   * sie sich mit keiner frisch vergebenen Kennung stoßen können.
   */
  id: string;
  /** Kind, auf das sich die Handlung bezieht (Geräte-Kennung). */
  childId: string;
  /** Verwalter-Gerät, das gehandelt hat. */
  guardianId: string;
  /** Worum es ging (`contact_approval`, `konto`, `guardian_link`, …). */
  kategorie: string;
  /** Was geschah (`approve_contact`, `account_anchor_read`, …). */
  aktion: string;
  /**
   * Klartext-Name, wo es einen gibt („Lena", „Fußball-AG") — sonst leer. Er hat
   * den Server nie gesehen und soll ihn nie sehen.
   */
  detail: string;
  /** Zeitpunkt der Handlung (ISO), zugleich `updatedAt` des Topfs. */
  zeitstempel: string;
}

// ── Speicher ────────────────────────────────────────────────────────────────
//
// 3900d: the log's rules — the lift of the attachment-time entries
// (`srv:<auditId>`, written back), the check of an entry, the dedupe by `id`
// and the cap — are the core's (card 2, part `guardianAudit`). The sync pot
// and the event stay here.

/**
 * Der ganze Verlauf in heutiger Form. Liegt noch etwas in der alten Form da,
 * wird es gehoben UND zurückgeschrieben — sonst hätte derselbe Vorgang auf zwei
 * Geräten zwei verschiedene Kennungen und stünde nach dem nächsten Abgleich
 * doppelt.
 */
export function loadGuardianAuditEntries(): GuardianAuditEntry[] {
  const out = actCard<{ entries: string }>(CoreCard.Account, { guardianAudit: { op: "guardianLoad" } });
  return JSON.parse(out.entries) as GuardianAuditEntry[];
}

/**
 * Fügt einen Eintrag lokal ein (dedupe nach `id`, FIFO-Cap). Gibt `true`
 * zurück, wenn etwas Neues gespeichert wurde.
 */
function insertLocal(entry: GuardianAuditEntry): boolean {
  const out = actCard<{ inserted: boolean }>(CoreCard.Account, { guardianAudit: { op: "guardianInsert", entry: JSON.stringify(entry ?? null) } });
  if (!out.inserted) return false;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(GUARDIAN_AUDIT_UPDATED_EVENT));
  }
  return true;
}

// ── Schreibseite (eigene Verwalter-Handlung → lokal speichern + broadcasten) ──

/**
 * Einziger Schreib-Chokepoint: legt den Eintrag lokal ab und verteilt ihn an die
 * eigenen Geräte. Aufgerufen von `guardian-audit-notify.ts` — also von der
 * einen Stelle, die auch die Notiz ans Kind schickt, damit die beiden Verläufe
 * nicht auseinanderlaufen können.
 */
export function recordGuardianAudit(entry: GuardianAuditEntry): void {
  if (insertLocal(entry)) {
    syncUpsert(POT_GUARDIAN_AUDIT, entry);
  }
}

// ── Registrierung am Verteiler ────────────────────────────────────────────────
//
// Insert-only-Topf: Einträge werden nie geändert oder gelöscht, nur nach `id`
// dedupliziert (insertLocal). Kein Löschen → applyRemove ist ein No-Op.

let guardianAuditSyncWired = false;

export function initGuardianAuditSync(): void {
  if (guardianAuditSyncWired) return;
  guardianAuditSyncWired = true;

  registerSyncPot<GuardianAuditEntry>({
    pot: POT_GUARDIAN_AUDIT,
    idOf: (e) => String(e.id ?? ""),
    updatedAtOf: (e) => e.zeitstempel ?? "",
    applyUpsert: insertLocal,
    applyRemove: () => false,
    readState: loadGuardianAuditEntries,
  });
}
