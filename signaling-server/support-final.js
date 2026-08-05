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
 *       einen Abschluss-Kommentar mit dem Marker {@link SUPPORT_FINAL_MARKER} und
 *       schließt dann; danach wird der Spiegel in der KZ geräumt und niemand liest
 *       hier mehr mit. Eine Antwort landete im Nichts. NUR das wird gesperrt.
 *
 * Das einzige Merkmal, das (b) von (a) trennt, ist dieser Abschluss-Kommentar —
 * deshalb hängt die Sperre an ihm und nicht am Zustand.
 *
 * Eigene Datei, damit Server und Smoke-Test dieselbe Funktion benutzen statt zweier
 * Kopien, die auseinanderlaufen.
 */

/**
 * DAS Merkmal: unsichtbarer Marker, den die KZ in die erste Zeile des Abschluss-
 * Kommentars setzt (`forgejoPoller.ts` → `ENDGUELTIG_MARKER`).
 *
 * Am formulierten TEXT darf die Erkennung NICHT hängen (Aras): der ändert sich mit
 * der eingestellten Frist (die Tage-Zahl steht drin) und mit jeder Umformulierung —
 * und zwar so, dass es niemandem auffällt, weil gesperrte Anliegen dann einfach
 * wieder offen wären. Gleiche Schreibweise wie die bestehenden Marker (`al-user`,
 * `al-id`), also derselbe Kanal, den die App ohnehin liest.
 *
 * Toleranz absichtlich identisch zur KZ-Seite (`istEndgueltigGeschlossen`):
 * Leerraum im Marker egal, Groß/Klein egal. Zwei Seiten, die dasselbe erkennen
 * sollen, dürfen sich nicht in der Strenge unterscheiden.
 */
export const SUPPORT_FINAL_MARKER = /<!--\s*al-closed-final\s*-->/i;

/**
 * NUR für Alt-Anliegen: die Überschrift des Abschluss-Kommentars, wie er vor dem
 * Marker aussah. Anliegen, die davor endgültig geschlossen wurden, tragen keinen
 * Marker — ohne diesen Rückfall würden ausgerechnet sie wieder beschreibbar.
 *
 * Für NEUE Abschlüsse ist der Marker allein zuständig; wird der Text umformuliert,
 * läuft dieser Rückfall einfach leer und nichts bricht.
 */
export const SUPPORT_FINAL_LEGACY_HEADLINE = /\*\*Dieses Ticket wurde automatisch geschlossen\.\*\*/;

/**
 * Ein Beitrag der App/des Nutzers — trägt den App-Marker im Footer
 * (`buildSupportFooter`). Spiegelt `istAppNachricht` der KZ.
 */
const SUPPORT_USER_COMMENT = /<!--\s*al-user\s*-->|<!--\s*al-id:/i;

/**
 * Ist DIESER Kommentar der Abschluss-Kommentar der KZ?
 *
 * NICHT OFFENSICHTLICH — Beiträge des Nutzers zählen hier NIE mit: sonst könnte sich
 * jemand selbst aussperren, indem er den Marker (oder den alten Abschluss-Satz) in
 * seine eigene Nachricht schreibt. Das Urteil darf nur auf dem beruhen, was von uns
 * kommt.
 */
export function isSupportFarewellComment(body) {
  const text = String(body || '');
  if (SUPPORT_USER_COMMENT.test(text)) return false;
  return SUPPORT_FINAL_MARKER.test(text) || SUPPORT_FINAL_LEGACY_HEADLINE.test(text);
}

/**
 * Den Marker aus einem Kommentar entfernen, bevor er zum Nutzer geht (Aras: „muss
 * beim Anzeigen rausgefiltert werden"). Die App zeigt Team-Antworten als REINEN
 * TEXT — ein HTML-Kommentar verschwindet dort nicht von selbst, er stünde wörtlich
 * in der Sprechblase.
 */
export function stripSupportFinalMarker(body) {
  return String(body || '').replace(new RegExp(SUPPORT_FINAL_MARKER.source, 'gi'), '').trim();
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
