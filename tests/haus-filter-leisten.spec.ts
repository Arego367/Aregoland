/**
 * Die zwei Filter-Leisten im Haus-Bildschirm (1268).
 *
 * **Der Befund:** Beide Leisten trugen ihre Beschriftungen hartkodiert im
 * Quelltext — der Platzhalter „Haus suchen…", die vier Screenreader-Namen
 * („Sprache", „Sortierung", „Schlagwort", „Alters-Filter (FSK)"), die Einträge
 * „Alle Sprachen"/„Alle Tags"/„A–Z"/„Mitglieder"/„Neueste"/„Aktivität"/„bis
 * FSK N" und im Sortier-Untermenü der eigenen Häuser „Aktivität"/„Name
 * A–Z"/„Tags"/„Zuletzt beigetreten". Ein Text, der gar nicht im Sprach-System
 * steht, ist kein Sprach-Rückstand: der Wartungs-Loop kann ihn nicht erreichen,
 * er bleibt in ALLEN 27 Sprachen deutsch. Die leise Sorte — nichts stürzt ab,
 * nichts wird rot, es sieht nur für 26 Sprachen falsch aus.
 *
 * Dazu ein zweiter, sichtbarer Bruch in derselben Leiste: die Sprach-Auswahl
 * führte eine von Hand gepflegte Liste aus 11 der 27 Sprachen. Die Sprache
 * eines Hauses ist die App-Sprache seines Gründers, und der Filter startet auf
 * genau dieser Sprache — wer die App auf Maltesisch stellt, bekam ein LEERES
 * Feld (`SelectField` findet den Wert nicht und zeigt den Platzhalter) und
 * durchsuchte still nur maltesische Häuser, ohne dass irgendwo stand, warum
 * nichts kommt (**P14**). Und ein maltesisches Haus war über den Filter
 * überhaupt nicht zu finden.
 *
 * Geprüft wird darum:
 *   1. Die Beschriftungen der Entdecken-Leiste kommen wirklich aus dem
 *      Sprach-System — der Lauf tauscht die Schlüssel vor dem Öffnen aus und
 *      erwartet den getauschten Text. Ein hartkodierter Quelltext ließe sich
 *      davon nicht beeindrucken.
 *   2. „bis FSK N" setzt die Stufe als PLATZHALTER ein und klebt sie nicht an:
 *      der getauschte Text stellt Stufe und Wort um, und genau so muss es
 *      dastehen. Eine zusammengeklebte Zeichenkette könnte das nicht.
 *   3. Dasselbe für das Sortier-Untermenü der eigenen Häuser (zweite Leiste,
 *      nur sichtbar, wenn schon ein Haus da ist).
 *   4. Die Sprach-Auswahl bietet ALLE 27 App-Sprachen an, nicht eine Auswahl
 *      davon — gemessen gegen `lib/languages.ts`, die einzige Quelle.
 *
 * Gegenproben, jede einzeln eingebaut und gemessen (Mutant jedes Mal im Baum
 * belegt, nicht nur beschrieben):
 *   * Entdecken-Leiste zurück auf die sieben hartkodierten Stellen → 2 rot
 *     (Fall 1 und Fall 2 — Fall 2 hängt am selben Screenreader-Namen), 2 grün.
 *   * NUR `bis FSK ${l}` wieder zusammengeklebt → genau 1 rot (Fall 2), 3 grün.
 *   * NUR das Sortier-Untermenü zurück auf hartkodiert → genau 1 rot (Fall 3),
 *     3 grün.
 *   * NUR die Sprach-Liste zurück auf die 11 von Hand gepflegten → genau 1 rot
 *     (Fall 4), 3 grün.
 * Gegen den heilen Stand: 6 Läufe (4 ohne, 2 mit CI=1), 24 von 24 grün, kein
 * Wackler; ~55 s je Lauf, davon das meiste der App-Start.
 *
 * **Läuft bewusst NICHT im Deploy-Gate.** Drei Gründe, in dieser Reihenfolge:
 * die Hälfte, die still verrotten könnte — ein Schlüssel verschwindet aus
 * `de.json`, und auf dem Schirm steht sein Name — hängt schon im Gate
 * (`i18n-missing-keys.smoke.mjs`); die Schwester-Datei zum selben Bildschirm
 * (`space-discover-card.spec.ts`, 1207) steht aus demselben Grund draußen, und
 * eine von zweien drinnen wäre keine Kuratierung, sondern Zufall; und
 * `tests/core-flows-gate.sh` gehörte beim Bauen einem anderen Platz (1414),
 * zwei Plätze fassen nie dieselbe Datei an. Was hier ÜBER das Gate hinausgeht,
 * ist der Schutz gegen ein erneutes Hartkodieren — eine app-weite Lücke, die
 * kein Prüflauf deckt und die einem allgemeinen Wächter gehört, nicht einem
 * Gate-Eintrag je Bildschirm. Die Zahlen oben stehen da, damit wer ihn doch
 * einträgt, ihn nicht ungemessen setzen muss.
 */

