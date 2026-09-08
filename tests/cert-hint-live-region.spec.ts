import { test, expect, type Page } from '@playwright/test';
import { waitForAppCss } from './stable-box';

/**
 * Der Melde-Bereich des Beglaubigungs-Hinweises bleibt beim Übergang DERSELBE
 * DOM-Knoten (Aufgabe 1657g, Card 4.79).
 *
 * WORUM ES GEHT. `GuardianCertBanner` lässt seit 1657a einen leeren
 * `role="status"`-Bereich stehen, auch wenn kein Fall vorliegt. Der Grund ist
 * **R5**: eine Sprachausgabe liest eine Live-Region nur vor, wenn sich deren
 * INHALT ändert, während sie schon im Baum steht. Kommt sie zusammen mit ihrem
 * Text herein, sagt NVDA/JAWS/VoiceOver in aller Regel nichts. Seit 1657 ist
 * genau das der Regelfall: der Hinweis erscheint mitten in der Sitzung, sobald
 * jemand in einen Kreis kommt.
 *
 * WARUM ER TROTZDEM NICHTS TAT, und warum dieser Lauf existiert. Der Griff hängt
 * an einer zweiten, leiseren Bedingung: `role`/`aria-live` müssen in BEIDEN
 * Zweigen am OBERSTEN Element stehen. React gleicht nach Typ und Position ab —
 * beide Zweige geben ein `div` an derselben Stelle, der Knoten wird also
 * weiterverwendet. Trug der gefüllte Zweig die Rolle erst am Kind, verlor der
 * wiederverwendete Knoten sie, und die Region mit dem Text war ein NEUER Knoten.
 * Gemessen im Browser (Befund des Prüfers, 1657g): der markierte Knoten trug
 * nachher `role=null`, `aria-live=null` und den ganzen Hinweis-Text.
 *
 * WAS DIE BESTEHENDEN LÄUFE DAVON NICHT SEHEN — und das ist der Grund, warum es
 * ein eigener Lauf ist und keine Zeile in einem alten:
 *  - `space-anchor-notice.spec.ts` fragt, OB ein `role="status"` mit
 *    `aria-live="polite"` da ist. Das ist auch wahr, wenn der Knoten gerade
 *    frisch entstanden ist — also genau im kaputten Fall.
 *  - `cert-hint-locked.spec.ts` fragt den Vorlese-Baum hinter einer Sperre
 *    (**S16**) und liest TEXT, nicht Knoten-Identität.
 *  - Die `*.mount`-Läufe der Nachbar-Banner rendern EINEN Zustand und messen
 *    ihn; ein Übergang kommt darin nicht vor.
 *
 * WAS ER NICHT IST: eine Quelltext-Prüfung. Er liest keine Zeile
 * `GuardianCertBanner.tsx`, hängt an keinem Bezeichner und an keiner JSX-Form —
 * er stellt den Übergang im Browser her und fragt das Ergebnis. Eine Umbauform,
 * die die Zusage hält, macht ihn nicht rot.
 *
 * WAS ER NICHT MISST: was eine echte Sprachausgabe daraus macht. Hier ist
 * keine. Gemessen ist der DOM-Zustand — die Voraussetzung, an der der Griff
 * hängt. Ob TalkBack/VoiceOver daraus wirklich eine Ansage machen, ist Verhalten
 * der Umgebung und keine Zusage, die wir geben können (dieselbe Grenze wie in
 * `cert-hint-locked.spec.ts`).
 *
 * JEDER HALT HAT EINEN ANKER. Der Lauf prüft eine Eigenschaft, die an einer noch
 * leeren Seite trivial wahr wäre — „kein Knoten hat die Marke verloren" stimmt
 * ohne jeden Knoten. Vor jedem Ablesen steht darum ein positiver Anker: erst
 * muss der leere Bereich WIRKLICH markiert worden sein, dann muss der Text
 * WIRKLICH dastehen. Fehlt eines, wird der Lauf ROT statt still zu bestehen
 * (dieselbe Bauform und derselbe Grund wie in `cert-hint-locked.spec.ts`, 1562at).
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

type Vorher = { da: boolean; rolle: string | null; live: string | null; text: string };
type Nachher = {
  textDa: boolean; bereichDa: boolean; derselbeKnoten: boolean;
  rolle: string | null; live: string | null; markeVerloren: boolean;
};

/**
 * Den Helfer im Browser holen — dieselbe Doppel-Form wie in
 * `device-unlisted-banner.spec.ts` (**A13**): der Dev-Server liefert ihn mal
 * mit, mal ohne Endung aus.
 */
async function helfer(page: Page) {
  return page.evaluateHandle(async () => {
    try {
      return await import('/tests/cert-hint-live-region.mount.ts');
    } catch {
      return await import('/tests/cert-hint-live-region.mount');
    }
  });
}

test('der Melde-Bereich bleibt beim Erscheinen derselbe Knoten', async ({ page }) => {
  await page.goto('/');
  const m = await helfer(page);
  await page.evaluate((mod) => mod.mountLeer(), m);
  await waitForAppCss(page);

  // ANKER 1: der leere Bereich steht wirklich da und ist markiert. Ohne ihn
  // misst alles danach gegen nichts.
  const vorher = await page.evaluate((mod) => mod.markiereBereich(), m) as Vorher;
  expect(vorher.da, 'Aufbau: der leere Melde-Bereich steht im Baum').toBe(true);
  expect(vorher.rolle, 'Aufbau: er ist eine Statusregion').toBe('status');
  expect(vorher.live, 'Aufbau: er ist höflich angekündigt').toBe('polite');
  expect(vorher.text, 'Aufbau: er ist LEER — sonst stand der Hinweis schon').toBe('');

  // Den Fall mitten in der Sitzung herstellen, ohne Neuladen.
  await page.evaluate((mod) => mod.loeseKreisAus(), m);
  // Auf den Wirt eingegrenzt: die App selbst bringt eigene Statusregionen mit,
  // und ein unbegrenzter Zugriff waere mehrdeutig statt falsch — er wuerde den
  // Lauf aus einem Grund rot machen, der mit der Zusage nichts zu tun hat.
  await expect(page.locator('#cert-hint-live-region-host [role="status"]')).not.toBeEmpty();

  const nachher = await page.evaluate((mod) => mod.messeNachher(), m) as Nachher;

  // ANKER 2: der Hinweis ist wirklich erschienen. Sonst prüften die Zeilen
  // darunter einen Übergang, der gar nicht stattgefunden hat.
  expect(nachher.textDa, 'Anker: der Hinweis ist mitten in der Sitzung erschienen').toBe(true);
  expect(nachher.bereichDa, 'Anker: es gibt eine Statusregion mit dem Hinweis').toBe(true);

  // DIE EIGENTLICHE ZUSAGE.
  expect(
    nachher.derselbeKnoten,
    nachher.markeVerloren
      ? 'die Region ist NEU — der wiederverwendete Knoten hat role/aria-live verloren. '
        + 'role/aria-live gehören in BEIDEN Render-Zweigen ans OBERSTE Element (1657g).'
      : 'die Region mit dem Hinweis ist nicht der Knoten, der vorher leer dastand',
  ).toBe(true);

  // Und sie ist immer noch das, was sie sein soll — sonst wäre „derselbe
  // Knoten" erfüllt und trotzdem wertlos.
  expect(nachher.rolle, 'sie ist weiterhin eine Statusregion').toBe('status');
  expect(nachher.live, 'sie ist weiterhin höflich angekündigt').toBe('polite');
});
