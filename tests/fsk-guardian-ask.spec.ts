/**
 * 1714w — Ein betreutes Kind unter Stufe 12 BITTET, es setzt nicht.
 *
 * Aras, Deckblatt 1714: „Eine Ausnahme, wenn ein Konto ein Verwalter hat, der
 * soll dann auch diese FSK 0 und FSK 6 bestimmen aber zum Test zwecken diese
 * Höherstufung soll einfach als anfrage an Verwalter kommen. Nicht mit EUDI oder
 * sonst noch was."
 *
 * Geprüft am gerenderten Schirm (Einstellungen → FSK-Stufe; hiess bis 1714hl anders):
 *  1. Die Wahl steht da — sie verschwindet NICHT. Bis 1714w war sie für ein
 *     betreutes Kind ausgeblendet, und das war die falsche Antwort: das Kind sah
 *     gar keinen Weg zu einer höheren Stufe, obwohl es einen gibt.
 *  2. Was der Verwalter setzen kann, steht zur Wahl — 16 und 18 erscheinen GAR
 *     NICHT (Katalog-Regel 1: kein Eintrag, der ins Leere führt).
 *  3. Über der Grenze trägt der Eintrag ein Schildchen und der Knopf heißt
 *     „Fragen" — erkennbar am Schildchen, nicht am Ausgrauen.
 *  4. Nach dem Fragen steht eine ruhige Bestätigung da, die sagt, dass jetzt
 *     nichts weiter zu tun ist.
 *
 * Dazu zwei Gegenproben auf ZWEI Ebenen, sonst bewiese der Lauf nur, dass
 * irgendetwas zur Bitte wird: unter der Grenze bleibt es beim normalen
 * Speichern (Ebene STUFE), und ohne Verwalter gibt es die Bitte gar nicht
 * (Ebene KONTO) — dort stehen alle fünf Stufen und der Knopf heißt nie
 * „Fragen". Ohne die zweite wäre auch ein Zweig grün, der jedes Konto ins
 * Bitten schickte, und die freie Wahl aus 1714 wäre für alle weg.
 *
 * **Gemessen** (gegen `814bc5b7`, jeder Mutant ein eigener Lauf): heiler Baum
 * 3 von 3 grün. 14 Mutanten, **14 rot**, und jeder stirbt an einem ANDEREN
 * Halt — ein Mutant belegt nur die Zusicherungen BIS zu der, an der er fällt:
 *
 * | Mutant | stirbt an |
 * | --- | --- |
 * | `guardianAsks` fest auf `false` | 16/18 tauchen wieder auf |
 * | Karte für betreutes Kind wieder ausgeblendet | die Wahl ist gar nicht da |
 * | `guardianAsks` fest auf `true` | ohne Verwalter fehlen 16/18 |
 * | nur die Bitten-Stufe angeboten | 0/6/12 nicht mehr vollständig |
 * | Bitten-Grenze auf 16 | kein Schildchen an „Ab 12" |
 * | Gruppe ausgegraut statt Schildchen | „Ab 12" ist nicht mehr anklickbar |
 * | `aria-label` wieder fest auf „Speichern" | der Knopf heißt vorgelesen anders als sichtbar |
 * | Knopf heißt immer „Fragen" | unter der Grenze steht nicht mehr „Speichern" |
 * | Bitte ohne Verwalter | ohne Verwalter steht nicht mehr „Speichern" |
 * | alles wird zur Bitte (`bittenAb = 0`) | „Ab 0" trägt ein Schildchen |
 * | `requestFskApproval` weggelassen | nichts liegt in der Warteschlange |
 * | `setAsked` weggelassen | keine Bestätigung auf dem Schirm |
 * | zweiter Satz der Bestätigung weg | „du musst nichts weiter tun" fehlt |
 * | Hinweis-Text nicht mehr nach Verwalter unterschieden | der Satz „Für eine höhere fragst du sie" fehlt |
 * | **interne Namen umbenannt** (`sichtbar`, `bittenAb`) | — **musste grün bleiben**, war es |
 *
 * Der letzte ist der wichtige: er benennt nur INTERNES um, nicht die Zusage.
 * Wird der Lauf davon rot, hängt er an Namen statt an der Sache und würde bei
 * jedem harmlosen Umbau falsch anschlagen.
 *
 * **Ein Halt ist bewusst ohne eigenen Mutanten:** dass ohne Verwalter NIRGENDS
 * „Fragen" steht (`toHaveCount(0)`). Er ist die Kehrseite des Halts direkt
 * davor — jeder Mutant, der ihn brechen könnte, bricht zuerst den anderen. Er
 * bleibt trotzdem stehen, weil er die Zusage ausspricht; belegt ist er durch
 * seinen Nachbarn, nicht für sich.
 *
 * Im Deploy-Gate: NEIN, bewusst nicht — der Eintrag müsste erst dort grün
 * gesehen werden, wo das Gate läuft. Er läuft als eigener Lauf mit
 * `npx playwright test tests/fsk-guardian-ask.spec.ts`. Was am Verhalten hängt,
 * hält `tests/guardian-fsk-stale.smoke.mjs` (Phase 1, schon im Gate): dass die
 * Bitte rausgeht, was sie trägt und welche Stufen überhaupt zur Bitte werden.
 * Hier steht der SCHIRM, und ein Schirm-Lauf, der nur gelegentlich gefahren
 * wird, ist besser als ein Gate-Eintrag, den niemand grün gesehen hat.
 */
