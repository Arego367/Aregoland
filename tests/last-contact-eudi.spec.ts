import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Eskalation der Tage-Sperre (Aufgabe 1011c, 2 Mein Konto Modul.md 2.8.6).
 *
 * Warum es diesen Test gibt: Bis hierher öffnete sich die Sperre „letzter
 * Kontakt zu lange her" von selbst, sobald wieder Kontakt bestand — es reichte
 * also, ein gestohlenes Gerät ans Netz zu hängen. Die Eskalation schließt genau
 * das. Sie ist damit eine Sicherheits-Zusage, und eine Zusage ohne Beweis ist
 * Werbung: der Kern dieses Tests ist nicht, dass die Sperre erscheint, sondern
 * dass sie sich **nicht** öffnen lässt, wenn wieder Kontakt besteht — und dass
 * sie einen Neustart übersteht.
 *
 * Geprüft wird:
 *   - ohne Eskalation öffnet ein frischer Kontakt die Sperre (Verhalten bleibt)
 *   - MIT Eskalation tut er das nicht — weder über das Kontakt-Ereignis noch
 *     über den dabei frisch geschriebenen Zeitstempel
 *   - der Riegel liegt im Speicher und hält den Neustart aus
 *   - der EUDI-Hash öffnet sie; ein falscher Hash nicht
 *   - der Notfall-Knopf ist am Sperrbildschirm da (R3 — eine Sperre, die sich
 *     nicht von selbst öffnet, darf niemanden von der Notfall-Hilfe abschneiden)
 *   - Einrichtungs-Sperre: unter FSK 18 sichtbar, aber gesperrt, mit Begründung;
 *     mit FSK 18 nur nach richtig eingetipptem Hash
 *   - EAA am Nachweis-Dialog und am Sperrbildschirm
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

const HOST = '#last-contact-eudi-host';
const GATE = '#gate-state';
const DIALOG = '[role="dialog"]';

const de = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, '../src/i18n/locales/de.json'), 'utf8'),
) as { settings: Record<string, string>; lockEmergency: Record<string, string> };

type Mount = typeof import('./last-contact-eudi.mount');
type MountOptions = Parameters<Mount['mountGate']>[0];

async function mount(
  page: Page,
  which: 'gate' | 'settings' | 'lockedModal',
  opts: MountOptions,
): Promise<void> {
  await page.goto('/');
  await page.evaluate(
    async ({ which: w, opts: o }) => {
      let m: Mount;
      try {
        m = await import('/tests/last-contact-eudi.mount.ts');
      } catch (e) {
        // Gegen einen Dev-Server aus einem FREMDEN Arbeitsordner schützt
        // tests/assert-own-dev-server.ts (globalSetup). Dieser Zweig bleibt als
        // lokales Netz: fehlt der Mount-Helfer, liefert der SPA-Fallback
        // index.html mit HTTP 200, und der Import platzt erst beim Auswerten.
        throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
      }
      if (w === 'gate') await m.mountGate(o);
      else if (w === 'settings') await m.mountSettings(o);
      else await m.mountLockedModal(o);
    },
    { which, opts },
  );
  await page.waitForSelector(HOST, { state: 'attached' });
}

/** Einen gültigen Kontakt nachstellen (Gerät ist wieder online). */
async function contact(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const m = await import('/tests/last-contact-eudi.mount.ts');
    await m.fireContact();
  });
}

async function gateReason(page: Page): Promise<string> {
  return (await page.locator(GATE).getAttribute('data-reason')) ?? '';
}

async function latched(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    const m = await import('/tests/last-contact-eudi.mount.ts');
    return m.isLatched();
  });
}

