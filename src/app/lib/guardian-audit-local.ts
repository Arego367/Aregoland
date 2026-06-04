/**
 * Verwalter-Änderungsverlauf — Detail mit Namen, lokal + Device-Sync (Aufgabe
 * 368l / Weg A, zweiter Teil).
 *
 * Hintergrund (368g/368k): Der Server hält vom Verwalter-Verlauf nur noch ART +
 * DATUM (`guardian_audit_log.aktion` = 'approve_contact', NIE welcher Kontakt) —
 * sonst hielte er die verbotene Verknüpfung Kind ↔ konkreter-Kontakt/-Raum. Der
 * AUSFÜHRLICHE Verlauf mit Namen („Kontakt Lena freigegeben", „Raum Fußball-AG
 * abonniert") lebt deshalb LOKAL beim Verwalter-Gerät und gleicht über die
 * eigenen Geräte ab — derselbe Device-Sync-Mechanismus wie das Kind-Profil
 * (368i), als zusätzlicher Event-Typ.
 *
 * JOIN-Schlüssel zum server-blinden Verlauf ist die Server-Zeilen-ID
 * (`guardian_audit_log.id`), die die Approve-Endpunkte als `audit_id` in der
 * Antwort zurückgeben: Der server-blinde Eintrag liefert Art + Datum, der lokale
 * Detail-Eintrag mit derselben `auditId` den Namen. Fehlt der Detail-Eintrag
 * (z.B. frisch nach Reinstall, bevor ein anderes eigenes Gerät online war),
 * zeigt die Anzeige nur die Art — der bestätigte Reinstall-Trade-off, kein
 * Server-Block.
 *
 * Schreibseite: die Approve-Pfade (`approveContactForChild`,
 * `approveCalendarSubscriptionForChild`, Schein-Erneuerung in `FamilyTab`) rufen
 * nach erfolgreichem POST {@link recordGuardianAudit} mit der `audit_id` + dem
 * Namen — das schreibt lokal und broadcastet an die eigenen Geräte.
 *
 * Empfangsseite: `guardian_audit_upsert`/`_snapshot` mergen idempotent nach
 * `auditId` (kein Re-Broadcast → keine Schleife). Auf `request_snapshot`
 * antwortet jedes Gerät mit dem kompletten Detail-Stand.
 */

import { getDeviceSync, type DeviceSyncEvent } from "@/app/lib/device-sync";

const STORAGE_KEY = "aregoland_guardian_audit_detail";
/** FIFO-Cap, damit der lokale Speicher nicht unbegrenzt wächst. */
const MAX_ENTRIES = 200;

/** Update-Event für die Anzeige (FamilyTab lädt die Detail-Map neu). */
export const GUARDIAN_AUDIT_UPDATED_EVENT = "aregoland-guardian-audit-updated";

/**
 * Lokaler Detail-Eintrag zum server-blinden Verlauf. `auditId` ist die
 * Server-Zeilen-ID (`guardian_audit_log.id`) und damit der JOIN-Schlüssel zur
 * Anzeige; `detail` ist der Klartext-Name, der NICHT mehr beim Server liegt.
 */
export interface GuardianAuditDetail {
  /** Server-Audit-Zeilen-ID — JOIN-Schlüssel zum server-blinden Eintrag. */
  auditId: number;
  /** Kind, auf das sich die Aktion bezieht. */
  childId: string;
  /** Verwalter, der die Aktion ausgelöst hat. */
  guardianId: string;
  /** Kategorie (deckungsgleich mit dem Server-Eintrag, z.B. 'contact_approval'). */
  kategorie: string;
  /** Art-Typ (deckungsgleich mit dem Server-Eintrag, z.B. 'approve_contact'). */
  aktion: string;
  /** Der Klartext-Name (Kontakt- bzw. Raum-Name), den der Server nicht hält. */
  detail: string;
  /** Zeitpunkt der Aktion (ISO). */
  zeitstempel: string;
}

// ── Speicher ─────────────────────────────────────────────────────────────────

export function loadGuardianAuditDetails(): GuardianAuditDetail[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as GuardianAuditDetail[]) : [];
  } catch {
    return [];
  }
}

function saveGuardianAuditDetails(list: GuardianAuditDetail[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  window.dispatchEvent(new CustomEvent(GUARDIAN_AUDIT_UPDATED_EVENT));
}

/**
 * Detail-Map `auditId → Name` für die Anzeige. Optional auf ein Kind gefiltert.
 */
export function getGuardianAuditDetailMap(childId?: string): Map<number, string> {
  const map = new Map<number, string>();
  for (const e of loadGuardianAuditDetails()) {
    if (childId && e.childId !== childId) continue;
    if (e.detail) map.set(e.auditId, e.detail);
  }
  return map;
}

/**
 * Fügt einen Detail-Eintrag lokal ein (dedupe nach `auditId`, FIFO-Cap). Gibt
 * `true` zurück, wenn etwas Neues gespeichert wurde.
 */
function insertLocal(entry: GuardianAuditDetail): boolean {
  if (!entry || typeof entry.auditId !== "number" || !entry.detail) return false;
  const list = loadGuardianAuditDetails();
  if (list.some((e) => e.auditId === entry.auditId)) return false;
  list.push(entry);
  while (list.length > MAX_ENTRIES) list.shift();
  saveGuardianAuditDetails(list);
  return true;
}

// ── Schreibseite (lokale Verwalter-Aktion → lokal speichern + broadcasten) ────

/**
 * Einziger Schreib-Chokepoint: legt den Detail-Eintrag lokal ab und broadcastet
 * ihn an die eigenen Geräte. Wird von den Approve-Pfaden nach erfolgreichem POST
 * mit der vom Server gelieferten `auditId` aufgerufen.
 */
export function recordGuardianAudit(entry: GuardianAuditDetail): void {
  if (insertLocal(entry)) {
    getDeviceSync().broadcast({ type: "guardian_audit_upsert", entry, ts: nowIso() }).catch(() => {});
  }
}

function nowIso(): string {
  return new Date().toISOString();
}

// ── Empfangsseite (Merge ohne Re-Broadcast) ──────────────────────────────────

/** Merge eines geräte-synchron eingetroffenen Detail-Eintrags (idempotent). */
function mergeIncoming(entry: GuardianAuditDetail): boolean {
  return insertLocal(entry);
}

function buildSnapshot(): DeviceSyncEvent {
  return { type: "guardian_audit_snapshot", entries: loadGuardianAuditDetails(), ts: nowIso() };
}

// ── Init: Empfangs-Listener am Device-Sync registrieren (idempotent) ─────────

let guardianAuditSyncWired = false;

export function initGuardianAuditSync(): void {
  if (guardianAuditSyncWired) return;
  guardianAuditSyncWired = true;
  const sync = getDeviceSync();

  sync.onEvent((event) => {
    switch (event.type) {
      case "guardian_audit_upsert": {
        mergeIncoming(event.entry);
        break;
      }
      case "guardian_audit_snapshot": {
        let changed = false;
        for (const entry of event.entries) {
          if (mergeIncoming(entry)) changed = true;
        }
        if (changed) window.dispatchEvent(new CustomEvent(GUARDIAN_AUDIT_UPDATED_EVENT));
        break;
      }
      case "request_snapshot": {
        if (loadGuardianAuditDetails().length > 0) {
          sync.broadcast(buildSnapshot()).catch(() => {});
        }
        break;
      }
    }
  });
}