import { test, expect, type Page } from '@playwright/test';
import { LANGUAGES } from '../src/app/lib/languages';

/** Schmaler Handy-Schirm — dieselbe Größe wie in `space-discover-card.spec.ts`. */
const HANDY = { width: 360, height: 740 };

/**
 * Ein eigenes Haus im Speicher. Die zweite Leiste (Sortieren/Filtern der
 * EIGENEN Häuser) steht erst im Menü, wenn `spaces.length > 0` — ohne Haus gibt
 * es nichts zu sortieren, und dann prüfte der Fall nichts.
 */
const EIGENES_HAUS = {
  id: 'space-1268-test',
  name: 'Mein Testhaus',
  description: '',
  template: 'community',
  color: 'purple',
  founderId: 'AC-FREMD-GRUENDER-1268',
  members: [],
  posts: [],
  channels: [],
  rooms: [],
  customRoles: [],
  tags: [],
  createdAt: new Date().toISOString(),
  visibility: 'private',
  fsk: 12,
};

/** FSK-12-Konto anlegen und die App hochfahren — Aufbau wie in `space-discover-card.spec.ts`. */
async function openApp(page: Page, mitEigenemHaus = false): Promise<string[]> {
  const fehler: string[] = [];
  page.on('pageerror', (e) => fehler.push(String(e)));

  await page.setViewportSize(HANDY);

  // Hinter der Test-Adresse steht nur Vite, kein Signaling-Server.
  await page.route('**/identity/id-taken*', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }),
  );
  await page.route('**/identity/revocation-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }),
  );
  await page.route('**/identity/suspension-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }),
  );
  await page.route('**/spaces?**', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"spaces":[]}' }),
  );

  await page.goto('/');
  await page.evaluate(
    async ({ haus, mitHaus }) => {
      const { createIdentity } = await import('/src/app/auth/identity.ts');
      await createIdentity('Aras Test');
      const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
      recordPrivacyConsent();
      const { saveFsk } = await import('/src/app/auth/fsk.ts');
      saveFsk({ level: 12, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' });
      if (mitHaus) localStorage.setItem('aregoland_spaces', JSON.stringify([haus]));
    },
    { haus: EIGENES_HAUS, mitHaus: mitEigenemHaus },
  );
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-menschen"]', { state: 'visible' });
  return fehler;
}

/**
 * Die Texte austauschen, BEVOR die Ansicht sich aufbaut — der erste Aufbau
 * liest dann schon den getauschten Text. Genau daran scheitert ein
 * hartkodierter Quelltext: er zeigt weiter das deutsche Original.
 */
async function textecTauschen(page: Page, texte: Record<string, string>): Promise<void> {
  await page.evaluate(async (t) => {
    const i18n = (await import('/src/i18n/i18n.ts')).default;
    i18n.addResourceBundle('de', { spaces: t }, true);
  }, texte);
}

/** Startseite → Haus → Menü. */
async function menueOeffnen(page: Page): Promise<void> {
  await page.getByTestId('dashboard-tile-community').click();
  await page.getByRole('button', { name: 'Menü' }).click();
}

/** Startseite → Haus → Menü → „Neues Haus" → „Häuser entdecken". */
async function entdeckenOeffnen(page: Page): Promise<void> {
  await menueOeffnen(page);
  await page.getByRole('menuitem', { name: 'Neues Haus' }).click();
  await page.getByRole('button', { name: /Häuser entdecken/i }).click();
}

/** Ein Auswahlfeld an seinem Screenreader-Namen aufklappen. */
async function feldAufklappen(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name, exact: true }).click();
}