import { test, expect, type Page } from '@playwright/test';

/**
 * Die FSK-Seite der Einstellungen aufbauen und die Wahl-Karte aufklappen.
 * Gemountet statt geklickt: der Weg dorthin führt über das Kopf-Menü und zwei
 * weitere Schirme — den zu klicken misst die Navigation, nicht die Wahl.
 */
async function oeffneStufe(page: Page, mitVerwalter: boolean): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (mv) => {
    const m = await import('/tests/fsk-guardian-ask.mount.ts');
    await m.mountFskSeite(mv);
  }, mitVerwalter);
  await page.getByText('Deine Stufe', { exact: true }).first().click();
  await expect(page.getByRole('radiogroup', { name: 'Alters-Sicht wählen' })).toBeVisible();
}

test('betreutes Kind: die Wahl steht da und wird zur Bitte', async ({ page }) => {
  test.setTimeout(90_000);
  await oeffneStufe(page, true);

  // 1. Die Wahl ist DA — das ist der Kern. Vorher war sie ausgeblendet.
  const gruppe = page.getByRole('radiogroup', { name: 'Alters-Sicht wählen' });
  await expect(gruppe).toBeVisible();
  // Und der Satz darüber sagt, wie es hier läuft.
  await expect(page.getByText(/Für eine höhere fragst du sie/)).toBeVisible();

  // 2. Nur was der Verwalter setzen kann. 16 und 18 gibt es hier gar nicht —
  //    dafür gäbe es weder Wahl noch Bitte.
  for (const da of ['Ab 0', 'Ab 6', 'Ab 12']) {
    await expect(gruppe.getByRole('radio', { name: new RegExp(da) })).toHaveCount(1);
  }
  for (const weg of ['Ab 16', 'Ab 18']) {
    await expect(gruppe.getByRole('radio', { name: new RegExp(weg) })).toHaveCount(0);
  }

  // 3. Über der Grenze: Schildchen, kein Ausgrauen — und der Knopf heißt anders.
  const ab12 = gruppe.getByRole('radio', { name: /Ab 12/ });
  await expect(ab12).toContainText('fragen');
  await expect(ab12).toBeEnabled();
  await ab12.click();
  // Der VORGELESENE Name, nicht nur der sichtbare Text (**R5**) — stünde hier
  // weiter „Speichern", bekäme ein Kind mit Screenreader die falsche Handlung
  // angesagt, während auf dem Schirm „Fragen" steht.
  await expect(page.getByRole('button', { name: 'Fragen' })).toBeVisible();

  // 4. Nach dem Fragen: eine ruhige Bestätigung, und der letzte Satz nimmt dem
  //    Kind die Frage ab, ob es noch etwas tun muss.
  await page.getByRole('button', { name: 'Fragen' }).click();
  await expect(page.getByText('Deine Verwalter wurden gefragt')).toBeVisible();
  await expect(page.getByText(/du musst nichts weiter tun/)).toBeVisible();

  // Und die Bitte liegt wirklich auf dem Weg — nicht nur der Satz auf dem Schirm.
  const wartend = await page.evaluate(() => localStorage.getItem('aregoland_pending_guardian_relays') ?? '');
  expect(wartend, 'die Bitte steht in der Warteschlange').toContain('fsk_request');
  console.log('✓ Wahl sichtbar, 16/18 gar nicht da, Schildchen statt Ausgrauen, Bitte unterwegs');
});

test('unter der Grenze wählt das betreute Kind normal', async ({ page }) => {
  test.setTimeout(90_000);
  await oeffneStufe(page, true);

  // Die Gegenprobe zum Halt oben: was der Verwalter erlaubt hat, ist normal
  // wählbar. Ohne sie bewiese der andere Fall nur, dass ALLES zur Bitte wird.
  const gruppe = page.getByRole('radiogroup', { name: 'Alters-Sicht wählen' });
  const ab0 = gruppe.getByRole('radio', { name: /Ab 0/ });
  await expect(ab0).not.toContainText('fragen');
  await ab0.click();
  await expect(page.getByRole('button', { name: 'Speichern' })).toBeVisible();
  console.log('✓ unter der Grenze: kein Schildchen, normaler Speichern-Knopf');
});

test('ohne Verwalter gibt es die Bitte gar nicht', async ({ page }) => {
  test.setTimeout(90_000);
  await oeffneStufe(page, false);

  // Die zweite Gegenprobe, und sie sitzt auf einer anderen Ebene als die erste:
  // dort ging es um die STUFE, hier um den VERWALTER. Ohne sie bliebe der
  // Bitten-Zweig auch dann grün, wenn er für jedes Konto griffe — und dann wäre
  // die freie Wahl aus 1714 für alle weg.
  const gruppe = page.getByRole('radiogroup', { name: 'Alters-Sicht wählen' });
  for (const alle of ['Ab 0', 'Ab 6', 'Ab 12', 'Ab 16', 'Ab 18']) {
    await expect(gruppe.getByRole('radio', { name: new RegExp(alle) })).toHaveCount(1);
  }
  await gruppe.getByRole('radio', { name: /Ab 18/ }).click();
  await expect(page.getByRole('button', { name: 'Speichern' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Fragen' })).toHaveCount(0);
  console.log('✓ ohne Verwalter: alle fünf Stufen, kein Bitten-Zweig');
});
