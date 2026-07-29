import { test, expect, type Page } from '@playwright/test';

/**
 * Angefangener Text überlebt den Neuaufbau der Oberfläche (Support #91).
 *
 * Warum es diesen Test gibt: Aras tippte in der App, bekam einen normalen
 * Telefonanruf, die App ging in den Hintergrund — beim Zurückkommen war der
 * eingetippte Text weg. Android räumt eine App im Hintergrund jederzeit ab und
 * baut die Oberfläche beim Zurückkommen neu auf; das können wir nicht
 * verhindern, also darf ein Neuaufbau nichts kosten. Ob das wirklich trägt,
 * sieht man am Code nicht — nur am echten Ab- und Wieder-Aufbau im Browser.
 *
 * Geprüft am echten `useDraft`-Hook (derselbe, den Chat, Support-Anliegen,
 * Tagebuch und die Formulare benutzen):
 *   - getippter Text steht nach einem Neuaufbau wieder im Feld
 *   - der Anruf-Moment (App geht in den Hintergrund) sichert SOFORT, nicht erst
 *     nach dem Sammel-Fenster
 *   - abgeschickt (Feld wird leer) heißt: Entwurf ist weg und kommt nicht wieder
 *   - zwei Schlüssel (zwei Chats) halten ihre Texte getrennt; der Wechsel
 *     rettet den Text des alten und holt den des neuen
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

const FIELD = '#draft-field';

async function mount(page: Page, key: string | null, withClose = false): Promise<void> {
  await page.evaluate(async ([k, close]) => {
    const m = await import('/tests/draft-input.mount.ts');
    m.mountDraftField(k as string | null, close as boolean);
  }, [key, withClose] as const);
  await page.locator(FIELD).waitFor();
}

async function unmount(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const m = await import('/tests/draft-input.mount.ts');
    m.unmountDraftField();
  });
}

async function stored(page: Page, key: string): Promise<string | null> {
  return page.evaluate(async (k) => {
    const m = await import('/tests/draft-input.mount.ts');
    return m.storedDraft(k);
  }, key);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/draft-input.mount.ts');
    m.clearStoredDrafts();
  });
});

test('getippter Text steht nach einem Neuaufbau wieder im Feld', async ({ page }) => {
  await mount(page, 'chat:room-a');
  await page.locator(FIELD).fill('Hallo, ich wollte gerade fragen ob');

  // Neuaufbau: Komponente weg, React-State weg — wie nach dem Android-Kill.
  await unmount(page);
  await mount(page, 'chat:room-a');

  await expect(page.locator(FIELD)).toHaveValue('Hallo, ich wollte gerade fragen ob');
});

test('der Anruf-Moment sichert sofort, nicht erst nach dem Sammel-Fenster', async ({ page }) => {
  await mount(page, 'chat:room-a');
  // Tippen und SOFORT in den Hintergrund — ohne auf das 400-ms-Sammel-Fenster
  // zu warten. Genau so kommt ein Anruf herein.
  await page.locator(FIELD).fill('mitten im Satz');
  await page.evaluate(async () => {
    const m = await import('/tests/draft-input.mount.ts');
    m.goToBackground();
  });

  // Ohne Warten nachsehen: der Entwurf muss schon geschrieben sein.
  expect(await stored(page, 'chat:room-a')).toContain('mitten im Satz');

  await page.evaluate(async () => {
    const m = await import('/tests/draft-input.mount.ts');
    m.backToForeground();
  });
  await unmount(page);
  await mount(page, 'chat:room-a');
  await expect(page.locator(FIELD)).toHaveValue('mitten im Satz');
});

test('abgeschickt heißt weg — der Entwurf kommt nicht wieder', async ({ page }) => {
  await mount(page, 'chat:room-a');
  await page.locator(FIELD).fill('fertig getippt');
  await page.locator('#draft-send').click();
  await expect(page.locator(FIELD)).toHaveValue('');

  // Der gespeicherte Entwurf muss ebenfalls verschwunden sein — sonst käme der
  // abgeschickte Text beim nächsten Öffnen des Chats wieder hoch.
  await expect.poll(() => stored(page, 'chat:room-a')).toBeNull();

  await unmount(page);
  await mount(page, 'chat:room-a');
  await expect(page.locator(FIELD)).toHaveValue('');
});

test('abgeschickt heißt weg — auch wenn derselbe Klick das Blatt zumacht', async ({ page }) => {
  // Der gefährliche Fall: Blätter und Dialoge (Aufgabe anlegen, Pinnwand,
  // Moment teilen) schließen sich beim Abschicken. React fasst „Feld leeren"
  // und „Blatt zu" zu einem Durchlauf zusammen — die Eingabe ist da schon aus
  // dem Baum genommen, und ein Leeren über den React-Zustand käme nie an. Der
  // abgeschickte Text stünde beim nächsten Öffnen wieder da.
  await mount(page, 'sheet:neu', true);
  await page.locator(FIELD).fill('Milch kaufen');
  // Warten, bis der Entwurf wirklich im Speicher liegt — sonst prüft der Test
  // nur, dass nie etwas geschrieben wurde.
  await expect.poll(() => stored(page, 'sheet:neu')).toContain('Milch kaufen');

  await page.locator('#draft-send').click();
  await expect(page.locator(FIELD)).toBeHidden();
  await expect.poll(() => stored(page, 'sheet:neu')).toBeNull();

  // Blatt erneut öffnen: das Feld muss leer sein.
  await mount(page, 'sheet:neu', true);
  await expect(page.locator(FIELD)).toHaveValue('');
});

test('zwei Chats halten ihre angefangenen Texte getrennt', async ({ page }) => {
  await mount(page, 'chat:room-a');
  await page.locator(FIELD).fill('Text für Anna');

  // Schlüsselwechsel wie beim Wechsel in einen anderen Chat: der offene Text
  // gehört zum ALTEN Chat und muss dorthin gerettet werden.
  await mount(page, 'chat:room-b');
  await expect(page.locator(FIELD)).toHaveValue('');
  await page.locator(FIELD).fill('Text für Ben');

  await mount(page, 'chat:room-a');
  await expect(page.locator(FIELD)).toHaveValue('Text für Anna');
  await mount(page, 'chat:room-b');
  await expect(page.locator(FIELD)).toHaveValue('Text für Ben');
});
