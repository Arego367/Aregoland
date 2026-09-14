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
import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";

const STORAGE_KEY = localKey("aregoland_guardian_audit_detail", { travels: "pot", pot: "guardian_audit" });
/** Topf-Name am gemeinsamen Daten-Verteiler. */
const POT_GUARDIAN_AUDIT = definePot<GuardianAuditEntry>("guardian_audit");
/** FIFO-Cap, damit der lokale Speicher nicht unbegrenzt wächst. */
const MAX_ENTRIES = 200;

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

/** Die Form aus der Beilage-Zeit (vor 1375i). Nur zum Heben gebraucht. */
interface LegacyGuardianAuditDetail {
  auditId?: number;
  childId?: string;
  guardianId?: string;
  kategorie?: string;
  aktion?: string;
  detail?: string;
  zeitstempel?: string;
}

// ── Speicher ────────────────────────────────────────────────────────────────

/**
 * Hebt einen Bestands-Eintrag auf die heutige Form. `null`, wenn selbst das
 * nicht geht — dann fehlte schon dem alten Eintrag das Nötigste.
 */
function liftLegacy(raw: LegacyGuardianAuditDetail): GuardianAuditEntry | null {
  if (typeof raw?.auditId !== "number") return null;
  return {
    id: `srv:${raw.auditId}`,
    childId: typeof raw.childId === "string" ? raw.childId : "",
    guardianId: typeof raw.guardianId === "string" ? raw.guardianId : "",
    kategorie: typeof raw.kategorie === "string" ? raw.kategorie : "",
    aktion: typeof raw.aktion === "string" ? raw.aktion : "",
    detail: typeof raw.detail === "string" ? raw.detail : "",
    zeitstempel: typeof raw.zeitstempel === "string" ? raw.zeitstempel : "",
  };
}

function isValidEntry(e: unknown): e is GuardianAuditEntry {
  if (!e || typeof e !== "object") return false;
  const x = e as Record<string, unknown>;
  return (
    typeof x.id === "string" && !!x.id &&
    typeof x.childId === "string" &&
    typeof x.guardianId === "string" &&
    typeof x.kategorie === "string" &&
    typeof x.aktion === "string" &&
    typeof x.detail === "string" &&
    typeof x.zeitstempel === "string"
  );
}

/**
 * Der ganze Verlauf in heutiger Form. Liegt noch etwas in der alten Form da,
 * wird es gehoben UND zurückgeschrieben — sonst hätte derselbe Vorgang auf zwei
 * Geräten zwei verschiedene Kennungen und stünde nach dem nächsten Abgleich
 * doppelt.
 */
export function loadGuardianAuditEntries(): GuardianAuditEntry[] {
  let raw: unknown[];
  try {
    const text = readLocal(STORAGE_KEY);
    const parsed = text ? JSON.parse(text) : [];
    raw = Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
  let gehoben = false;
  const list: GuardianAuditEntry[] = [];
  for (const item of raw) {
    if (isValidEntry(item)) { list.push(item); continue; }
    const lifted = liftLegacy(item as LegacyGuardianAuditDetail);
    if (lifted) { list.push(lifted); gehoben = true; }
  }
  if (gehoben) {
    writeLocal(STORAGE_KEY, JSON.stringify(list));
  }
  return list;
}

function save(list: GuardianAuditEntry[]): void {
  writeLocal(STORAGE_KEY, JSON.stringify(list));
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(GUARDIAN_AUDIT_UPDATED_EVENT));
  }
}

/**
 * Der Verlauf zu EINEM Kind, jüngster Eintrag zuerst. `childDeviceIds` ist das
 * ganze Konto des Kindes: Handlungen können an jedem seiner Geräte hängen, und
 * der Verwalter will seinen Verlauf zu diesem Menschen sehen, nicht zu einem
 * Gerät.
 */
export function getGuardianAuditForChild(childDeviceIds: string[]): GuardianAuditEntry[] {
  const ids = new Set(childDeviceIds.filter(Boolean));
  return loadGuardianAuditEntries()
    .filter((e) => ids.has(e.childId))
    .sort((a, b) => new Date(b.zeitstempel).getTime() - new Date(a.zeitstempel).getTime());
}

/**
 * Fügt einen Eintrag lokal ein (dedupe nach `id`, FIFO-Cap). Gibt `true`
 * zurück, wenn etwas Neues gespeichert wurde.
 */
function insertLocal(entry: GuardianAuditEntry): boolean {
  if (!isValidEntry(entry)) return false;
  const list = loadGuardianAuditEntries();
  if (list.some((e) => e.id === entry.id)) return false;
  list.push(entry);
  while (list.length > MAX_ENTRIES) list.shift();
  save(list);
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