test.describe('Tage-Sperre — Eskalation greift', () => {
  test('ohne Eskalation öffnet ein frischer Kontakt die Sperre wieder', async ({ page }) => {
    // Der Bestand: das Fenster ist abgelaufen, die Sperre steht.
    await mount(page, 'gate', { eudiEscalation: false, windowMs: 60_000, contactAgeMs: 600_000 });
    expect(await gateReason(page)).toBe('stale-contact');

    // Gerät wieder online → die Sperre hebt sich von selbst. Das war und bleibt
    // das Verhalten von Schalter 2 ohne Eskalation.
    await contact(page);
    expect(await gateReason(page)).toBe('none');
  });

  test('mit Eskalation öffnet ein frischer Kontakt sie NICHT', async ({ page }) => {
    await mount(page, 'gate', { eudiEscalation: true, windowMs: 60_000, contactAgeMs: 600_000 });
    expect(await gateReason(page)).toBe('stale-contact-eudi');

    // Genau der Angriff, um den es geht: Diebesgerät wieder ans Netz. Der
    // Kontakt schreibt dabei auch einen frischen Zeitstempel — die Sperre darf
    // trotzdem nicht fallen, sonst wäre die ganze Einstellung wirkungslos.
    await contact(page);
    expect(await gateReason(page)).toBe('stale-contact-eudi');
    expect(await latched(page), 'Riegel liegt nicht im Speicher').toBe(true);
  });

  test('der Riegel übersteht den Neustart', async ({ page }) => {
    // Nachgestellter Neustart: Riegel liegt, letzter Kontakt ist FRISCH (das
    // Gerät war zwischendurch online). Ohne Speicher-Riegel wäre die Sperre
    // damit weg — ein Neustart wäre der Weg daran vorbei.
    await mount(page, 'gate', {
      eudiEscalation: true,
      windowMs: 60_000,
      contactAgeMs: 0,
      latched: true,
    });
    expect(await gateReason(page)).toBe('stale-contact-eudi');
  });

  test('ein abgeschalteter Schalter lässt niemanden ausgesperrt zurück', async ({ page }) => {
    // Riegel liegt, aber die Eskalation ist aus (z.B. vorher abgeschaltet).
    // Dann darf er niemanden festhalten — sonst hinge man an einer Sperre, die
    // es gar nicht mehr gibt.
    await mount(page, 'gate', {
      eudiEscalation: false,
      windowMs: 60_000,
      contactAgeMs: 0,
      latched: true,
    });
    expect(await gateReason(page)).toBe('none');
  });
});

test.describe('Tage-Sperre — Aufsperren per EUDI-Hash', () => {
  test('richtiger Hash öffnet, falscher nicht', async ({ page }) => {
    await mount(page, 'lockedModal', { eudiEscalation: true, latched: true });

    const field = page.locator(`${HOST} input`).first();
    const unlock = page.locator(`${HOST} button`, { hasText: de.settings.accountLockedUnlockBtn });

    // Falscher Hash: Fehlermeldung, Riegel bleibt liegen.
    await field.fill('falscher-hash');
    await unlock.click();
    await expect(page.locator(`${HOST} [role="alert"]`)).toContainText(
      de.settings.accountLockedHashMismatch,
    );
    expect(await latched(page), 'Riegel fiel bei falschem Hash').toBe(true);

    // Richtiger Hash: Riegel weg.
    await field.fill('test-eudi-hash-1011c');
    await unlock.click();
    await expect.poll(() => latched(page)).toBe(false);
  });

  test('Notfall-Hilfe öffnet sich IM Sperrbildschirm', async ({ page }) => {
    // Der Kern von 1033: Vorher wechselte der Knopf auf den Hilfe-Bildschirm —
    // der wird innerhalb der App-Schale gezeichnet und lag damit UNTER diesem
    // Overlay. Der Knopf feuerte also brav sein Ereignis, und der Nutzer sah
    // trotzdem nichts. Darum prüft dieser Test nicht mehr, ob etwas ausgelöst
    // wird, sondern ob die Nummern wirklich SICHTBAR sind (R3).
    await mount(page, 'lockedModal', { eudiEscalation: true, latched: true });
    const dialog = page.locator(`${HOST} [role="dialog"]`);
    const field = page.locator(`${HOST} input`).first();

    await page.locator(`${HOST} button`, { hasText: de.settings.accountLockedEmergencyBtn }).click();

    // Die Liste steht in DERSELBEN Überlagerung — nicht dahinter.
    await expect(dialog.getByText(de.lockEmergency.title)).toBeVisible();
    await expect(dialog.getByRole('link', { name: /112/ }).first()).toBeVisible();
    await expect(field).toHaveCount(0);

    // Der Knopf, der hierher führte, ist weg — ohne Zutun fiele der Fokus auf
    // `document.body`, und wer mit der Sprachausgabe arbeitet, stünde im Nichts.
    expect(
      await page.evaluate(() => document.activeElement?.id ?? ''),
      'Fokus liegt nicht auf der Überschrift der Notfall-Hilfe',
    ).toBe('lock-emergency-title');

    // Und die Sperre gibt dabei nichts frei: Riegel liegt weiter, das Overlay
    // deckt weiter zu.
    expect(await latched(page), 'Der Notfall-Weg hat die Sperre aufgehoben').toBe(true);
    await expect(dialog).toHaveAttribute('aria-modal', 'true');

    // Zurück führt sichtbar auf die Aufsperr-Ansicht.
    await dialog.getByRole('button', { name: de.lockEmergency.back }).click();
    await expect(field).toBeVisible();
  });

  test('Notfall-Hilfe trägt ohne Netz', async ({ page }) => {
    // Die schärfste Bedingung aus 0.27: Die Geräte-Sperre hält `fetch` und
    // `WebSocket` zu, das Offline-Gate steht per Definition ohne Verbindung. Ein
    // nachzuladendes Stück wäre dort ein Fehlschlag statt einer Hotline. Hier
    // wird nach dem Mounten JEDE weitere Anfrage abgeschnitten — was danach noch
    // erscheint, lag schon im Bundle.
    await mount(page, 'lockedModal', { eudiEscalation: true, latched: true });
    await page.route('**/*', (route) => route.abort());

    await page.locator(`${HOST} button`, { hasText: de.settings.accountLockedEmergencyBtn }).click();
    const dialog = page.locator(`${HOST} [role="dialog"]`);
    await expect(dialog.getByRole('link', { name: /110/ }).first()).toBeVisible();
    await expect(dialog.getByRole('link', { name: /112/ }).first()).toBeVisible();
  });

  test('der Sperrbildschirm sagt, dass Online-Sein hier nicht reicht', async ({ page }) => {
    await mount(page, 'lockedModal', { eudiEscalation: true, latched: true });
    const text = (await page.locator(HOST).textContent()) ?? '';
    expect(text).toContain(de.settings.staleContactLockedTitle);
    expect(text).toContain(de.settings.staleContactLockedHint);
  });
});

