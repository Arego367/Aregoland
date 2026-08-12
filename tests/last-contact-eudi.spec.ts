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
 *   - der Notfall-Knopf ist am Sperrbildschirm da und zeigt die Anlaufstellen
 *     wirklich sichtbar (0 App Modul.md 0.27 — reine Information: Nummern und
 *     Links, deren Ausfall von selbst niemandem auffiele)
 *   - Einrichtungs-Sperre: unter FSK 18 GAR NICHT da (1057m, Katalog-Regel 1);
 *     mit FSK 18 nur nach richtig eingetipptem Hash; einmal an bleibt sie auf
 *     jeder Stufe abschaltbar
 *   - EAA am Nachweis-Dialog und am Sperrbildschirm
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

const HOST = '#last-contact-eudi-host';
const GATE = '#gate-state';
const DIALOG = '[role="dialog"]';

/**
 * Leere Seite auf dem Vite-Origin: die Modul-Importe gehen an den echten
 * Dev-Server, aber die App bootet NICHT. Bis Aufgabe 1037 lief hier
 * `page.goto('/')` mit einem `display:none` auf `#root` — die App bootete also
 * mit und wurde nur versteckt. Das hat den Tabulator-Fall unten blind gemacht,
 * gleich doppelt: es gab kein „dahinter" mehr (versteckte Elemente stehen in
 * keiner Tab-Reihenfolge), und die versteckte App rendert bei dieser Aussaat
 * ihre EIGENE Eskalations-Sperre samt Fokus-Falle, deren `keydown`-Lauscher am
 * `document` hängt und mangels sichtbarer Ziele jeden Tabulator schluckt. Ohne
 * App-Boot gibt es weder das eine noch das andere. Muster wie
 * `lock-screen.spec.ts`/`lock-emergency.spec.ts`.
 */
const BLANK = '/e2e-last-contact-eudi-blank';

/** React-Refresh-Vorspann, den die leere Seite sonst nicht bekommt (Vite-Doku). */
const REACT_PREAMBLE = `
  <script type="module">
    import RefreshRuntime from "/@react-refresh"
    RefreshRuntime.injectIntoGlobalHook(window)
    window.$RefreshReg$ = () => {}
    window.$RefreshSig$ = () => (type) => type
    window.__vite_plugin_react_preamble_installed__ = true
  </script>
`;

