import { test, expect, type Page } from '@playwright/test';

/**
 * Der Geräte-Bereich zeigt BEIDE Richtungen ohne Umweg (Aufgabe 1349f,
 * `2 Account Module.md` 2.7.2 / `10 Cloud Module.md`).
 *
 * Der Befund, den dieser Lauf festnagelt: Kein eingerichtetes Gerät zeigte
 * seinen eigenen Code. Er lag hinter der Karte „Dieses Gerät neu koppeln", die
 * sich über Reparatur erklärte („wenn der Abgleich dauerhaft nicht mehr
 * klappt") — wer nur ein zweites Gerät dazunehmen wollte, klappte sie nie auf.
 * Aras' Eindruck „beim Kind-Konto gar kein QR-Bild" traf zu, war aber keine
 * Kind-Sache: der Tester sah bei FSK 6, 12 und 18 dreimal denselben Schirm.
 *
 * Vier Zusicherungen, die niemand von Hand nachmisst:
 *  1. Beide Knöpfe stehen nebeneinander in EINER Karte.
 *  2. Ein Klick genügt bis zum Code — kein zweiter Knopf dazwischen. Seit
 *     4225y (Geräte-Seite, Bogen Nest-Wolke-4225) stehen die Wege erst nach
 *     „Gerät verbinden" unten im Geräte-Rahmen; gemeint ist darum: ein Klick
 *     in diesem Feld bis zum Code (kein „Empfang starten" mehr dazwischen).
 *     Von der Seite aus sind es zwei Klicks; die Warnung springt mit einem.
 *  3. Ein Kind unter 12 sieht den Verwalter-Weg ZUERST, kommt aber weiterhin
 *     selbst an den QR-Weg (Weg-Unterschied statt Riegel — ein Riegel dort
 *     schlösse die Konto-Rückholung nach Geräteverlust zu, P4).
 *  4. Der Sprung aus der Ausfall-Warnung landet direkt am Code (bis 1349f
 *     klappte er die Reparatur-Karte auf, die es nicht mehr gibt).
 *
 * Deterministisch: kein WebRTC, kein Signaling, gestubbtes /identity/list,
 * gesetzter localStorage-Stand. Läuft über die baseURL gegen den Dev-Server
 * DIESES Arbeitsordners (playwright.config.ts + assert-own-dev-server.ts).
 */

interface Opts {
  /** Kind-Konto (Identitäts-Flag `is_child`, so liest es `child-lock.ts`). */
  child?: boolean;
  fsk?: number;
  /** Kein Konto-Anker: der Bereich zeigt dann nur den Grund. */
  noAnchor?: boolean;
  /** Hardware-Schlüssel (kein `privateKeyJwk`) — kann den Umschlag nicht öffnen. */
  hardware?: boolean;
  /** Erwiesener Abgleich-Ausfall — die Dauer-Warnung oben steht dann da. */
  syncBroken?: boolean;
}

/**
 * Identität VOR dem App-Start legen, mit einem ECHTEN P-256-Paar: der Code
 * entsteht aus dem rohen EC-Punkt (`buildDeviceAddQrPayload`), an einem
 * Fantasie-JWK wirft er — und der Lauf würde den Fallback-Zweig messen statt
 * des Codes.
 */
async function mount(page: Page, opts: Opts = {}): Promise<void> {
  await page.addInitScript(([child, fsk, noAnchor, hardware, syncBroken]) => {
    (window as unknown as { __seed: Promise<void> }).__seed = (async () => {
      const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      const publicKeyJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
      const privateKeyJwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
      const raw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', raw));
      const deviceId = Array.from(digest.slice(0, 12), (b) => b.toString(16).padStart(2, '0')).join('');
      localStorage.setItem('aregoland_identity', JSON.stringify({
        deviceId,
        publicKeyJwk,
        ...(hardware ? {} : { privateKeyJwk }),
        keyType: 'jwk',
        displayName: 'Prüf-Gerät',
        createdAt: '2026-01-01T00:00:00.000Z',
        ...(child ? { is_child: true } : {}),
      }));
      if (!noAnchor) localStorage.setItem('aregoland_eudi_hash', 'hash-1349f');
      localStorage.setItem('aregoland_fsk', JSON.stringify({
        level: fsk, method: null, eudiHash: noAnchor ? null : 'hash-1349f',
      }));
      if (syncBroken) {
        localStorage.setItem('aregoland_device_sync_broken', JSON.stringify({
          ffffffffffffffffffffffff: { since: '2026-01-01T00:00:00.000Z', lastAt: '2026-01-02T00:00:00.000Z' },
        }));
      }
    })();
  }, [!!opts.child, opts.fsk ?? 18, !!opts.noAnchor, !!opts.hardware, !!opts.syncBroken] as const);

  await page.route('**/identity/list', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ linked_identities: [] }),
    });
  });

  // Erst laden (damit `addInitScript` läuft und den Seed anwirft), auf den Seed
  // warten, dann neu laden — die Boot-Kette liest die Identität beim Start.
  await page.goto('/');
  await page.evaluate(async () => { await (window as unknown as { __seed: Promise<void> }).__seed; });
  await page.reload();
  await page.evaluate(async () => {
    let m: typeof import('./device-list-cluster.mount');
    try {
      m = await import('/tests/device-list-cluster.mount.ts');
    } catch {
      m = await import('/tests/device-list-cluster.mount');
    }
    await m.mountDeviceList();
  });
}

