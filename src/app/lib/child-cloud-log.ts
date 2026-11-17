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

import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
import { isLinkedChildSelfDetermined } from "@/app/lib/guardian-children";
export const CHILD_CLOUD_LOG_KEY = localKey("aregoland_child_cloud_log", {
  travels: "sender",
  how: "Die Meldung des Kind-Geräts über eine eigene Wolke fächert der Server an jedes Verwalter-Gerät auf.",
});
/**
 * 2944c #18: each child has its OWN FIFO of {@link MAX_PER_CHILD} lines (as
 * the decision log had, 2943 D14) — one child's flood no longer pushes
 * another child's notices out. {@link MAX_ENTRIES} is only the safety net over
 * all children.
 */
// 3900ag: the log, one per child and provider, at most 30 per child and 150 in all,
// is the core's (card 2, part `childAliases`); who is self-determined is card 4's.
function selfDetermined(): string[] {
  return queryCard<string[]>(CoreCard.Account, { childAliases: { q: "cloudChildren" } }).filter((c) => isLinkedChildSelfDetermined(c));
}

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
  return JSON.parse(queryCard<string>(CoreCard.Account, { childAliases: { q: "cloudLog", selfDetermined: selfDetermined() } })) as ChildCloudNotice[];
}

function changed(): void {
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
  // A notice's own id wins; only without one is an id drawn (the core keeps the given one).
  // Random characters are drawn only when the notice brings no id (as before: the core keeps a given one).
  const id = cloudNoticeId(notice.id, Date.now(), notice.id == null ? Math.random().toString(36).slice(2, 8) : "");
  const out = actCard<{ entry: string }>(CoreCard.Account, { childAliases: { op: "cloudAdd", notice: JSON.stringify(notice), id, selfDetermined: selfDetermined() } });
  changed();
  return JSON.parse(out.entry) as ChildCloudNotice;
}

/** A notice's id: the one it brings, else `cloud_<time in base 36>_<six random characters>`. */
export function cloudNoticeId(given: string | null | undefined, now: number, rand: string): string {
  // 4456bt: the id form is the core's (card 2, part `childAliases`).
  return queryCard<string>(CoreCard.Account, { childAliases: { q: "cloudId", ...(typeof given === "string" ? { given } : {}), now, rand } });
}

export function removeChildCloudNotice(id: string): void {
  actCard(CoreCard.Account, { childAliases: { op: "cloudRemove", id: String(id), selfDetermined: selfDetermined() } });
  changed();
}