/** Die leere Seite je Page nur einmal eintragen — `mount()` läuft mehrfach pro Test. */
const blankRouted = new WeakSet<Page>();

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
  if (!blankRouted.has(page)) {
    await page.route(`**${BLANK}`, (r) =>
      r.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html><head>${REACT_PREAMBLE}</head><body></body></html>`,
      }),
    );
    blankRouted.add(page);
  }
  await page.goto(BLANK);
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

test.describe('Tage-Sperre — Aufsperren', () => {
  // 1061: Der Mount sät keinen eigenen Entsperr-Wert aus — dieses Gerät ist also
  // ein Bestandsgerät und läuft noch auf dem Übergangs-Weg über den Konto-Anker.
  // Genau das muss weiter tragen, sonst sperrt das Update Menschen aus. Die
  // Gegenrichtung (mit eigenem Geheimnis sperrt der Anker NICHT mehr auf) misst
  // `tests/unlock-secret-ui.spec.ts`.
  test('richtiger Wert öffnet, falscher nicht', async ({ page }) => {
    await mount(page, 'lockedModal', { eudiEscalation: true, latched: true });

    const field = page.locator(`${HOST} input`).first();
    const unlock = page.locator(`${HOST} button`, { hasText: de.settings.accountLockedUnlockBtn });

    // Falscher Wert: Fehlermeldung, Riegel bleibt liegen.
    await field.fill('falscher-hash');
    await unlock.click();
    await expect(page.locator(`${HOST} [role="alert"]`)).toContainText(
      de.settings.unlockMismatch,
    );
    expect(await latched(page), 'Riegel fiel bei falschem Wert').toBe(true);

    // Richtiger Wert: Riegel weg.
    await field.fill('test-eudi-hash-1011c');
    await unlock.click();
    await expect.poll(() => latched(page)).toBe(false);
  });

  test('Notfall-Hilfe öffnet sich IM Sperrbildschirm', async ({ page }) => {
    // Der Kern von 1033: Vorher wechselte der Knopf auf den Hilfe-Bildschirm —
    // der wird innerhalb der App-Schale gezeichnet und lag damit UNTER diesem
    // Overlay. Der Knopf feuerte also brav sein Ereignis, und der Nutzer sah
    // trotzdem nichts. Darum prüft dieser Test nicht mehr, ob etwas ausgelöst
    // wird, sondern ob die Nummern wirklich SICHTBAR sind (0.27).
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
  test('unter FSK 18: gar nicht da — kein gesperrter Schalter, keine Begründung', async ({ page }) => {
    // 1057m: Vorher stand hier ein gesperrter Schalter samt Satz „Dieser Schalter
    // braucht FSK 18". Katalog-Regel 1 schließt beides aus: den gesperrten Knopf
    // und die Alters-Begründung. Wer die Stufe nicht hat, sieht die Möglichkeit
    // gar nicht — ein Hinweis weckt nur Begehrlichkeiten und ändert heute nichts.
    //
    // Nicht zu verwechseln mit S6 („Sicherheits-Zustand bleibt sichtbar"): der
    // Zustand IST sichtbar — die Tage-Sperre selbst steht weiter da, samt ihrem
    // Schalter. Verborgen ist nur die zusätzliche Verschärfung, die dieses Konto
    // ohnehin nicht einschalten kann.
    await mount(page, 'settings', { fskLevel: 16, lastContactLock: true });
    await openLastContactCard(page);

    await expect(escalationSwitch(page)).toHaveCount(0);
    const text = await page.locator(HOST).innerText();
    for (const wort of ['FSK 18', 'ab 18', 'Altersfreigabe']) {
      expect(text, `„${wort}" darf hier nicht stehen`).not.toContain(wort);
    }
  });

  test('mit FSK 18: erst nach richtig eingetipptem Entsperr-Geheimnis', async ({ page }) => {
    await mount(page, 'settings', { fskLevel: 18, lastContactLock: true });
    await openLastContactCard(page);
    await expect(escalationSwitch(page)).toBeEnabled();

    await escalationSwitch(page).click();
    const dialog = page.locator(DIALOG).filter({
      hasText: de.settings.securityLockLastContactEudiSetupTitle,
    });
    await expect(dialog).toBeVisible();
    // 1061: Schritt 1 zeigt das Entsperr-Geheimnis — NICHT mehr den Konto-Anker,
    // den der Server kennt. Es wird hier frisch gewürfelt, also aus dem Dialog
    // ablesen statt abtippen.
    await expect(dialog).toContainText(de.settings.unlockSecretSetupNotice);
    await expect(dialog).not.toContainText('test-eudi-hash-1011c');
    const shown = (await dialog.locator('.font-mono').first().innerText()).trim();
    expect(shown, 'kein Entsperr-Geheimnis auf dem Schirm').toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){5}$/);

    // Schritt 2 zeigt es NICHT mehr — sonst wäre das Eintippen keine Aussage.
    await dialog.getByRole('button', { name: de.settings.securityLockLastContactEudiSetupSaved }).click();
    await expect(dialog).toContainText(de.settings.unlockSecretSetupConfirm);
    await expect(dialog).not.toContainText(shown);

    // Falscher Wert → Fehler, Schalter bleibt aus.
    const proof = dialog.locator('input').first();
    const confirm = dialog.getByRole('button', {
      name: de.settings.securityLockLastContactEudiSetupConfirmBtn,
    });
    await proof.fill('daneben');
    await confirm.click();
    await expect(dialog.locator('[role="alert"]')).toContainText(
      de.settings.unlockMismatch,
    );
    expect(
      await page.evaluate(async () => {
        const m = await import('/tests/last-contact-eudi.mount.ts');
        return m.readSettings().lastContactEudiEnabled;
      }),
    ).toBe(false);
    // Und nichts ist festgeschrieben, solange der Nachweis nicht steht.
    expect(await page.evaluate(() => localStorage.getItem('aregoland_unlock_secret'))).toBeNull();

    // Richtiger Wert → Schalter an, gespeichert.
    await proof.fill(shown);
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

  test('ohne Konto-Anker geht der Nachweis trotzdem — er hängt nicht mehr daran', async ({ page }) => {
    // Vorher hing die Einrichtung am `eudi_hash`: fehlte er, blieb der Dialog
    // stehen und der Schalter unerreichbar. Seit 1061 kommt der Wert nicht mehr
    // vom Server-Anker, sondern wird hier gewürfelt — ein Gerät ohne Anker kann
    // die Sperre also einschalten UND hat danach einen echten Entsperr-Wert.
    await mount(page, 'settings', { fskLevel: 18, lastContactLock: true, withEudiHash: false });
    await openLastContactCard(page);
    await escalationSwitch(page).click();
    const dialog = page.locator(DIALOG).filter({
      hasText: de.settings.securityLockLastContactEudiSetupTitle,
    });
    await expect(dialog).toBeVisible();
    const shown = (await dialog.locator('.font-mono').first().innerText()).trim();
    expect(shown).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){5}$/);

    await dialog.getByRole('button', { name: de.settings.securityLockLastContactEudiSetupSaved }).click();
    await dialog.locator('input').first().fill(shown);
    await dialog.getByRole('button', {
      name: de.settings.securityLockLastContactEudiSetupConfirmBtn,
    }).click();
    await expect(dialog).toBeHidden();
    await expect(escalationSwitch(page)).toHaveAttribute('aria-checked', 'true');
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

