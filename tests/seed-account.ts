import type { Page } from '@playwright/test';

/**
 * Konto-Daten für einen Prüflauf setzen — und dabei auf den ECHTEN Zustand
 * warten statt auf die Uhr.
 *
 * Warum es diesen Helfer gibt: Acht Haus-Specs hatten die Einrichtung Zeile für
 * Zeile abgeschrieben, samt einer Kette fester Wartezeiten (`waitForTimeout`).
 * Eine feste Wartezeit ist aber keine Schranke, sondern eine Wette darauf, dass
 * die Maschine gerade schnell genug ist. Im Sammellauf ist sie das nicht: Der
 * App-Start legt die Identität still an und schreibt direkt danach `initFsk()`
 * — also FSK-Stufe 0, unbestätigt. Läuft dieser Schreibvorgang ERST NACH dem
 * Setzen hier, überschreibt er die gesetzte Stufe wieder. Das Konto ist dann
 * unbestätigt, der Erst-Start-Bildschirm bleibt oben und fängt jeden weiteren
 * Klick ab. Genau so ist `diary-narrow.spec.ts` in einem Sammellauf umgefallen,
 * während es allein grün war (1056m).
 *
 * Das Haus hat dazu eine Haltung (`0 App Module.md`, zu `stableBoundingBox`):
 * „Eine feste Wartezeit ist keine Lösung, sondern derselbe Fehler mit größerer
 * Zahl." Darum wartet hier jeder Schritt auf einen Zustand, den man lesen kann.
 *
 * Die Vorab-Wache in Phase 1b (`tests/core-flows-gate.sh`) hält das offen: eine
 * feste Wartezeit als letzte Schranke vor dem Setzen von Konto-Daten macht das
 * Gate rot.
 */

/*
 * Die Ablage-Schlüssel stehen hier absichtlich AUSGESCHRIEBEN in jedem
 * `page.evaluate`, statt als Konstante hineingereicht zu werden. Grund: Die
 * Vorab-Wache (`tests/fixed-wait-guard.mjs`) erkennt einen Konto-Schreibvorgang
 * am ausgeschriebenen Schlüssel. Reicht man ihn als Wert durch, sieht die Wache
 * den Schreibvorgang nicht mehr — und genau dieser Helfer ist der Weg, auf dem
 * ein Rückfall am ehesten wieder hereinkäme. Lesbarer ist es ohnehin.
 */

/**
 * Wartet, bis der App-Start mit seinen EIGENEN Konto-Daten durch ist, und gibt
 * die still erzeugte Geräte-Kennung zurück.
 *
 * Auf BEIDE Schlüssel warten, nicht nur auf die Identität: `createIdentity`
 * schreibt die Identität und ruft danach `initFsk()`. Wer nur die Identität
 * abfragt, kann genau dazwischen durchrutschen — dann steht das eigene FSK
 * schon, und `initFsk()` räumt es hinterher weg.
 */
export async function waitForOwnAccount(page: Page): Promise<string> {
  await page.waitForFunction(
    () => !!localStorage.getItem('aregoland_identity') && !!localStorage.getItem('aregoland_fsk'),
    undefined,
    { timeout: 20_000 },
  );
  return page.evaluate(
    () => JSON.parse(localStorage.getItem('aregoland_identity') || '{}').deviceId as string,
  );
}

/**
 * Setzt die FSK-Stufe auf „bestätigt" und prüft nach, dass der Wert stehen
 * bleibt. Das Nachlesen ist der Punkt: ein Schreibvorgang, den der App-Start
 * eine Zehntelsekunde später überschreibt, sähe ohne diese Kontrolle wie ein
 * Erfolg aus.
 */
export async function setFskVerified(page: Page, level = 18): Promise<void> {
  await page.evaluate((lvl) => {
    const fsk = { level: lvl, verified: true, verifiedAt: new Date().toISOString(), method: 'self' };
    localStorage.setItem('aregoland_fsk', JSON.stringify(fsk));
    window.dispatchEvent(new CustomEvent('aregoland-fsk-updated', { detail: fsk }));
  }, level);
  await page.waitForFunction(
    () => {
      try { return JSON.parse(localStorage.getItem('aregoland_fsk') || '{}').verified === true; }
      catch { return false; }
    },
    undefined,
    { timeout: 10_000 },
  );
}

/**
 * Nach dem Neuladen: warten, bis das Geseedete den zweiten App-Start wirklich
 * überlebt hat — bestätigtes Konto UND das Haus in der Ablage — und der
 * Startbildschirm steht.
 *
 * Die Haus-Kachel ist der Beleg, dass die App fertig gezeichnet hat: Sie
 * erscheint erst, wenn der Erst-Start-Bildschirm weg ist, und der ist genau
 * das, was bei überschriebenem FSK oben kleben bliebe.
 */
export async function waitForSeededSpace(page: Page, spaceId: string): Promise<void> {
  await page.waitForFunction(
    (id) => {
      try {
        if (JSON.parse(localStorage.getItem('aregoland_fsk') || '{}').verified !== true) return false;
        const spaces = JSON.parse(localStorage.getItem('aregoland_spaces') || '[]');
        return Array.isArray(spaces) && spaces.some((s: { id?: string }) => s?.id === id);
      } catch { return false; }
    },
    spaceId,
    { timeout: 20_000 },
  );
  await page.waitForSelector('[data-testid="dashboard-tile-community"]', { timeout: 20_000 });
}

/*
 * Kein Helfer für „… und überlebt einen Neustart": Zwischen dem Klick und dem
 * Neuladen darf zwar keine feste Wartezeit stehen (ist der Schreibvorgang dann
 * noch nicht durch, wirft das Neuladen ihn weg und der Test scheitert an einer
 * Zusicherung, die gar nicht gebrochen ist) — die Specs haben dafür aber schon
 * ihre eigenen Lesefunktionen (`roster`, `memberRoles`, `roomNames`). Die
 * fahren mit `expect.poll(...)` direkt gegen den echten Zustand; ein weiterer
 * Helfer müsste die Bedingung als Text durchreichen und wäre schlechter lesbar.
 */
