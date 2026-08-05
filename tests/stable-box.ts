import type { Locator, Page } from '@playwright/test';

/**
 * Wartet, bis das App-CSS wirklich im Dokument steht.
 *
 * Warum: Der Entwickler-Server spritzt das Stylesheet per JavaScript nach. Bis
 * dahin zeichnet der Browser native Elemente — ein Knopf ist 21 px hoch statt
 * 44, und `getComputedStyle` liefert Browser-Standardwerte statt der Rollen aus
 * dem Farb-System. Auf einer flotten Maschine ist das CSS praktisch immer
 * rechtzeitig da; unter paralleler Last kommt die Messung regelmaessig zuerst.
 *
 * `stableBoundingBox` prueft das fuer seine eigene Messung mit. Wer STILE oder
 * gerenderten Text liest statt Groessen, braucht dieselbe Schranke — dafuer ist
 * dieser Helfer da, aufzurufen einmal am Ende des Mountens.
 *
 * Geprueft wird mit einem eigenen Element und der Tailwind-Klasse `hidden`:
 * ohne das App-CSS ist ein solches div `display: block`, mit ihm `none`.
 */
export async function waitForAppCss(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await new Promise<void>((resolve) => {
      const probe = document.createElement('div');
      probe.className = 'hidden';
      document.body.appendChild(probe);
      const check = () => {
        if (getComputedStyle(probe).display === 'none') {
          probe.remove();
          resolve();
          return;
        }
        requestAnimationFrame(check);
      };
      check();
    });
  });
}

/**
 * Misst die Groesse eines Elements ERST, wenn sie sich nicht mehr aendert.
 *
 * Warum es das gibt: Die Tap-Ziel-Pruefungen (>= 44x44 px, EAA) massen direkt
 * nach dem Mounten — mitten in der Einblend-Animation. Auf einer schnellen
 * Maschine war die Animation da meist schon durch und der Test gruen; auf einer
 * langsameren las dieselbe Pruefung 21 statt 44 px und meldete einen Fehler, den
 * es im Bild nie gab. Damit misst der Test die Maschine statt die Oberflaeche.
 *
 * Der Helfer wartet im Browser auf drei aufeinanderfolgende Frames mit
 * unveraenderter Groesse — also auf das Ende der Animation, nicht auf eine feste
 * Zeitspanne. Eine `waitForTimeout(300)` waere derselbe Fehler nochmal, nur
 * groesser: auf einer noch langsameren Maschine reicht auch das irgendwann nicht.
 *
 * Bricht die Animation nie ab, laeuft der uebliche Playwright-Timeout — der Test
 * schlaegt dann fehl, statt eine Zwischengroesse als Ergebnis auszugeben.
 */
export async function stableBoundingBox(locator: Locator) {
  await locator.evaluate(async (el) => {
    const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

    // ZUERST: Ist das App-CSS ueberhaupt schon da? Der Entwickler-Server spritzt
    // es per JavaScript nach. Bis dahin zeichnet der Browser native Elemente —
    // ein Knopf ist dann 21 px hoch statt 44, und jede Tap-Ziel-Messung misst
    // Unsinn. Auf einer flotten Maschine war das CSS praktisch immer rechtzeitig
    // da; auf dem ausgelasteten Bau-Server kam die Messung regelmaessig zuerst.
    // Nachweis war der Fehlschuss-Screenshot: Serifenschrift und graue
    // Standard-Knoepfe, also die Seite ohne jedes Stylesheet.
    //
    // Geprueft wird mit einem eigenen Element und der Tailwind-Klasse `hidden`:
    // ohne das App-CSS ist ein solches div `display: block`, mit ihm `none`.
    await new Promise<void>((resolve) => {
      const probe = document.createElement('div');
      probe.className = 'hidden';
      document.body.appendChild(probe);
      const check = () => {
        if (getComputedStyle(probe).display === 'none') {
          probe.remove();
          resolve();
          return;
        }
        requestAnimationFrame(check);
      };
      check();
    });

    // Zwei Frames Vorlauf. Eine gerade erst eingehaengte Einblendung laeuft im
    // ersten Frame noch gar nicht — ohne diesen Vorlauf faende der Aufruf unten
    // keine Animation vor und der Helfer meldete die ANFANGSgroesse als „stabil".
    // Genau daran blieb die Toast-Pruefung unter paralleler Last haengen.
    await nextFrame();
    await nextFrame();

    // Auf das Ende aller laufenden Animationen und Uebergaenge warten — inklusive
    // der Kind-Elemente, denn skaliert wird oft der Rahmen, gemessen der Knopf
    // darin. `finished` deckt CSS-Transitions genauso ab wie Keyframes.
    const running = (el as HTMLElement).getAnimations?.({ subtree: true }) ?? [];
    await Promise.all(running.map((animation) => animation.finished.catch(() => undefined)));

    // Sicherheitsnetz fuer alles, was nicht ueber die Animations-API laeuft (etwa
    // ein Nachrechnen des Layouts per JavaScript): auf drei Frames mit
    // unveraenderter Groesse warten.
    await new Promise<void>((resolve) => {
      let lastWidth = -1;
      let lastHeight = -1;
      let stableFrames = 0;
      const tick = () => {
        const rect = (el as HTMLElement).getBoundingClientRect();
        if (rect.width === lastWidth && rect.height === lastHeight) {
          stableFrames += 1;
          if (stableFrames >= 3) {
            resolve();
            return;
          }
        } else {
          stableFrames = 0;
          lastWidth = rect.width;
          lastHeight = rect.height;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  });

  const box = await locator.boundingBox();
  if (!box) throw new Error('Element hat keine Box (nicht sichtbar?)');
  return box;
}