/**
 * Die Fokus-Falle am `AccountLockedModal` (Aufgaben 1036/1037).
 *
 * Warum gegen KÖDER gemessen wird: `role="dialog"` und `aria-modal="true"` sagen
 * nur der Sprachausgabe, was sie überspringen soll — den Tabulator halten sie
 * nicht auf. Prüfen lässt sich das nur, wenn es überhaupt ein „dahinter" gibt.
 * Bis 1037 gab es das hier nicht: der Mount-Helfer versteckte die App per
 * `display:none`, versteckte Elemente stehen in keiner Tab-Reihenfolge, und
 * damit lag zwangsläufig ALLES Fokussierbare im Dialog. Der Fall war grün, ohne
 * je etwas zu messen. Darum jetzt zwei echte Knöpfe im Rumpf, einer VOR und
 * einer HINTER dem Overlay: ohne die Falle fängt der eine den Tabulator vorwärts,
 * der andere rückwärts ein. Muster aus `lock-screen.spec.ts`.
 */
const BEHIND_BEFORE = 'e2e-behind-before';
const BEHIND_AFTER = 'e2e-behind-after';
const LOCK_DIALOG = `${HOST} [role="dialog"]`;

/** Dieselbe Auswahl, die auch die Falle benutzt (`use-focus-trap.ts`). */
const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/**
 * Zwei Köder-Knöpfe außerhalb des Overlays — einer vor, einer hinter ihm im DOM.
 * Sie stehen für die App, die unter der Sperre weiterlebt. Erst NACH `mount()`
 * setzen: das `page.goto()` darin räumt den Rumpf leer.
 */
async function putButtonsBehind(page: Page): Promise<void> {
  await page.evaluate(([beforeId, afterId]) => {
    for (const id of [beforeId, afterId]) document.getElementById(id)?.remove();
    const before = document.createElement('button');
    before.id = beforeId;
    before.textContent = 'app-davor';
    document.body.insertBefore(before, document.body.firstChild);
    const after = document.createElement('button');
    after.id = afterId;
    after.textContent = 'app-dahinter';
    document.body.appendChild(after);
  }, [BEHIND_BEFORE, BEHIND_AFTER]);
}

/**
 * Wo der Fokus gerade steht: ob noch im Overlay, und an welcher Stelle der
 * Tab-Reihenfolge. `index` ist -1, wenn das fokussierte Element selbst nicht in
 * der Reihenfolge liegt (Container, angesprungene Überschrift) — daran hängt die
 * Kreis-Erkennung unten.
 */
async function focusNow(page: Page): Promise<{ inside: boolean; index: number; who: string }> {
  return page.evaluate(
    ([sel, focusableSel]) => {
      const dialog = document.querySelector(sel);
      const active = document.activeElement as HTMLElement | null;
      const stops = dialog ? [...dialog.querySelectorAll<HTMLElement>(focusableSel)] : [];
      return {
        inside: !!active && !!dialog && dialog.contains(active),
        index: active ? stops.indexOf(active) : -1,
        who:
          active === document.body
            ? 'document.body'
            : `${active?.tagName.toLowerCase() ?? '?'}#${active?.id ?? ''} „${(
                active?.getAttribute('aria-label') ??
                active?.textContent ??
                ''
              )
                .trim()
                .slice(0, 30)}"`,
      };
    },
    [LOCK_DIALOG, FOCUSABLE] as const,
  );
}

