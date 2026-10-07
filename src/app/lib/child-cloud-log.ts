/**
 * 590b — Cloud-Dienst-Log auf dem Verwalter-Gerät (FSK-Treppe, FSK 0/6).
 *
 * Aras-Entscheidung 590a: Ein Kind darf die Cloud-Sicherung voll nutzen (kein
 * Kind-Gate). Bindet ein Kind unter FSK 12 aber eine EIGENE externe Cloud an
 * (Google Drive, NextCloud, eigenes S3/WebDAV), bekommt der Verwalter eine reine
 * Info darüber — er greift nicht ein, sieht es aber. Das Kind-Gerät meldet es über
 * die Bridge (parent-inbox.ts → notifyGuardiansIfChildCloudService), der Server
 * fächert es an alle Verwalter-Geräte auf, und das Verwalter-Gerät legt es hier ab.
 * FamilyTab rendert die Liste; ein Toast + eine Benachrichtigung weisen live darauf
 * hin.
 *
 * Rein informativ: keine Aktion durch den Verwalter, nur Sichtbarkeit. Der
 * Verwalter kann Einträge ausblenden. FIFO-Cap, damit der Speicher nicht
 * unbegrenzt wächst. Ab FSK 12 kommt hier nie etwas an (das Kind-Gerät meldet
 * dann nicht — Aras-Regel aus 590a, seit 3023 ab 12 statt ab 16: ab 12 geht kein
 * Hinweis über das Kind mehr an einen Verwalter, Aras 3022 Q27). Was aus der
 * Zeit davor über ein inzwischen 12-jähriges Kind hier liegt, zeigt
 * {@link loadChildCloudLog} nicht mehr, und der nächste Schreibvorgang räumt es weg.
 */

import { writeLocal, localKey } from "@/app/lib/local-store";
import { isLinkedChildSelfDetermined } from "@/app/lib/guardian-children";
const LOG_KEY = localKey("aregoland_child_cloud_log", {
  travels: "sender",
  how: "Die Meldung des Kind-Geräts über eine eigene Wolke fächert der Server an jedes Verwalter-Gerät auf.",
});
/**
 * 2944c #18: each child has its OWN FIFO of {@link MAX_PER_CHILD} lines (as
 * the decision log had, 2943 D14) — one child's flood no longer pushes
 * another child's notices out. {@link MAX_ENTRIES} is only the safety net over
 * all children.
 */
const MAX_PER_CHILD = 30;
const MAX_ENTRIES = 150;

export interface ChildCloudNotice {
  /** Eindeutige ID des Hinweises. */
  id: string;
  /** Aregoland-ID des Kindes, das den Dienst hinzugefügt hat. */
  childId: string;
  /** Anbieter-Kennung (z.B. 'google-drive', 'nextcloud', 'custom-s3', 'webdav'). */
  provider: string;
  /** Anzeige-Name des hinzugefügten Kontos (kann leer sein → Fallback in der Anzeige). */
  label: string;
  /** Zeitpunkt auf dem Verwalter-Gerät (Unix-ms). */
  noticedAt: number;
}

export function loadChildCloudLog(): ChildCloudNotice[] {
  try {
    const raw = localStorage.getItem(LOG_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // 3023: nichts über ein Kind ab 12 (siehe oben).
    return parsed.filter((n: ChildCloudNotice) => !isLinkedChildSelfDetermined(n?.childId));
  } catch {
    return [];
  }
}

function saveLog(list: ChildCloudNotice[]): void {
  writeLocal(LOG_KEY, JSON.stringify(list));
  window.dispatchEvent(new CustomEvent("aregoland-child-cloud-log-updated"));
}

/**
 * Legt einen Cloud-Dienst-Hinweis ab. Pro (Kind, Anbieter) gewinnt der jüngste
 * Hinweis — fügt das Kind denselben Anbieter erneut hinzu, ersetzt das den
 * Vor-Eintrag (es bleibt eine Zeile je Anbieter sichtbar). Älteste Einträge fallen
 * bei Überlauf weg (FIFO-Cap).
 */
export function addChildCloudNotice(
  notice: Omit<ChildCloudNotice, "id" | "noticedAt"> & { id?: string; noticedAt?: number },
): ChildCloudNotice {
  const list = loadChildCloudLog().filter(
    (n) => !(n.childId === notice.childId && n.provider === notice.provider),
  );
  const entry: ChildCloudNotice = {
    id: notice.id ?? `cloud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    noticedAt: notice.noticedAt ?? Date.now(),
    childId: notice.childId,
    provider: String(notice.provider ?? "").slice(0, 32), // 2944c #18: bounded lines
    label: String(notice.label ?? "").slice(0, 200),
  };
  list.push(entry);
  // 2944c #18: overflow cuts the oldest line of THIS child first, then (only
  // as a safety net) the oldest overall.
  let own = list.filter((n) => n.childId === entry.childId).length;
  while (own > MAX_PER_CHILD) {
    list.splice(list.findIndex((n) => n.childId === entry.childId), 1);
    own--;
  }
  while (list.length > MAX_ENTRIES) list.shift();
  saveLog(list);
  return entry;
}

export function removeChildCloudNotice(id: string): void {
  saveLog(loadChildCloudLog().filter((n) => n.id !== id));
}

