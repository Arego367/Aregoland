// Aufgabe 1209: Erben-Auswahl bei Hard-Delete des Gründer-Kontos.
// Server pflegt nur Zeitachse + current_heir_index. Welcher User der aktuelle
// Erbe ist, entscheiden die Clients lokal anhand der Reihenfolge:
//   1. heirOrder (gepflegt vom Gründer, Card 6.26) — gefiltert auf User,
//      die noch Admin sind. Custom-Rollen sind explizit nicht in der
//      Erbfolge — siehe Aras-Entscheidung in 1209: Custom-Rollen haben
//      keine Hierarchie, die wir hier ableiten könnten.
//   2. Admin-Fallback — alle übrigen Admins (nicht schon in heirOrder),
//      sortiert nach deviceId, damit alle Clients deterministisch
//      dieselbe Reihenfolge bilden.
// Gründer selbst und das alte gelöschte Gründer-Konto kommen nie in die Liste.

/**
 * Wer darf übernehmen, wenn der Gründer weg ist?
 *   `listOnly`        — nur die benannte Erbfolge. Steht niemand drauf (oder ist
 *                       keiner mehr Verwalter), gibt es keinen Erben.
 *   `listThenAdmins`  — erst die Liste, dann die übrigen Verwalter (nach
 *                       Geräte-Kennung sortiert, damit alle Geräte dieselbe
 *                       Reihenfolge bilden).
 * Die Einstellung am Haus füttert diesen Modus; bis dahin geben die Aufrufer
 * ihren bisherigen Wert fest mit — die Inaktivitäts-Nachfolge `listOnly`, die
 * Erben-Übergabe `listThenAdmins`.
 */
export type HeirMode = "listOnly" | "listThenAdmins";

/**
 * Was passiert, wenn der Gründer weg ist?
 *   `transfer` — das Haus bleibt stehen und wird weitergegeben.
 *   `dissolve` — das Haus geht mit dem Gründer weg.
 * Gilt für BEIDE Wege: die Inaktivitäts-Nachfolge auf den Geräten und die
 * Erben-Übergabe nach Konto-Löschung. Bei `dissolve` greift auch die Nachfolge
 * auf den Geräten nicht — sonst wäre die Wahl wirkungslos.
 */
export type FounderGoneAction = "transfer" | "dissolve";

/**
 * Spiegel der Server-Fristen der Erben-Übergabe (`HEIR_GRACE_DAYS`,
 * `HEIR_WINDOW_DAYS` in `signaling-server/server.js`). Der Server führt sie —
 * hier stehen sie NUR, um sie in der Oberfläche zu benennen; nichts rechnet
 * client-seitig damit. Ändern sich die Fristen, gehören beide Stellen umgelegt.
 */
export const HEIR_GRACE_DAYS = 60;
export const HEIR_WINDOW_DAYS = 14;

export const DEFAULT_FOUNDER_GONE_ACTION: FounderGoneAction = "transfer";
export const DEFAULT_HEIR_MODE: HeirMode = "listThenAdmins";

/** Positiv-Liste statt Tabellen-Zugriff: ein unbekannter Wert fällt auf den Standard. */
export function normalizeFounderGoneAction(value: unknown): FounderGoneAction {
  return value === "dissolve" ? "dissolve" : DEFAULT_FOUNDER_GONE_ACTION;
}

export function normalizeHeirMode(value: unknown): HeirMode {
  return value === "listOnly" ? "listOnly" : DEFAULT_HEIR_MODE;
}

interface HeirCandidate {
  deviceId: string;
}

interface MemberLike {
  deviceId: string;
  // Optional, weil die Aufrufer aus verschiedenen Quellen kommen (Sync-Payload,
  // localStorage-Bestand); ein Mitglied ohne Rolle ist schlicht kein Verwalter.
  role?: string;
}

export function buildEffectiveHeirOrder(
  members: MemberLike[] | undefined,
  heirOrder: string[] | undefined,
  oldFounderId: string,
  mode: HeirMode = "listThenAdmins",
): string[] {
  const adminIds = new Set(
    (members ?? [])
      .filter(m => m.role === "admin" && m.deviceId !== oldFounderId)
      .map(m => m.deviceId)
  );
  const seen = new Set<string>();
  const result: string[] = [];
  for (const id of heirOrder ?? []) {
    if (!adminIds.has(id)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  if (mode === "listOnly") return result;
  const fallback: string[] = [];
  for (const id of adminIds) {
    if (seen.has(id)) continue;
    fallback.push(id);
  }
  fallback.sort();
  for (const id of fallback) {
    seen.add(id);
    result.push(id);
  }
  return result;
}

export function getCurrentHeirAtIndex(
  members: MemberLike[] | undefined,
  heirOrder: string[] | undefined,
  oldFounderId: string,
  currentHeirIndex: number,
  mode: HeirMode = "listThenAdmins",
): string | null {
  const list = buildEffectiveHeirOrder(members, heirOrder, oldFounderId, mode);
  if (currentHeirIndex < 0 || currentHeirIndex >= list.length) return null;
  return list[currentHeirIndex];
}

// Convenience: bin ich derzeit der Erbe? Wird vom Banner-Render-Pfad genutzt.
export function isCurrentHeir(
  myDeviceId: string,
  members: MemberLike[] | undefined,
  heirOrder: string[] | undefined,
  oldFounderId: string,
  currentHeirIndex: number,
  mode: HeirMode = "listThenAdmins",
): boolean {
  return getCurrentHeirAtIndex(members, heirOrder, oldFounderId, currentHeirIndex, mode) === myDeviceId;
}

/**
 * Die Inaktivitäts-Nachfolge kennt zusätzlich eine Staffel: Erbe an Position N
 * darf erst `N * staggerDays` NACH Ablauf der Gründer-Frist übernehmen, damit
 * ein vorrangiger, aber selbst verschwundener Erbe automatisch übersprungen
 * wird. Die Rechnung steht hier, weil sie an ZWEI Stellen identisch gebraucht
 * wird — im Nachfolge-Takt (darf ich jetzt übernehmen?) und in der Empfänger-
 * Prüfung (durfte der, der es getan hat?). Liefen die auseinander, lehnte der
 * Empfänger legitime Übernahmen ab und das Haus zerfiele in zwei Stände.
 * `-1` = kommt nicht in Frage.
 */
export function heirStaggerIndex(args: {
  members: MemberLike[] | undefined;
  heirOrder: string[] | undefined;
  founderId: string;
  candidateId: string;
  mode?: HeirMode;
}): number {
  // Standard wie überall sonst — ein abweichender Vorgabewert wäre genau die
  // Drift, gegen die diese eine Ableitung gebaut ist.
  return buildEffectiveHeirOrder(args.members, args.heirOrder, args.founderId, args.mode ?? DEFAULT_HEIR_MODE)
    .indexOf(args.candidateId);
}

export function isHeirDueAt(args: {
  staggerIndex: number;
  founderSilentMs: number;
  inactivityDays: number;
  staggerDays: number;
}): boolean {
  if (args.staggerIndex < 0) return false;
  const dueDays = args.inactivityDays + args.staggerIndex * args.staggerDays;
  return args.founderSilentMs >= dueDays * 24 * 60 * 60 * 1000;
}

export type { HeirCandidate, MemberLike };
