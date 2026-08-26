import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox } from './stable-box';

/**
 * Die Webseite-Sektion in den Haus-Einstellungen (Deckblatt 1421k, Card 6.102).
 *
 * Warum es diesen Test gibt: An dieser Stelle entscheidet ein Mensch, was von
 * seinem Haus die Ende-zu-Ende-Verschlüsselung verlässt. Die Zusicherungen sind
 * darum alle welche des Bildschirms — ob wirklich nichts von allein an ist
 * (**P16**), ob der erste Druck fragt statt zu schalten (**S6**), und ob beim
 * Ausschalten die Wahrheit dasteht statt eines beruhigenden Satzes.
 *
 * Am Server sieht man davon nichts: dort kommt in allen Fällen derselbe
 * Aufruf an — oder eben keiner.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

const HOST = '#website-section-test-host';

test.use({ viewport: { width: 1280, height: 1800 } });

type Zustand = 'leer' | 'teils' | 'ruht' | 'laeuft-aus' | 'abgelaufen';

/** Baut die Sektion auf und gibt zurück, welche Laufzeit sie bekommen hat. */
async function mount(page: Page, zustand: Zustand = 'leer'): Promise<string | null> {
  await page.goto('/');
  const laeuftBis = await page.evaluate(async (z) => {
    const m = await import('/tests/website-section.mount.ts');
    const r = await m.mount(z as Zustand);
    return r.laeuftBis;
  }, zustand);
  await page.waitForSelector(HOST);
  return laeuftBis;
}

/**
 * Dasselbe Format wie `datum()` in der Sektion, aber eigenhändig gebaut —
 * nicht dieselbe `Intl`-Zeile noch einmal aufgerufen. Sonst prüfte der Test
 * die Formatierung gegen sich selbst.
 */