const host = (page: Page) => page.locator('#device-list-host');
const scanBtn = (page: Page) => host(page).getByRole('button', { name: 'Code des anderen Geräts scannen' });
const showBtn = (page: Page) => host(page).getByRole('button', { name: 'Code dieses Geräts zeigen' });
const qrTile = (page: Page) => host(page).getByRole('img', { name: 'Der Code dieses Geräts' });
/** 4225y: the ways sit behind „Gerät verbinden" at the bottom of the device frame. */
const openConnect = async (page: Page) => {
  await host(page).getByRole('button', { name: 'Gerät verbinden', exact: true }).click();
};

test('beide Richtungen stehen nebeneinander', async ({ page }) => {
  await mount(page);
  await openConnect(page);
  await expect(scanBtn(page)).toBeVisible();
  await expect(showBtn(page)).toBeVisible();
});

test('ein Klick genügt bis zum Code', async ({ page }) => {
  await mount(page);
  await openConnect(page);
  await showBtn(page).click();
  // Kein „Empfang starten" mehr dazwischen: der Code steht direkt da.
  await expect(qrTile(page)).toBeVisible({ timeout: 10_000 });
  // 2098aa: Der selbstgebaute „Code kopieren" ist weg — derselbe Code steht als
  // Text im Ablesefeld (0.1.46), mit dem Kopier-Knopf DES BAUSTEINS. Geprüft wird
  // der Kasten und nicht der Knopf: der Knopf gehört dem Baustein und wird dort
  // gehalten (`small-parts.spec.ts`), der Kasten ist das, was diese Stelle zeigt.
  await expect(host(page).getByRole('group', { name: 'Der Code dieses Geräts' })).toBeVisible();
});

test('Kind unter 12: Verwalter-Weg zuerst, QR-Weg bleibt erreichbar', async ({ page }) => {
  await mount(page, { child: true, fsk: 6 });
  await openConnect(page);
  const guardianHint = host(page).getByText('Dein Verwalter kann dein neues Gerät für dich verbinden', { exact: false });
  await expect(guardianHint).toBeVisible();
  // Kein Riegel: der eigene Weg steht weiter offen (P4 — sonst wäre die
  // Konto-Rückholung nach Geräteverlust zu, und die trifft gerade unter 12).
  await expect(showBtn(page)).toBeVisible();
  await expect(scanBtn(page)).toBeVisible();
  // … und der Hinweis steht VOR den Knöpfen, nicht darunter.
  const hintY = (await guardianHint.boundingBox())?.y ?? 0;
  const scanY = (await scanBtn(page).boundingBox())?.y ?? 0;
  expect(hintY).toBeLessThan(scanY);
});

test('Ausfall-Warnung springt direkt an den Code', async ({ page }) => {
  await mount(page, { syncBroken: true });
  // The panel is still closed: the only „Code dieses Geräts zeigen" is the
  // warning's own button, and one press opens the panel AND the code (4225y).
  await expect(showBtn(page)).toHaveCount(1);
  await host(page).getByRole('button', { name: 'Code dieses Geräts zeigen' }).first().click();
  await expect(qrTile(page)).toBeVisible({ timeout: 10_000 });
});

test('Hardware-Schlüssel: Grund steht da, Weg zurück auch', async ({ page }) => {
  await mount(page, { hardware: true });
  await openConnect(page);
  await showBtn(page).click();
  await expect(host(page).getByText('Hardware-Schlüssel', { exact: false })).toBeVisible();
  // P14: eine Absage ohne Weg zurück wäre eine Sackgasse. Der Kopfzeilen-Pfeil
  // heißt ebenfalls „Zurück" und trägt keinen sichtbaren Text — darum über den
  // Text filtern, sonst greift der Selektor beide.
  // 4225y: the frame's own „Abbrechen" (closes „Gerät verbinden") stands
  // below the panel — the first one is the panel's own way back.
  await expect(host(page).getByRole('button').filter({ hasText: 'Abbrechen' }).first()).toBeVisible();
});

test('ohne Konto-Anker steht der echte Grund da, keine Ausweis-Prüfung', async ({ page }) => {
  await mount(page, { noAnchor: true });
  await expect(host(page).getByText('fehlt noch sein Anker', { exact: false })).toBeVisible();
  // Die alte EUDI-Behauptung ist weg — sie versprach eine Prüfung, die es in
  // der Testphase nicht gibt, und nannte einen Klickpfad, den 1056b entfernt hat.
  await expect(host(page).getByText('Ausweis-Prüfung', { exact: false })).toHaveCount(0);
});