/** Die Tage-Sperre-Karte aufklappen und stehen lassen (Animation abgewartet). */
async function openLastContactCard(page: Page): Promise<void> {
  const header = page.locator(`${HOST} button[aria-expanded][aria-controls]`, {
    hasText: de.settings.securityLockLastContactTitle,
  });
  await header.click();
  await expect(header).toHaveAttribute('aria-expanded', 'true');
  const panel = page.locator(`[id="${await header.getAttribute('aria-controls')}"]`);
  await panel.waitFor({ state: 'visible' });
  await expect
    .poll(async () => {
      const before = (await panel.boundingBox())?.height ?? -1;
      await page.waitForTimeout(80);
      return before === ((await panel.boundingBox())?.height ?? -2) && before > 0;
    })
    .toBe(true);
}

function escalationSwitch(page: Page) {
  return page.locator(`${HOST} button[role="switch"][aria-label="${de.settings.securityLockLastContactEudiRow}"]`);
}

test.describe('Tage-Sperre — Einrichtungs-Sperre', () => {
  test('unter FSK 18: sichtbar, aber gesperrt und mit Begründung', async ({ page }) => {
    await mount(page, 'settings', { fskLevel: 16, lastContactLock: true });
    await openLastContactCard(page);

    // Nicht verstecken (der Sicherheits-Zustand bleibt sichtbar), sondern
    // sperren und sagen warum.
    await expect(escalationSwitch(page)).toBeVisible();
    await expect(escalationSwitch(page)).toBeDisabled();
    await expect(page.locator(HOST)).toContainText(de.settings.securityLockLastContactEudiFskHint);
  });

  test('mit FSK 18: erst nach richtig eingetipptem Hash', async ({ page }) => {
    await mount(page, 'settings', { fskLevel: 18, lastContactLock: true });
    await openLastContactCard(page);
    await expect(escalationSwitch(page)).toBeEnabled();

    await escalationSwitch(page).click();
    const dialog = page.locator(DIALOG).filter({
      hasText: de.settings.securityLockLastContactEudiSetupTitle,
    });
    await expect(dialog).toBeVisible();
    // Schritt 1 zeigt den Hash und warnt.
    await expect(dialog).toContainText(de.settings.securityLockLastContactEudiSetupNotice);
    await expect(dialog).toContainText('test-eudi-hash-1011c');

    // Schritt 2 zeigt ihn NICHT mehr — sonst wäre das Eintippen keine Aussage.
    await dialog.getByRole('button', { name: de.settings.securityLockLastContactEudiSetupSaved }).click();
    await expect(dialog).toContainText(de.settings.securityLockLastContactEudiSetupConfirm);
    await expect(dialog).not.toContainText('test-eudi-hash-1011c');

    // Falscher Hash → Fehler, Schalter bleibt aus.
    const proof = dialog.locator('input').first();
    const confirm = dialog.getByRole('button', {
      name: de.settings.securityLockLastContactEudiSetupConfirmBtn,
    });
    await proof.fill('daneben');
    await confirm.click();
    await expect(dialog.locator('[role="alert"]')).toContainText(
      de.settings.accountLockedHashMismatch,
    );
    expect(
      await page.evaluate(async () => {
        const m = await import('/tests/last-contact-eudi.mount.ts');
        return m.readSettings().lastContactEudiEnabled;
      }),
    ).toBe(false);

    // Richtiger Hash → Schalter an, gespeichert.
    await proof.fill('test-eudi-hash-1011c');
    await confirm.click();
    await expect(dialog).toBeHidden();
    await expect(escalationSwitch(page)).toHaveAttribute('aria-checked', 'true');
    expect(
      await page.evaluate(async () => {
        const m = await import('/tests/last-contact-eudi.mount.ts');
        return m.readSettings().lastContactEudiEnabled;
      }),
    ).toBe(true);
  });

  test('ohne Hash auf dem Gerät geht der Nachweis gar nicht erst los', async ({ page }) => {
    await mount(page, 'settings', { fskLevel: 18, lastContactLock: true, withEudiHash: false });
    await openLastContactCard(page);
    await escalationSwitch(page).click();
    const dialog = page.locator(DIALOG).filter({
      hasText: de.settings.securityLockLastContactEudiSetupTitle,
    });
    await expect(dialog).toContainText(de.settings.accountLockedNoHash);
    await expect(
      dialog.getByRole('button', { name: de.settings.securityLockLastContactEudiSetupSaved }),
    ).toBeDisabled();
  });

  test('einmal an, lässt es sich immer wieder ausschalten — auch unter FSK 18', async ({ page }) => {
    // Sonst wäre ein späterer FSK-Wechsel eine Falle: der Schalter stünde auf
    // AN und liesse sich nicht mehr anfassen.
    await mount(page, 'settings', { fskLevel: 6, lastContactLock: true, eudiEscalation: true });
    await openLastContactCard(page);
    await expect(escalationSwitch(page)).toBeEnabled();
    await escalationSwitch(page).click();
    expect(
      await page.evaluate(async () => {
        const m = await import('/tests/last-contact-eudi.mount.ts');
        return m.readSettings().lastContactEudiEnabled;
      }),
    ).toBe(false);
  });
});