/** Wie viele Halte die Tab-Reihenfolge des Overlays gerade hat. */
async function tabStops(page: Page): Promise<number> {
  return page.evaluate(
    ([sel, focusableSel]) => document.querySelector(sel)?.querySelectorAll(focusableSel).length ?? 0,
    [LOCK_DIALOG, FOCUSABLE] as const,
  );
}

/**
 * Erst rückwärts an den vorderen Rand, dann einmal GANZ herum: der Fokus muss
 * bei jedem Schritt im Overlay bleiben, und der Kreis muss sich schließen.
 *
 * Rückwärts steht ZUERST, und das ist kein Schönheitsfehler: direkt nach dem
 * Öffnen einer Ansicht steht der Fokus ganz vorne (das Nachweis-Feld bzw. die
 * angesprungene Überschrift der Notfall-Hilfe) — nur von dort aus stößt
 * Shift+Tab überhaupt an den vorderen Rand. Vorwärts zuerst hätte den Fokus
 * mitten in die Liste geschoben, und in der Notfall-Hilfe mit ihren gut 40
 * Anlaufstellen wäre danach kein Rand mehr erreichbar gewesen.
 *
 * Vorwärts wird bis zum Anker zurückgezählt statt eine feste Zahl Schritte zu
 * gehen: so ist auch der HINTERE Rand wirklich berührt — ohne die Falle liefe
 * genau dort der Tabulator auf den Köder-Knopf hinter dem Overlay.
 */
async function expectTabRunsInCircle(page: Page, label: string): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Shift+Tab');
    const at = await focusNow(page);
    expect(at.inside, `Fokus nach ${i + 1}× Shift+Tab außerhalb ${label}: ${at.who}`).toBe(true);
  }

  // Anker ist der Stand NACH dem ersten Tab: aus einer angesprungenen Überschrift
  // heraus steht der Fokus vorher neben der Tab-Reihenfolge, dorthin kommt der
  // Kreis nie zurück.
  await page.keyboard.press('Tab');
  const anchor = await focusNow(page);
  expect(anchor.inside, `Fokus nach 1× Tab außerhalb ${label}: ${anchor.who}`).toBe(true);
  expect(
    anchor.index,
    `Fokus nach 1× Tab neben der Tab-Reihenfolge ${label}: ${anchor.who}`,
  ).toBeGreaterThanOrEqual(0);

  const stops = await tabStops(page);
  expect(stops, `Keine Tab-Reihenfolge in ${label} — der Fall misst nichts`).toBeGreaterThan(1);
  let closed = false;
  for (let i = 0; i < stops && !closed; i++) {
    await page.keyboard.press('Tab');
    const at = await focusNow(page);
    expect(at.inside, `Fokus nach ${i + 2}× Tab außerhalb ${label}: ${at.who}`).toBe(true);
    closed = at.index === anchor.index;
  }
  expect(closed, `Der Tabulator läuft in ${label} nicht im Kreis (${stops} Halte)`).toBe(true);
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
    await expect(dialog).toContainText(de.settings.unlockSecretSetupConfirm);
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
    await putButtonsBehind(page);
    const dialog = page.locator(LOCK_DIALOG);
    await expect(dialog).toHaveAttribute('aria-modal', 'true');

    // Schon beim Mounten steht der Fokus im Overlay (das Nachweis-Feld trägt
    // `autoFocus`, sonst holt ihn die Falle herein). Ohne das stünde er auf
    // `document.body`, und der erste Tabulator liefe in die App dahinter.
    const start = await focusNow(page);
    expect(start.inside, `Fokus nach dem Öffnen der Sperre außerhalb: ${start.who}`).toBe(true);

    await expectTabRunsInCircle(page, 'des Sperrbildschirms');

    // Und mit offener Notfall-Hilfe genauso: die Sperre tritt nicht beiseite,
    // also darf auch der Tabulator nicht plötzlich dahinter kommen. Der schärfere
    // Fall von beiden — die Liste ersetzt den INHALT des Overlays, und der Fokus
    // steht danach auf der angesprungenen Überschrift, die selbst gar nicht in
    // der Tab-Reihenfolge liegt.
    await page.locator(`${HOST} button`, { hasText: de.settings.accountLockedEmergencyBtn }).click();
    await expect(dialog.getByText(de.lockEmergency.title)).toBeVisible();
    await expectTabRunsInCircle(page, 'der offenen Notfall-Hilfe');
  });
});
