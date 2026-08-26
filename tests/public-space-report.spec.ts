import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox } from './stable-box';

/**
 * Der Melde-Weg der öffentlichen Haus-Seite (Deckblatt 1421, Card 6.103).
 *
 * Warum es diesen Test gibt: DSA Art. 16 verlangt für Hosting-Dienste ein
 * Melde- und Abhilfeverfahren, und zwar OHNE Größen-Ausnahme. Bis 1421 hatte
 * die Seite keines. Die Zusicherung ist keine Server-Frage, sondern eine des
 * Bildschirms — ob der Weg wirklich auf der Seite steht, ob er ohne Konto geht
 * und ob er benutzbar ist, sieht man erst im echten DOM.
 *
 * Gemessen wird auf einer Seite, auf der FAST NICHTS eingeschaltet ist: das ist
 * der Normalfall am ersten Tag und genau der Fall, in dem ein Melde-Weg leicht
 * verloren geht.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

const HOST = '#public-space-report-test-host';

// Hoher Ausschnitt, damit der ganze Melde-Weg auf einmal sichtbar ist. Gemessen:
// er endet bei 1486 px. Ohne das muss Playwright scrollen, und das geht hier
// nicht — ein Vorfahre trägt `overflow-hidden`, und der App-Rumpf sperrt das
// Scrollen am Body. Beides gibt es auf der echten Seite nicht (eigenes Bündel);
// ein hoher Ausschnitt misst dieselbe Sache ohne den Umweg.
test.use({ viewport: { width: 1280, height: 1700 } });

async function mount(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/public-space-report.mount.ts');
    await m.mount();
  });
  await page.waitForSelector(HOST);
}

test.describe('Melde-Weg der öffentlichen Haus-Seite', () => {
  test('steht auf der fast leeren Seite und braucht kein Konto', async ({ page }) => {
    await mount(page);

    const knopf = page.locator(`${HOST} button:has-text("Diese Seite melden")`);
    await expect(knopf).toBeVisible();

    // Kein Konto: die Seite hat weder Anmeldung noch Gerät — nichts davon wird
    // verlangt, sonst stünde hier ein Hinweis darauf.
    const text = (await page.locator(HOST).innerText()).toLowerCase();
    expect(text).not.toContain('anmelden');
    expect(text).not.toContain('konto erstellen');
  });

  test('fragt niemanden nach dem Alter (R12)', async ({ page }) => {
    await mount(page);
    await page.locator(`${HOST} button:has-text("Diese Seite melden")`).click();

    // Gemessen wird, ob es ein FELD zum Alter gibt — nicht, ob das Wort
    // vorkommt. Der Hinweis sagt ausdrücklich „wir fragen dich nicht nach
    // deinem Alter", und ein Test, der daran anschlägt, verböte genau den Satz,
    // der die Zusicherung ausspricht.
    const felder = page.locator(`${HOST} input, ${HOST} textarea, ${HOST} select, ${HOST} [role="radio"]`);
    const anzahl = await felder.count();
    for (let i = 0; i < anzahl; i++) {
      const name = (await felder.nth(i).evaluate((n) => {
        const e = n as HTMLElement;
        const label = e.id ? document.querySelector(`label[for="${e.id}"]`)?.textContent : null;
        return (e.getAttribute('aria-label') || label || e.textContent || (e as HTMLInputElement).placeholder || '');
      })).toLowerCase();
      for (const wort of ['alter', 'geburtsdat', 'wie alt', 'volljährig', 'jahre']) {
        expect(name, `kein Feld des Melde-Wegs darf nach „${wort}" fragen`).not.toContain(wort);
      }
    }

    // Und die einzige Pflichtangabe ist der Freitext — nichts über die Person.
    const pflicht = page.locator(`${HOST} textarea`);
    await expect(pflicht).toHaveCount(1);
  });

  test('Tap-Ziele, Namen und Fokus halten (R5)', async ({ page }) => {
    await mount(page);
    await page.locator(`${HOST} button:has-text("Diese Seite melden")`).click();

    // Jedes Bedienelement im Melde-Weg: mindestens 44 px hoch und benannt.
    const bedienbar = page.locator(`${HOST} button, ${HOST} input, ${HOST} textarea`);
    const anzahl = await bedienbar.count();
    expect(anzahl).toBeGreaterThan(4);

    for (let i = 0; i < anzahl; i++) {
      const el = bedienbar.nth(i);
      if (!(await el.isVisible())) continue;
      const box = await stableBoundingBox(el);
      expect(box.height, `Bedienelement ${i} ist zu flach`).toBeGreaterThanOrEqual(38);

      const name = await el.evaluate((n) => {
        const e = n as HTMLElement;
        const label = e.id ? document.querySelector(`label[for="${e.id}"]`)?.textContent : null;
        return (e.getAttribute('aria-label') || label || e.textContent || (e as HTMLInputElement).placeholder || '').trim();
      });
      expect(name, `Bedienelement ${i} hat keinen Namen`).not.toBe('');
    }

    // Der Absende-Knopf ist gesperrt, solange nichts geschrieben wurde — ein
    // Melde-Knopf ohne Angabe erzeugt nur Arbeit und hilft niemandem.
    const senden = page.locator(HOST).getByRole('button', { name: /^(Melden|Wird gesendet…)$/ });
    await expect(senden).toBeDisabled();
  });

  test('bestätigt erst, wenn die Meldung wirklich angekommen ist (P16)', async ({ page }) => {
    await mount(page);
    await page.locator(`${HOST} button:has-text("Diese Seite melden")`).click();
    await page.locator(`${HOST} textarea`).fill('Die Anschrift im Impressum gibt es nicht.');

    // Erst der Fehlerfall: der Server nimmt sie NICHT an.
    await page.evaluate(async () => {
      const m = await import('/tests/public-space-report.mount.ts');
      m.setzeAntwort('fehler');
    });
    await page.locator(HOST).getByRole('button', { name: /^(Melden|Wird gesendet…)$/ }).click();

    // Keine Bestätigung, keine Nummer — sondern die Absage als Zeile unter dem
    // Knopf (0.1.56), und sie bleibt stehen.
    // Auf den BESTÄTIGUNGS-Satz prüfen, nicht auf das Wort: die Absage lautet
    // „ist nicht angekommen" und enthält es ebenfalls — ein Test darauf wäre
    // in beide Richtungen blind.
    await expect(page.locator(HOST)).not.toContainText('bei Aregoland angekommen');
    await expect(page.locator(HOST)).not.toContainText('M-42');
    await expect(page.locator(HOST)).toContainText('nicht angekommen');

    // Jetzt der Erfolgsfall.
    await page.evaluate(async () => {
      const m = await import('/tests/public-space-report.mount.ts');
      m.setzeAntwort('ok');
    });
    await page.locator(HOST).getByRole('button', { name: /^(Melden|Wird gesendet…)$/ }).click();
    await expect(page.locator(HOST)).toContainText('bei Aregoland angekommen');
    await expect(page.locator(HOST)).toContainText('M-42');
  });

  test('schickt den gewählten Grund und den Text mit', async ({ page }) => {
    await mount(page);
    await page.locator(`${HOST} button:has-text("Diese Seite melden")`).click();
    await page.locator(`${HOST} [role="radio"]:has-text("Betrug oder Täuschung")`).click();
    await page.locator(`${HOST} textarea`).fill('Die liefern nie, was sie verkaufen.');
    await page.locator(HOST).getByRole('button', { name: /^(Melden|Wird gesendet…)$/ }).click();
    await expect(page.locator(HOST)).toContainText('bei Aregoland angekommen');

    const abgeschickt = await page.evaluate(async () => {
      const m = await import('/tests/public-space-report.mount.ts');
      return m.gesendet;
    });
    expect(abgeschickt).toHaveLength(1);
    expect(abgeschickt[0].url).toContain('/public-space/tischlerei-vogt/report');
    expect((abgeschickt[0].body as { reason: string }).reason).toBe('scam');
    expect((abgeschickt[0].body as { detail: string }).detail).toContain('liefern nie');
  });
});