interface Control {
  name: string;
  tag: string;
  w: number;
  h: number;
}

async function controls(page: Page, root: string, within = 'button, input'): Promise<Control[]> {
  return page.evaluate(([sel, pick]) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`Nicht gemountet: ${sel}`);
    return [...el.querySelectorAll(pick)].map((n) => {
      const r = n.getBoundingClientRect();
      const labelled = n.id ? document.querySelector(`label[for="${n.id}"]`) : null;
      return {
        name: (n.getAttribute('aria-label') ?? labelled?.textContent ?? n.textContent ?? '').trim(),
        tag: n.tagName.toLowerCase(),
        w: Math.round(r.width),
        h: Math.round(r.height),
      };
    });
  }, [root, within] as const);
}

function expectAccessible(found: Control[], atLeast: number): void {
  expect(found.length).toBeGreaterThanOrEqual(atLeast);
  for (const c of found) {
    expect(c.name, `Bedien-Element ohne Screenreader-Namen: ${JSON.stringify(c)}`).not.toBe('');
    expect(c.w, `Tap-Ziel zu schmal: ${JSON.stringify(c)}`).toBeGreaterThanOrEqual(44);
    expect(c.h, `Tap-Ziel zu flach: ${JSON.stringify(c)}`).toBeGreaterThanOrEqual(44);
  }
}

