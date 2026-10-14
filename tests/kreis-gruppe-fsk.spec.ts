import { test, expect, type Page } from '@playwright/test';
import { nimmFskWahl } from './fsk-choice-step';

/**
 * „Gruppe anlegen" trägt die STUFE, nicht das Kind-Flag (1358).
 *
 * Seit 1730o trägt „Gruppe anlegen" keine eigene Zahl mehr: es fragt dieselbe
 * Frage wie das Aufgenommen-werden (`groupAdmission`) — unter 12 über den
 * Verwalter, ab 12 selbst, ohne Verwalter selbst, und die Mauer hält ein Konto
 * ohne jeden Nachweis draußen. Die Fälle unten bleiben wahr: das frische Konto
 * steht vor der Mauer (Eintrag fehlt), ab 12 steht er da.
 *
 * Früher stufte der Katalog „Gruppe anlegen" auf 12 (`contact:group-create`,
 * former catalogue text, removed in 2608bz → Menschen). Der Code fragte bis 1358 etwas
 * anderes: `canCreateGroup = !isChildLocked()` — und `isChildLocked()` verlangt
 * ein KIND-Konto auf 0/6. Ein frisches Konto ohne jeden Nachweis trägt das
 * Kind-Flag nie, lag also auf Stufe 0 und durfte trotzdem Gruppen anlegen
 * (gemessen vom Tester in 1354a).
 *
 * Genau dieser Fall wird hier gefahren, und zwar am ECHTEN Weg: frisches Konto
 * anlegen (landet auf FSK 0, ohne Kind-Flag) → Kreis → „+ Gruppe" unter der
 * Liste (seit 3110 dort statt im Kopf-Menü). Ein Prüfstand
 * mit gesetztem Speicher würde die Verwechslung nicht zeigen — sie steckt darin,
 * WELCHE Frage gestellt wird, nicht in einem Wert.
 *
 * Drei Zusicherungen:
 *
 *  1. Unter 12 fehlt die Karte GANZ (Katalog-Regel 1) — nicht abgeblendet,
 *     nicht mit „ab 12" beschriftet. Dass die Liste überhaupt steht, hält der
 *     Gegen-Anker „+ Kind" („Kind hinzufügen") fest; ohne ihn wäre „nicht da"
 *     auch dann grün, wenn der Kreis gar nicht gerendert hätte.
 *  2. Auch der leere Zustand lädt nicht zum Anlegen ein — sonst zeigte ein Weg
 *     auf einen Eintrag, den es nicht gibt.
 *  3. Ab 12 steht der Eintrag da, und zwar SOFORT — ohne Neustart. Ohne diese
 *     Gegenprobe wäre „immer weg" die einfachste Art, grün zu werden.
 *
 * Das Aufgenommen-werden ist seit 1730 eine eigene Frage (`groupAdmission`
 * auf der Empfangsseite, `tests/group-guardian-admission.smoke.mjs`); hier
 * steht allein das Anlegen. Gemessen wird der sichtbare Teil — der ist es, den
 * 1354a gefunden hat.
 *
 * Gegenprobe (Quelltext zurückgebaut, jedes Mal rot):
 *   • In `KreisScreen.tsx` `snapshot.mayGroup` wieder auf `!isChildLocked()`
 *     drehen → Fall 1 und 2 rot (Eintrag steht auf FSK 0 wieder da).
 *   • `canCreateGroup` fest auf `false` → Fall 3 rot.
 *
 * Läuft als:  npx playwright test tests/kreis-gruppe-fsk.spec.ts
 */

/** Der Screenreader-Name der Karte „+ Gruppe" (3110). */
const EINTRAG = 'Gruppe erstellen';
/** Gegen-Anker: „+ Kind" steht IMMER unter der Liste, auf jeder Stufe (keine Stufe im Katalog). */
const ANKER = 'Kind hinzufügen';

/** Frisches Konto anlegen und drin sein — FSK 0, ohne Kind-Flag (wie 1056m). */
async function freshAccount(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByText('Willkommen bei Aregoland')).toBeVisible({ timeout: 20_000 });
  await page.getByText('Ich habe die Datenschutzerkl').click();
  await page.getByRole('button', { name: 'Weiter' }).click();
  await page.getByText('Neues Konto anlegen').first().click();
  await nimmFskWahl(page); // 1714: dritter Schritt des Eingangs
  await expect(page.getByTestId('dashboard-tile-kreis')).toBeVisible({ timeout: 25_000 });
}

async function openKreis(page: Page): Promise<void> {
  await page.getByTestId('dashboard-tile-kreis').click();
  await expect(page.getByRole('heading', { name: 'Kreis' })).toBeVisible({ timeout: 15_000 });
}

/** Die Anlege-Karten stehen unter der Kreis-Liste (0.1.49 `form="card"`, 3110). */
async function waitForList(page: Page): Promise<void> {
  // Der Anker beweist, dass die Liste wirklich steht — sonst prüfte der Test
  // die Abwesenheit von etwas, das in einem leeren Schirm ohnehin nicht
  // dasteht.
  await expect(page.getByRole('button', { name: ANKER })).toBeVisible({ timeout: 10_000 });
}

test.describe('Gruppe anlegen = FSK 12', () => {
  test('Frisches Konto (FSK 0, kein Kind-Flag): kein „Gruppe erstellen"', async ({ page }) => {
    await freshAccount(page);

    // Der Ausgangszustand, der die Verwechslung sichtbar macht: Stufe 0 UND
    // kein Kind-Flag. Steht hier etwas anderes, misst der Test einen anderen Fall.
    const stand = await page.evaluate(() => ({
      level: JSON.parse(localStorage.getItem('aregoland_fsk') || '{}').level ?? 0,
      // Spiegelt `isChildAccount()` — beide Schreibweisen, sonst prüfte der
      // Test eine Hälfte der Frage und hielte ein Kind-Konto für keines.
      isChild: (() => {
        const id = JSON.parse(localStorage.getItem('aregoland_identity') || '{}');
        return id.is_child === true || id.accountType === 'child';
      })(),
    }));
    expect(stand, 'frisches Konto ist nicht mehr FSK 0 / kein Kind — Fall verfehlt')
      .toEqual({ level: 0, isChild: false });

    await openKreis(page);
    await waitForList(page);

    // Regel 1: gar nicht da — weder als Karte noch als gesperrte Karte.
    await expect(page.getByRole('button', { name: EINTRAG })).toHaveCount(0);
    await expect(page.getByText('Leute wählen, Bereiche später einschalten')).toHaveCount(0);

    // Und der leere Zustand schickt niemanden zu einer Karte, die es nicht
    // gibt („Tippe unten auf „+ Gruppe“").
    const rumpf = await page.locator('body').innerText();
    expect(rumpf).not.toContain('+ Gruppe');
  });

  test('Ab Stufe 12 steht der Eintrag da — ohne Neustart', async ({ page }) => {
    await freshAccount(page);
    await openKreis(page);

    // Server-Wahrheit nachstellen: die Stufe kommt vom Anker (`/whoami`,
    // `auth_ok`), nie aus der App selbst. `saveFsk` ist die Stelle, an der sie
    // ankommt — samt Ereignis, auf das die Oberfläche hört.
    await page.evaluate(async () => {
      const { saveFsk } = await import('/src/app/auth/fsk.ts');
      saveFsk({
        level: 12, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi',
      });
    });

    await waitForList(page);
    await expect(page.getByRole('button', { name: EINTRAG })).toBeVisible({ timeout: 10_000 });
  });
});