test.describe('Filter-Leisten im Haus-Bildschirm (1268)', () => {
  test('die Entdecken-Leiste beschriftet sich aus dem Sprach-System', async ({ page }) => {
    const fehler = await openApp(page);
    await textecTauschen(page, {
      searchPlaceholder: 'PRUEFTEXT-SUCHE',
      discoverLangAria: 'PRUEFTEXT-SPRACHE',
      discoverLangAll: 'PRUEFTEXT-ALLE-SPRACHEN',
      sortMenu: 'PRUEFTEXT-SORTIERUNG',
      discoverSortName: 'PRUEFTEXT-AZ',
      discoverSortMembers: 'PRUEFTEXT-MITGLIEDER',
      discoverSortNewest: 'PRUEFTEXT-NEUESTE',
      discoverSortActivity: 'PRUEFTEXT-AKTIVITAET',
      discoverTagAria: 'PRUEFTEXT-SCHLAGWORT',
      discoverTagAll: 'PRUEFTEXT-ALLE-TAGS',
      discoverFskFilterAria: 'PRUEFTEXT-ALTERSFILTER',
    });
    await entdeckenOeffnen(page);

    // Das Suchfeld: Platzhalter UND Screenreader-Name hängen am selben Schlüssel.
    await expect(page.getByPlaceholder('PRUEFTEXT-SUCHE')).toBeVisible();
    await expect(
      page.getByPlaceholder('Haus suchen…'),
      'der alte, hartkodierte Platzhalter darf nicht mehr auftauchen',
    ).toHaveCount(0);

    // Die vier Felder tragen ihren Screenreader-Namen aus dem Sprach-System —
    // ohne ihn ist die Leiste für eine Sprachausgabe vier namenlose Knöpfe (R5).
    for (const name of [
      'PRUEFTEXT-SPRACHE',
      'PRUEFTEXT-SORTIERUNG',
      'PRUEFTEXT-SCHLAGWORT',
      'PRUEFTEXT-ALTERSFILTER',
    ]) {
      await expect(
        page.getByRole('button', { name, exact: true }),
        `das Feld „${name}" muss seinen Namen aus dem Sprach-System tragen`,
      ).toBeVisible();
    }

    // Und die Einträge in den aufgeklappten Listen.
    await feldAufklappen(page, 'PRUEFTEXT-SPRACHE');
    await expect(page.getByRole('menuitemradio', { name: 'PRUEFTEXT-ALLE-SPRACHEN' })).toBeVisible();
    await page.keyboard.press('Escape');

    await feldAufklappen(page, 'PRUEFTEXT-SORTIERUNG');
    for (const name of [
      'PRUEFTEXT-AZ',
      'PRUEFTEXT-MITGLIEDER',
      'PRUEFTEXT-NEUESTE',
      'PRUEFTEXT-AKTIVITAET',
    ]) {
      await expect(page.getByRole('menuitemradio', { name })).toBeVisible();
    }
    await page.keyboard.press('Escape');

    await feldAufklappen(page, 'PRUEFTEXT-SCHLAGWORT');
    await expect(page.getByRole('menuitemradio', { name: 'PRUEFTEXT-ALLE-TAGS' })).toBeVisible();
    await page.keyboard.press('Escape');

    expect(fehler, 'kein Fehler in der Konsole').toEqual([]);
  });

  test('„bis FSK N" setzt die Stufe als Platzhalter ein', async ({ page }) => {
    await openApp(page);
    // Stufe und Wort stehen im getauschten Text in ANDERER Reihenfolge als im
    // deutschen Original. Genau das kann eine zusammengeklebte Zeichenkette
    // (`bis FSK ${l}`) nicht — sie hängt die Zahl immer hinten an.
    await textecTauschen(page, {
      discoverFskFilterAria: 'PRUEFTEXT-ALTERSFILTER',
      discoverFskUpTo: '{{level}} PRUEFTEXT-STUFE',
    });
    await entdeckenOeffnen(page);

    // Das Konto steht auf FSK 12; angeboten wird 0, 6, 12 (nie höher als die
    // eigene Stufe), vorausgewählt die volle eigene. Gefragt ist der SICHTBARE
    // Text im geschlossenen Feld — sein Screenreader-Name ist das `aria-label`
    // und sagt über die gewählte Stufe nichts.
    const fskFeld = page.getByRole('button', { name: 'PRUEFTEXT-ALTERSFILTER', exact: true });
    await expect(fskFeld).toContainText('12 PRUEFTEXT-STUFE');

    await feldAufklappen(page, 'PRUEFTEXT-ALTERSFILTER');
    for (const stufe of ['0', '6', '12']) {
      await expect(
        page.getByRole('menuitemradio', { name: `${stufe} PRUEFTEXT-STUFE` }),
        `Stufe ${stufe} muss den Platzhalter eingesetzt haben`,
      ).toBeVisible();
    }
    await expect(
      page.getByRole('menuitemradio', { name: /bis FSK/ }),
      'der alte, zusammengeklebte Text darf nicht mehr auftauchen',
    ).toHaveCount(0);
  });

  test('das Sortier-Untermenü der eigenen Häuser beschriftet sich aus dem Sprach-System', async ({ page }) => {
    const fehler = await openApp(page, true);
    await textecTauschen(page, {
      sortModeActivity: 'PRUEFTEXT-MODUS-AKTIVITAET',
      sortModeName: 'PRUEFTEXT-MODUS-NAME',
      sortModeTags: 'PRUEFTEXT-MODUS-TAGS',
      sortModeJoined: 'PRUEFTEXT-MODUS-BEIGETRETEN',
    });
    await menueOeffnen(page);

    // Das Untermenü steht flach im selben Menü (AppMenu: kein seitliches
    // Flyout), die vier Einträge sind also direkt sichtbar.
    for (const name of [
      'PRUEFTEXT-MODUS-AKTIVITAET',
      'PRUEFTEXT-MODUS-NAME',
      'PRUEFTEXT-MODUS-TAGS',
      'PRUEFTEXT-MODUS-BEIGETRETEN',
    ]) {
      await expect(page.getByRole('menuitem', { name, exact: true })).toBeVisible();
    }
    for (const alt of ['Name A–Z', 'Zuletzt beigetreten']) {
      await expect(
        page.getByRole('menuitem', { name: alt, exact: true }),
        `der alte, hartkodierte Text „${alt}" darf nicht mehr auftauchen`,
      ).toHaveCount(0);
    }

    expect(fehler, 'kein Fehler in der Konsole').toEqual([]);
  });

  test('die Sprach-Auswahl bietet alle 27 App-Sprachen an', async ({ page }) => {
    await openApp(page);
    await entdeckenOeffnen(page);
    await feldAufklappen(page, 'Sprache');

    // Gemessen gegen `lib/languages.ts` — die einzige Quelle, aus der auch die
    // App-Sprachwahl liest. Eine zweite, von Hand gepflegte Liste hier hieße:
    // ein Haus in einer der fehlenden Sprachen ist über den Filter nie zu
    // finden, und wer die App auf diese Sprache stellt, sieht ein leeres Feld.
    for (const sprache of LANGUAGES) {
      await expect(
        page.getByRole('menuitemradio', { name: sprache.name, exact: true }),
        `„${sprache.name}" (${sprache.code}) fehlt in der Sprach-Auswahl`,
      ).toHaveCount(1);
    }
    // Die 27 plus „Alle Sprachen".
    await expect(page.getByRole('menuitemradio')).toHaveCount(LANGUAGES.length + 1);
  });
});