test.describe('Tage-Sperre — EAA', () => {
  test('Nachweis-Dialog: Namen und Tap-Ziele in beiden Schritten', async ({ page }) => {
    await mount(page, 'settings', { fskLevel: 18, lastContactLock: true });
    await openLastContactCard(page);
    await escalationSwitch(page).click();
    const dialog = page.locator(DIALOG).filter({
      hasText: de.settings.securityLockLastContactEudiSetupTitle,
    });
    await expect(dialog).toBeVisible();
    // Der Dialog fährt mit `zoom-in-95` hoch — mitten darin misst ein 44-px-Knopf
    // 42 px, die Prüfung schlüge fälschlich an.
    await dialog.evaluate(async (el) => {
      await Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished));
    });
    // Schritt 1: „Abbrechen" + „Habe ich gespeichert".
    expectAccessible(await controls(page, DIALOG), 2);

    await dialog.getByRole('button', { name: de.settings.securityLockLastContactEudiSetupSaved }).click();
    await expect(dialog).toContainText(de.settings.securityLockLastContactEudiSetupConfirm);
    // Schritt 2: Feld + „Nochmal zeigen" + „Sperre einschalten".
    expectAccessible(await controls(page, DIALOG), 3);
  });

  test('Sperrbildschirm: Namen und Tap-Ziele', async ({ page }) => {
    await mount(page, 'lockedModal', { eudiEscalation: true, latched: true });
    // Feld + „Konto entsperren" + „Notfall".
    expectAccessible(await controls(page, HOST), 3);
  });

  test('Notfall-Hilfe: Namen und Tap-Ziele der Anlaufstellen', async ({ page }) => {
    // Hier gemessen wird auch das, was sonst durchrutscht: die Nummern und Wege
    // sind `a`-Elemente, keine Knöpfe. Im Notfall sind sie das Wichtigste auf
    // dem Bildschirm — eine Hotline, die man nicht trifft, ist keine (R5).
    await mount(page, 'lockedModal', { eudiEscalation: true, latched: true });
    await page.locator(`${HOST} button`, { hasText: de.settings.accountLockedEmergencyBtn }).click();
    await expect(page.locator(`${HOST}`).getByText(de.lockEmergency.title)).toBeVisible();
    // Acht Kategorien mit über 20 Anlaufstellen + der Rückweg.
    expectAccessible(await controls(page, HOST, 'a, button'), 20);
  });

  test('Sperrbildschirm: der Tabulator kommt nicht dahinter', async ({ page }) => {
    // Das Overlay deckt die App optisch zu, die App darunter bleibt aber im DOM.
    // Ohne Fokus-Falle liefe der Tabulator dahinter — dann bedient man die
    // gesperrte App blind weiter, und die Sperre wäre nur ein Vorhang.
    await mount(page, 'lockedModal', { eudiEscalation: true, latched: true });
    const dialog = page.locator(`${HOST} [role="dialog"]`);
    await expect(dialog).toHaveAttribute('aria-modal', 'true');

    // Einmal ganz herum tabben: der Fokus muss bei jedem Schritt im Dialog
    // bleiben (Feld → Entsperren → Notfall → wieder Feld).
    const stayedInside = async (label: string) => {
      for (let i = 0; i < 5; i++) {
        await page.keyboard.press('Tab');
        const inside = await page.evaluate(
          (sel) => document.querySelector(sel)?.contains(document.activeElement) ?? false,
          `${HOST} [role="dialog"]`,
        );
        expect(inside, `Fokus nach ${i + 1}× Tab außerhalb ${label}`).toBe(true);
      }
    };
    await stayedInside('des Sperrbildschirms');

    // Und mit offener Notfall-Hilfe genauso: die Sperre tritt nicht beiseite,
    // also darf auch der Tabulator nicht plötzlich dahinter kommen.
    await page.locator(`${HOST} button`, { hasText: de.settings.accountLockedEmergencyBtn }).click();
    await expect(dialog.getByText(de.lockEmergency.title)).toBeVisible();
    await stayedInside('der offenen Notfall-Hilfe');
  });
});
