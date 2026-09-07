import { expect, type Page } from '@playwright/test';

/**
 * 1714 — Der dritte Schritt des Eingangs: die eigene FSK-Stufe wählen.
 *
 * Steht nach „Neues Konto anlegen" und vor der App. Jeder Lauf, der durch die
 * echte Tür geht, muss ihn nehmen — darum liegt er hier und nicht dreimal
 * abgeschrieben in den einzelnen Dateien.
 *
 * **Der Anker ist, dass die WAHL WEG ist — nicht, dass etwas anderes da ist.**
 * Die Wahl liegt als Overlay über der App, die Kacheln stehen im DOM schon
 * dahinter. Ein Warten auf eine Kachel löst darum auf dem falschen Zweig aus,
 * und der nächste Klick trifft das Overlay statt der Kachel. Genau so ist es
 * gefallen: allein 3 von 3 grün, im Stapel 2 von 4 rot — die Sorte Renn-
 * Bedingung, die ein Prüflauf sich selbst legt.
 *
 * **Ohne Signaling-Server im E2E lehnt die Wahl ab**, und dann trägt der Ausweg
 * „Ohne Änderung weiter" (das Konto bleibt auf FSK 0, dem Zustand, in dem es
 * ohnehin ist). Mit Server ist die Wahl schon durch, und der Ausweg erscheint
 * gar nicht — beide Ausgänge sind hier abgedeckt, damit der Lauf nicht davon
 * abhängt, ob gerade ein Server antwortet.
 *
 * Gemessen (gegen 7fb15b56, Stapel aus vier bzw. sechs Dateien):
 *   mit der ersten Fassung (auf eine Kachel gewartet)  2 von 4 Stapel-Läufen rot,
 *     allein dagegen 3 von 3 grün — der Grund, warum die Kachel nicht taugt.
 *   mit diesem Anker                                    3 von 3 Stapel-Läufen grün.
 *   voller Stapel unter Gate-Bedingungen (`CI=1`)       2 von 2 grün, 31/31.
 *
 * **Ein Rest, der benannt gehört:** ohne `CI=1` fiel im vollen Stapel einmal ein
 * Fall aus `fsk-login-adoption` an einem 30-s-Timeout um. Das ist NICHT dieser
 * Schritt und nicht dieser Umbau — `tests/core-flows-gate.sh` beschreibt genau
 * das als Artefakt der anderen Konfiguration („mehr Gleichzeitigkeit UND kein
 * zweiter Versuch"). Mit `CI=1`, also so wie das Gate wirklich läuft, kam er
 * zweimal sauber durch.
 */
export async function nimmFskWahl(page: Page): Promise<void> {
  const wahl = page.getByRole('heading', { name: 'Was willst du ausprobieren?' });
  await expect(wahl).toBeVisible({ timeout: 25_000 });
  await page.getByRole('button', { name: 'Weiter' }).click();

  const ausweg = page.getByRole('button', { name: 'Ohne Änderung weiter' });
  await expect(async () => {
    const durch = (await wahl.count()) === 0;
    const offen = await ausweg.isVisible().catch(() => false);
    expect(durch || offen).toBe(true);
  }).toPass({ timeout: 25_000 });

  if (await ausweg.isVisible().catch(() => false)) await ausweg.click();
  await expect(wahl).toHaveCount(0);
}
