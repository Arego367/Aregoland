/**
 * Zustimmungen, die DIESES Verwalter-Gerät zu einem zweiten Verwalter gegeben
 * hat (1752) — das dauerhafte Gedächtnis des Zustimmungs-Wegs (1586).
 *
 * Wozu: Beim Ersetzen eines Kind-Handys reicht der Verwalter die Verwalter-
 * Kennungen des Kindes an das neue Handy weiter, und das macht daraus seinen
 * Anker-Satz (`guardian-witness.ts`). Weitergereicht wird nur, was dieses Gerät
 * selbst bezeugen kann. Einen Mit-Verwalter hat es hier wirklich einmal
 * gesehen: die Bitte trug die Unterschrift des Kindes über genau diese Kennung
 * (`acceptIncomingConsentRequest`), und der Mensch am Gerät hat zugestimmt.
 * Die Zustimmungs-Frage selbst läuft ab (`CHILD_LINK_REQUEST_TTL_MS`) — dieser
 * Merker bleibt.
 *
 * Gemerkt wird NUR ein Ja. Eine Ablehnung bezeugt nichts.
 *
 * Er erlaubt für sich genommen nichts: bezeugt heißt nicht „gilt". Weitergereicht
 * wird eine Kennung erst, wenn der Server sie AUCH als Verwalter nennt.
 *
 * Bewusst abhängigkeits-arm (nur `local-store`), damit `child-link-consent.ts`
 * beim Zustimmen schreiben kann, ohne den Baum der Prüfstelle einzufangen.
 */

import { writeLocal, localKey } from "@/app/lib/local-store";

const KEY = localKey("aregoland_co_guardian_consents", {
  stays: "device",
  why: "Was dieses Gerät beim Zustimmen selbst gesehen hat; ein anderes eigenes Gerät hat es nie bezeugt.",
});

/** Obergrenze — ein Kind hat höchstens zwei Verwalter, das reicht weit (**R6**). */
const MAX_ENTRIES = 32;

export interface CoGuardianConsent {
  /** Das Kind-Gerät, das um Zustimmung gebeten hat. */
  childId: string;
  /** Der Mit-Verwalter, dem dieses Gerät zugestimmt hat. */
  guardianId: string;
  /** Zeitpunkt der Zustimmung (ISO). */
  at: string;
}

/**
 * ROH gelesen (`localStorage.getItem`), ohne Nachhol-Brett — ein Zeugnis ist eine
 * ERLAUBNIS, keine Warteschlange: was der Speicher nicht angenommen hat, bezeugt
 * nichts (dieselbe Trennlinie wie `guardian-anchors-read.ts`, 1409z).
 */
function readAll(): CoGuardianConsent[] {
  try {
    const arr = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(arr)
      ? arr.filter((e): e is CoGuardianConsent =>
        !!e && typeof e.childId === "string" && !!e.childId
        && typeof e.guardianId === "string" && !!e.guardianId)
      : [];
  } catch {
    return [];
  }
}

/**
 * Eine gegebene Zustimmung merken. `false` = sie liegt NICHT so da (1409m) — die
 * Zustimmung selbst gilt trotzdem; es fehlt dann nur später dieses Zeugnis.
 */
export function rememberCoGuardianConsent(childId: string, guardianId: string): boolean {
  if (!childId || !guardianId) return false;
  const rest = readAll().filter((e) => !(e.childId === childId && e.guardianId === guardianId));
  rest.push({ childId, guardianId, at: new Date().toISOString() });
  return writeLocal(KEY, JSON.stringify(rest.slice(-MAX_ENTRIES)));
}

/** Die Mit-Verwalter, denen dieses Gerät für genau dieses Kind-Gerät zugestimmt hat. */
export function consentedCoGuardianIds(childId: string): string[] {
  if (!childId) return [];
  return readAll().filter((e) => e.childId === childId).map((e) => e.guardianId);
}
