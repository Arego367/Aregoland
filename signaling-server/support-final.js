/**
 * 990 — Ist ein Support-Anliegen ENDGÜLTIG abgeschlossen (= schreibgeschützt)?
 *
 * NICHT OFFENSICHTLICH: Ein Anliegen wird auf ZWEI ganz verschiedene Arten
 * `closed`, und der Zustand allein unterscheidet sie NICHT:
 *
 *   (a) Nach jeder Team-Antwort, sobald die zugehörige KZ-Aufgabe erledigt ist
 *       („letzte Antwort = Ticket fertig"). Hier liest weiter jemand mit — hakt der
 *       Nutzer nach, öffnet sich das Anliegen wieder und die Nachfrage landet beim
 *       Team. Das ist ein gewollter Weg (618) und muss BESCHREIBBAR bleiben.
 *
 *   (b) Endgültig nach der Aufbewahrungsfrist ohne Aktivität. Die KZ postet davor
 *       einen Abschluss-Kommentar und schließt dann; danach wird der Spiegel in der
 *       KZ geräumt und niemand liest hier mehr mit. Eine Antwort landete im Nichts.
 *       NUR das wird gesperrt.
 *
 * Das einzige Merkmal, das (b) von (a) trennt, ist dieser Abschluss-Kommentar —
 * deshalb hängt die Sperre an ihm und nicht am Zustand.
 *
 * Eigene Datei, damit Server und Smoke-Test dieselbe Funktion benutzen statt zweier
 * Kopien, die auseinanderlaufen.
 */

/**
 * Unsichtbarer Marker im Abschluss-Kommentar. Setzt die KZ ihn, ist die Erkennung
 * unabhängig vom Wortlaut. Bis dahin trägt {@link SUPPORT_FINAL_HEADLINE} die Last.
 */
export const SUPPORT_FINAL_MARKER = '<!-- al-final -->';

/**
 * Fallback: die Überschrift des Abschluss-Kommentars, den die KZ vor dem endgültigen
 * Schließen postet (`forgejoTicketVerabschieden`). Nur die Überschrift, nicht der
 * ganze Text — die Tage-Zahl darin wechselt mit der eingestellten Frist.
 */
export const SUPPORT_FINAL_HEADLINE = /\*\*Dieses Ticket wurde automatisch geschlossen\.\*\*/;

/** Ist DIESER Kommentar der Abschluss-Kommentar der KZ? */
export function isSupportFarewellComment(body) {
  const text = String(body || '');
  return text.includes(SUPPORT_FINAL_MARKER) || SUPPORT_FINAL_HEADLINE.test(text);
}

/**
 * Endgültig abgeschlossen? Beide Bedingungen müssen JETZT gelten: das Issue ist
 * geschlossen UND der Abschluss-Kommentar liegt drin.
 *
 * Die Verknüpfung mit dem Zustand ist der Grund, warum ein wieder geöffnetes
 * Anliegen automatisch wieder beschreibbar ist — der Abschluss-Kommentar bleibt ja
 * als Kommentar stehen, aber `state` ist dann `open`. Nichts wird gemerkt oder
 * eingebrannt; jeder Aufruf fragt Forgejo frisch.
 *
 * Lässt sich der Zustand nicht ermitteln (Issue nicht ladbar, Kommentare nicht
 * abrufbar), wird NICHT gesperrt — die harmlose Richtung: im Zweifel sperren wir
 * niemanden aus.
 *
 * @param comments Schon geladene Kommentare (spart den Abruf). Sonst werden sie hier
 *                 nachgeladen.
 */
export async function supportTicketFinalClosed(repoUrl, authHeaders, issueNumber, issue, comments) {
  if (!issue || issue.state !== 'closed') return false;
  let list = comments;
  if (!Array.isArray(list)) {
    try {
      const cRes = await fetch(`${repoUrl}/issues/${issueNumber}/comments?limit=50`, { headers: authHeaders });
      list = cRes.ok ? await cRes.json() : [];
    } catch {
      return false;
    }
  }
  return (Array.isArray(list) ? list : []).some((c) => isSupportFarewellComment(c?.body));
}
