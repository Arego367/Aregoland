/**
 * Die Sonde an der Verwalter-Brücke — was eine Bitte des Kindes wirklich getan
 * hat, auf BEIDEN Geräten (Deckblatt 2025, Card 11.45).
 *
 * WARUM ES SIE BRAUCHT. Support #128: Ein Vater lädt seine Kinder in eine Gruppe
 * ein. Bei den Kindern steht die Einladung und sagt, der Verwalter müsse
 * bestätigen. Bei ihm kommt nie etwas an. Die Diagnose, die er mitschickte,
 * hatte Kategorien für Anrufe, Zustellung, Push, Geräte-Abgleich und Alltag —
 * und für die Brücke, um die es ging, keine einzige Zeile. Vom Verwalter-Gerät
 * aus konnte niemand sehen, ob je eine Bitte ankam; vom Kind-Gerät aus niemand,
 * ob je eine rausging. Beide Seiten schwiegen über dieselbe Sache (**P14**).
 *
 * DIE BEIDEN SEITEN, und was jede schreibt:
 *
 *  - **Kind** ({@link logGuardianOut}) — eingereiht oder abgewiesen und warum,
 *    verschickt an wie viele Verwalter-Geräte, quittiert, weggeräumt. Das ist
 *    der Weg, den `guardian-relay-outbox.ts` geht.
 *  - **Verwalter** ({@link logGuardianIn}) — angekommen, geöffnet oder nicht,
 *    abgelegt oder verworfen und warum, quittiert. Das ist der Weg durch
 *    `handleGuardianRelay` in `use-child-actions.ts`.
 *
 * WAS NIE MITGEHT, und das ist keine Vorsicht, sondern die Zusage dieser Sonden
 * (**R2**, **S2**): kein Name, kein Gruppen-Name, kein Text, keine Kennung eines
 * Menschen. Es steht nur da: welche SORTE Bitte, in welche RICHTUNG, mit welchem
 * ERGEBNIS. Wie viele Verwalter-Geräte bedient wurden, ist eine Zahl — sie sagt
 * dem Menschen, ob sein Zweitgerät überhaupt bekannt ist, und sie sagt über
 * niemanden sonst etwas aus.
 *
 * Die Sorte selbst ist der `t`-Wert aus dem Umschlag und damit englisch wie der
 * Code (`group_join_request`, `space_join_request`, …) — dieselben Wörter, die in
 * `relayKey` und `relayObjectGone` stehen, damit eine Zeile hier und eine Zeile
 * dort dasselbe heißen (**A22**).
 */

import { logDiag } from "@/app/lib/diagnostics";

/** Die Sorte einer Bitte — der `t`-Wert des Umschlags, oder `?` wenn keiner dastand. */
export function relayKind(payload: unknown): string {
  const t = (payload && typeof payload === "object" ? (payload as Record<string, unknown>).t : null);
  return typeof t === "string" && t ? t : "?";
}

/**
 * Kind-Seite. `ergebnis` ist ein kurzes, technisches Wort — `queued`,
 * `queued_stub`, `refused_too_big`, `refused_not_stored`, `refused_reserve`,
 * `sent`, `seal_failed`, `acked`, `dropped_object_gone`, `done`.
 *
 * Die drei mit `refused_` sagen VERSCHIEDENE Dinge, und das ist der Punkt:
 * `refused_too_big` passt nicht in den Umschlag, `refused_reserve` weicht der
 * eigenen Meldung des Kindes (1885k — nur Sorten von draußen), und
 * `refused_not_stored` heißt seit 1885k wirklich „liegt nirgends" statt bloß
 * „nicht im Schlüssel-Speicher" (das Nachhol-Brett zählt jetzt als abgelegt).
 */
export function logGuardianOut(kind: string, ergebnis: string, detail?: string): void {
  logDiag("guardian", `child→guardian ${kind}`, detail ? `${ergebnis} · ${detail}` : ergebnis);
}

/**
 * Verwalter-Seite. `ergebnis` ist ebenso kurz — `arrived`, `not_for_me`,
 * `unsealed`, `filed`, `dropped_not_my_child`, `acked`.
 */
export function logGuardianIn(kind: string, ergebnis: string, detail?: string): void {
  logDiag("guardian", `guardian←child ${kind}`, detail ? `${ergebnis} · ${detail}` : ergebnis);
}