const MONATE = [
  'Januar', 'Februar', 'März', 'April', 'Mai', 'Juni',
  'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember',
];
function deutschesDatum(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getDate()).padStart(2, '0')}. ${MONATE[d.getMonth()]} ${d.getFullYear()}`;
}

/** Alle Schalter der Sektion — das Impressum hat bewusst keinen. */
const SCHALTER = `${HOST} [role="switch"]`;

test.describe('Webseite-Sektion — nichts ist von allein an (P16)', () => {
  test('bei frischer Adresse steht jeder Schalter auf aus', async ({ page }) => {
    await mount(page, 'leer');
    const n = await page.locator(SCHALTER).count();
    expect(n).toBeGreaterThan(5);
    for (let i = 0; i < n; i++) {
      await expect(page.locator(SCHALTER).nth(i)).toHaveAttribute('aria-checked', 'false');
    }
    await expect(page.locator(HOST)).toContainText('Noch kein Baustein an');
  });

  test('das Impressum hat ein Schloss statt eines Schalters', async ({ page }) => {
    await mount(page, 'leer');
    // Ein GESPERRTER Schalter wäre ein „geht nicht" ohne Erklärung (P14) —
    // hier steht stattdessen, warum es immer an ist.
    await expect(page.locator(HOST)).toContainText('Steht immer');
    await expect(page.locator(HOST)).toContainText('Pflicht');
    await expect(
      page.locator(HOST).getByRole('switch', { name: /Impressum/ }),
    ).toHaveCount(0);
  });
});

test.describe('Webseite-Sektion — der erste Druck fragt (S6)', () => {
  test('nennt Feld für Feld, was hinausgeht — und schaltet noch nicht', async ({ page }) => {
    await mount(page, 'leer');
    await page.locator(HOST).getByRole('switch', { name: /Kontakt/ }).click();

    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('verlässt die Ende-zu-Ende-Verschlüsselung');
    await expect(dialog).toContainText('ohne Aregoland-Konto');
    // Feld für Feld — nicht „deine Daten".
    await expect(dialog).toContainText('die Anschrift');
    await expect(dialog).toContainText('die Telefonnummer');
    await expect(dialog).toContainText('die Öffnungszeiten');
    // Und was NICHT hinausgeht, steht auch da.
    await expect(dialog).toContainText('Alles andere aus dem Haus');

    // Es ging nichts zum Server — der Dialog ist noch offen.
    let raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    expect(raus).toHaveLength(0);

    // Und nach dem Schließen steht der Schalter immer noch auf aus. Erst
    // danach geprüft: solange der Dialog offen ist, verdeckt sein Overlay den
    // Hintergrund für die Sprachausgabe — der Schalter ist dann richtigerweise
    // gar nicht erreichbar.
    await dialog.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(page.locator(HOST).getByRole('switch', { name: /Kontakt/ }))
      .toHaveAttribute('aria-checked', 'false');
    raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    expect(raus).toHaveLength(0);
  });

  test('Abbrechen schaltet nichts', async ({ page }) => {
    await mount(page, 'leer');
    await page.locator(HOST).getByRole('switch', { name: /Angebot/ }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Abbrechen' }).click();
    const raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    expect(raus).toHaveLength(0);
  });

  test('erst der zweite Druck schickt wirklich etwas los', async ({ page }) => {
    await mount(page, 'leer');
    await page.locator(HOST).getByRole('switch', { name: /Willkommen/ }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Öffentlich schalten' }).click();
    await page.waitForTimeout(300);

    // Ohne Konto auf diesem Gerät kommt der Aufruf gar nicht bis zum Server —
    // dann steht der Grund als Zeile unter der Zeile (0.1.56), und ein „Ja"
    // gibt es nicht (**P16**). Mit Konto ginge der Aufruf raus. Beides ist ein
    // Beweis dafür, dass der zweite Druck etwas auslöst und der erste nicht.
    const raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    const absage = await page.locator(`${HOST} [role="alert"], ${HOST} .text-danger`).count();
    expect(raus.length > 0 || absage > 0).toBe(true);
  });
});

test.describe('Webseite-Sektion — beim Ausschalten die Wahrheit', () => {
  test('sagt, dass Kopiertes nicht zurückzuholen ist', async ({ page }) => {
    await mount(page, 'teils');
    await page.locator(HOST).getByRole('switch', { name: /Willkommen/ }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('sofort weg');
    await expect(dialog).toContainText('nicht zurückholen');
    // Kein beruhigendes „ist wieder privat" — das wäre eine Zusage, die wir
    // nicht halten können (**S7**).
    await expect(dialog).not.toContainText('wieder privat');
  });

  test('zeigt den Stand jedes Bausteins, nicht was möglich wäre', async ({ page }) => {
    await mount(page, 'teils');
    const text = await page.locator(HOST).innerText();
    expect(text).toContain('11.240 Zeichen');       // der lange Rechtstext
    expect(text).toContain('Am Mühlgraben 14');      // das Impressum
    expect(text).toContain('Noch nichts eingetragen'); // die leeren Bausteine
  });
});

test('Tap-Ziele und Namen halten (R5)', async ({ page }) => {
  await mount(page, 'teils');
  const bedienbar = page.locator(`${HOST} button, ${HOST} [role="switch"]`);
  const n = await bedienbar.count();
  expect(n).toBeGreaterThan(8);
  for (let i = 0; i < n; i++) {
    const el = bedienbar.nth(i);
    if (!(await el.isVisible())) continue;
    const box = await stableBoundingBox(el);
    expect(box.height, `Bedienelement ${i} ist zu flach`).toBeGreaterThanOrEqual(38);
    const name = await el.evaluate((node) => {
      const e = node as HTMLElement;
      return (e.getAttribute('aria-label') || e.textContent || '').trim();
    });
    expect(name, `Bedienelement ${i} hat keinen Namen`).not.toBe('');
  }
});

test.describe('Webseite-Sektion — die angeschriebene Laufzeit (1421l)', () => {
  test('zeigt, bis wann die Seite läuft — statt es raten zu lassen', async ({ page }) => {
    const laeuftBis = await mount(page, 'teils');
    await expect(page.locator(HOST)).toContainText('Läuft bis');
    // Das Datum kommt aus dem Mount zurück, statt hier fest zu stehen: ein
    // festes Datum wäre mit dem Warnfenster unten von selbst rot geworden.
    await expect(page.locator(HOST)).toContainText(deutschesDatum(laeuftBis!));
    // Und den Satz, der die Sorge nimmt: von selbst passiert nichts Böses.
    await expect(page.locator(HOST)).toContainText('verlängert sie sich von selbst');
    await expect(page.locator(HOST)).toContainText('bevor sie ausläuft');
    // Weit vor dem Ablauf steht dort KEINE Warnung — sonst wäre der Ton
    // dauernd laut und am Tag 29 nicht mehr zu unterscheiden.
    await expect(page.locator(HOST)).not.toContainText('läuft in');
    await expect(page.locator(HOST)).not.toContainText('geht sie schlafen');
  });

  test('sagt in den letzten 30 Tagen Bescheid — mit Tag, Stichtag und Folge', async ({ page }) => {
    // Aras (1421u): „Kein EMail, das soll in der App Informiert werden, da wo
    // es bestellt wird, nicht anderswo." Also GENAU hier — und der Server
    // schickt dazu nur einen inhaltsfreien Weckruf. Ohne diesen Zustand wäre
    // „Wir sagen Bescheid, bevor sie ausläuft" ein Satz ohne Einlösung (P16):
    // die Karte sah am Tag 29 aus wie am Tag 300.
    const laeuftBis = await mount(page, 'laeuft-aus');
    await expect(page.locator(HOST)).toContainText('Deine Webseite läuft in');
    await expect(page.locator(HOST)).toContainText('Tagen ab');
    // Der Stichtag steht dabei, nicht nur die Restzeit.
    await expect(page.locator(HOST)).toContainText(deutschesDatum(laeuftBis!));
    // Und was am Stichtag passiert — schlafen, nicht weg (S7).
    await expect(page.locator(HOST)).toContainText('geht sie schlafen');
    await expect(page.locator(HOST)).toContainText('ein halbes Jahr für dich reserviert');
    // Der Weg heraus steht daneben, nicht in einem Menü.
    await expect(
      page.locator(HOST).getByRole('button', { name: 'Um ein Jahr verlängern' }),
    ).toBeVisible();
  });

  test('die Warnung behauptet nicht, die Seite sei gelöscht', async ({ page }) => {
    await mount(page, 'laeuft-aus');
    const text = (await page.locator(HOST).innerText()).toLowerCase();
    // Am Stichtag ruht sie und ist ein halbes Jahr zurückzuholen. „Gelöscht"
    // oder „verloren" wäre die falsche Angst (S7).
    expect(text).not.toContain('gelöscht');
    expect(text).not.toContain('verloren');
    expect(text).not.toContain('unwiderruflich');
  });

  test('eine abgelaufene Seite lässt sich noch verlängern, statt nur zu melden', async ({ page }) => {
    // Zwischen „Laufzeit vorbei" und „der stündliche Takt war da" liegt bis zu
    // eine Stunde. In der Zeit ist die Seite noch online und der Server nimmt
    // eine Verlängerung an — ein „geht nicht" wäre hier unwahr (P14).
    await mount(page, 'abgelaufen');
    await expect(page.locator(HOST)).toContainText('Deine Webseite ist abgelaufen');
    await expect(page.locator(HOST)).toContainText('geht demnächst schlafen');
    await page.locator(HOST).getByRole('button', { name: 'Um ein Jahr verlängern' }).click();
    await page.waitForTimeout(300);
    const raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    expect(raus.filter((r: { url: string }) => r.url.includes('/site-renew'))).toHaveLength(1);
  });

  test('verlängern schickt eine gründer-signierte Erneuerung', async ({ page }) => {
    await mount(page, 'teils');
    await page.locator(HOST).getByRole('button', { name: 'Um ein Jahr verlängern' }).click();
    await page.waitForTimeout(300);
    const raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    const renew = raus.filter((r: { url: string }) => r.url.includes('/site-renew'));
    expect(renew).toHaveLength(1);
    const body = renew[0].body as { signature?: string; timestamp?: number; sender_id?: string };
    expect(body.signature, 'ohne Unterschrift nähme der Server sie ohnehin nicht').toBeTruthy();
    expect(typeof body.timestamp).toBe('number');
  });

  test('eine ruhende Seite hat einen Zurückholen-Knopf, keinen Verlängern-Knopf', async ({ page }) => {
    await mount(page, 'ruht');
    // Der Fall OHNE Laufzeit: dort ist gerade nichts am Laufen, und genau dann
    // braucht der Gründer den Knopf. Eine frühere Fassung zeigte hier gar
    // nichts, weil sie nur an der Laufzeit hing.
    await expect(page.locator(HOST)).toContainText('Deine Seite ruht gerade');
    await expect(page.locator(HOST)).toContainText('weiter für dich reserviert');
    await expect(page.locator(HOST).getByRole('button', { name: 'Seite zurückholen' })).toBeVisible();
    await expect(page.locator(HOST).getByRole('button', { name: 'Um ein Jahr verlängern' })).toHaveCount(0);
  });

  test('sagt bei einer ruhenden Seite nicht, sie sei weg', async ({ page }) => {
    await mount(page, 'ruht');
    const text = (await page.locator(HOST).innerText()).toLowerCase();
    // „gelöscht" / „verloren" wäre unwahr: die Adresse ist reserviert und der
    // Inhalt liegt noch da (S7 — nichts behaupten, was nicht stimmt).
    expect(text).not.toContain('gelöscht');
    expect(text).not.toContain('verloren');
  });
});

test.describe('Webseite-Sektion — der Ausgang (1421m)', () => {
  test('„Adresse abgeben" sagt, was wirklich passiert — nicht „gelöscht"', async ({ page }) => {
    await mount(page, 'teils');
    await page.locator(HOST).getByRole('button', { name: 'Abgeben' }).click();

    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('Adresse abgeben?');
    await expect(dialog).toContainText('ein halbes Jahr für dich reserviert');
    await expect(dialog).toContainText('mit einem Druck zurück');
    // Das Haus bleibt — nur der Auftritt geht. Bis 1421 war „lösche das Haus"
    // der einzige Ausweg, und genau den soll niemand hier wiederfinden.
    await expect(dialog).toContainText('Dein Haus bleibt');
    const text = (await dialog.innerText()).toLowerCase();
    expect(text).not.toContain('haus löschen');
    expect(text).not.toContain('lösche das haus');
  });

  test('abgeben schickt eine Erneuerung, die das Abgeben mit unterschreibt', async ({ page }) => {
    await mount(page, 'teils');
    await page.locator(HOST).getByRole('button', { name: 'Abgeben' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Adresse abgeben' }).click();
    await page.waitForTimeout(300);

    const raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    const renew = raus.filter((r: { url: string }) => r.url.includes('/site-renew'));
    expect(renew).toHaveLength(1);
    const body = renew[0].body as { abgeben?: boolean; signature?: string };
    // Der Schalter muss MITGESCHICKT werden — der Server prüft ihn gegen die
    // Unterschrift, ein Weglassen wäre eine Verlängerung statt eines Abgebens.
    expect(body.abgeben).toBe(true);
    expect(body.signature).toBeTruthy();
  });

  test('eine ruhende Seite bietet das Abgeben nicht noch einmal an', async ({ page }) => {
    await mount(page, 'ruht');
    await expect(page.locator(HOST).getByRole('button', { name: 'Abgeben' })).toHaveCount(0);
    await expect(page.locator(HOST).getByRole('button', { name: 'Seite zurückholen' })).toBeVisible();
  });
});
