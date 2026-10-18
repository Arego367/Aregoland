import { test, expect } from '@playwright/test';

/**
 * 3375bi — „Melden" (card 0.1.104) at the rendered window:
 *   * a reported message: the 5 messages before it are ticked, 3 older ones
 *     come with „Ältere Nachrichten zeigen (3)" and stay unticked;
 *   * nothing is required: „Meldung senden" with no choice sends — the
 *     reported message and the 5 ticked ones, no reasons, no note;
 *   * reasons are several at once; „Drohung oder Gefahr" shows 110/112;
 *   * the footer with „Meldung senden" stays in view while the list scrolls;
 *   * a refused send says so under the button and blocks nobody;
 *   * the confirmation replaces the form; „auch blockieren" blocks only after
 *     the report stands;
 *   * the chat's ⋮ menu carries „Melden" and opens the window.
 *
 * 3384 — quick first: the window opens with only the quote and the buttons;
 * one tap sends with the defaults of „Einstellungen fürs Melden"; the pencil
 * opens the whole window (gear, title-only switch rows that keep their full
 * height at 390×844); no PIN is ever asked for a first time; „Ergänzen" on a
 * kept report, and a sent one sends the change on its ticket.
 */
type Sent = { target: { kind: string; name: string; deviceId?: string }; reasons: string[]; note: string; messages: Array<{ text: string; reported: boolean; mine: boolean }> };

async function mountSheet(page: import('@playwright/test').Page, canBlock = true, withPhoto = false) {
  await page.evaluate(async ([b, p]) => {
    const m = await import('/tests/report-sheet.mount.ts');
    await m.mountSheet({ canBlock: b, withPhoto: p });
  }, [canBlock, withPhoto] as const);
}

/** The pencil: from the quick view into the whole window (3384). */
async function openFull(page: import('@playwright/test').Page) {
  await page.getByRole('dialog').getByRole('button', { name: 'Meldung bearbeiten' }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Einstellungen fürs Melden' })).toBeVisible();
}

test('nothing required: one tap sends the message and the 5 before it', async ({ page }) => {
  const sent: Sent[] = [];
  await page.route('**/support/report', async (route) => {
    sent.push(JSON.parse(route.request().postData() ?? '{}'));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ticket: 'a'.repeat(32), attachmentsMissing: 0, issue: 7 }) });
  });
  await page.goto('/');
  await mountSheet(page);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Nachricht melden', { exact: true })).toBeVisible();
  // 3384: the quick view — the quote and the buttons, nothing to tick, no „Alles unten ist freiwillig.".
  await expect(dialog.getByText('Du bist dumm')).toBeVisible();
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  await expect(dialog.getByRole('switch')).toHaveCount(0);
  await expect(dialog.getByText('Alles unten ist freiwillig.', { exact: false })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Meldung bearbeiten' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Meldung senden' })).toBeInViewport();
  await dialog.getByRole('button', { name: 'Meldung senden' }).click();
  await expect(dialog.getByText('Danke. Deine Meldung ist bei uns.')).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(sent[0].target).toEqual({ kind: 'message', name: 'Jonas Bauer', deviceId: 'AC-1111-2222-3333-4444-5555-6666' });
  expect(sent[0].reasons).toEqual([]);
  expect(sent[0].note).toBe('');
  expect(sent[0].messages.map((m) => m.text)).toEqual(['Nachricht 4', 'Nachricht 5', 'Nachricht 6', 'Nachricht 7', 'Nachricht 8', 'Du bist dumm']);
  expect(sent[0].messages.filter((m) => m.reported).map((m) => m.text)).toEqual(['Du bist dumm']);
});

test('the pencil opens the whole window: 5 ticked, older on demand, title-only rows at full height', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await mountSheet(page);
  await openFull(page);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Alles unten ist freiwillig.', { exact: false })).toBeVisible();
  const checks = dialog.getByRole('checkbox');
  // 5 earlier messages + 6 reasons.
  await expect(checks).toHaveCount(11);
  for (let i = 0; i < 5; i++) await expect(checks.nth(i)).toHaveAttribute('aria-checked', 'true');
  await expect(dialog.getByText('Diese Nachricht und 5 weitere gehen lesbar an uns.', { exact: false })).toBeVisible();
  // 3384af: each row with its date as a date, never „Heute".
  await expect(checks.nth(0)).toContainText(/\d{2}\.\d{2}\.\d{4}, \d{2}:\d{2}/);
  // The explaining lines went to the manual (3384ab).
  await expect(dialog.getByText('Kann dir dann nicht mehr schreiben oder anrufen.')).toHaveCount(0);
  // 3384v: in the scroll column the switch rows keep their content's height — nothing runs over their
  // border — also with the text enlarged (system font scaling makes a row taller than its 56 px minimum).
  for (const scale of ['100%', '150%']) {
    await page.evaluate((v) => { document.documentElement.style.fontSize = v; }, scale);
    for (const name of [/Für mich speichern/, /Jonas auch blockieren/]) {
      const row = dialog.getByRole('switch', { name });
      const fits = await row.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return [...el.querySelectorAll('span')].every((c) => { const b = c.getBoundingClientRect(); return b.top >= r.top - 1 && b.bottom <= r.bottom + 1; }) && r.height >= 56;
      });
      expect(fits, `${name} at ${scale}`).toBe(true);
    }
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
  // The footer is in view without scrolling; „Abbrechen" goes back to the quick view.
  await expect(dialog.getByRole('button', { name: 'Meldung senden' })).toBeInViewport();
  await dialog.locator('footer').getByRole('button', { name: 'Abbrechen' }).click();
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Meldung bearbeiten' })).toBeVisible();
});

test('„Weitere aus dem ganzen Chat wählen": the chat in a selection state, pills, any message, back with the choice', async ({ page }) => {
  const sent: Sent[] = [];
  await page.route('**/support/report', async (route) => {
    sent.push(JSON.parse(route.request().postData() ?? '{}'));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ticket: '9'.repeat(32) }) });
  });
  await page.goto('/');
  await mountSheet(page);
  await openFull(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Weitere aus dem ganzen Chat wählen' }).click();
  const pick = page.getByRole('dialog', { name: 'Weitere aus dem ganzen Chat wählen' });
  // The reported one and the 5 before.
  await expect(pick.getByText('6 ausgewählt')).toBeVisible();
  await expect(pick.getByRole('checkbox')).toHaveCount(9);
  await expect(pick.getByRole('checkbox', { name: /Du bist dumm/ })).toBeInViewport();
  await pick.getByRole('button', { name: 'Keine' }).click();
  await expect(pick.getByText('1 ausgewählt')).toBeVisible();
  await pick.getByRole('button', { name: 'Letzte 5' }).click();
  await expect(pick.getByText('6 ausgewählt')).toBeVisible();
  // Any message, years back: the oldest one too.
  await pick.getByRole('checkbox', { name: /Nachricht 1\b/ }).click();
  await expect(pick.getByText('7 ausgewählt')).toBeVisible();
  // X goes back without the change.
  await pick.getByRole('button', { name: 'Abbrechen' }).click();
  let dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('checkbox', { name: /Nachricht 1\b/ })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Weitere aus dem ganzen Chat wählen' }).click();
  await page.getByRole('dialog', { name: 'Weitere aus dem ganzen Chat wählen' }).getByRole('checkbox', { name: /Nachricht 1\b/ }).click();
  await page.getByRole('dialog', { name: 'Weitere aus dem ganzen Chat wählen' }).getByRole('button', { name: 'Fertig' }).click();
  dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('checkbox', { name: /Nachricht 1\b/ })).toHaveAttribute('aria-checked', 'true');
  await expect(dialog.getByText('Diese Nachricht und 6 weitere gehen lesbar an uns.', { exact: false })).toBeVisible();
  await dialog.getByRole('button', { name: 'Meldung senden' }).click();
  await expect(dialog.getByText('Danke. Deine Meldung ist bei uns.')).toBeVisible();
  expect(sent[0].messages.map((m) => m.text)).toEqual(['Nachricht 1', 'Nachricht 4', 'Nachricht 5', 'Nachricht 6', 'Nachricht 7', 'Nachricht 8', 'Du bist dumm']);
});

test('marking in the chat: „Markieren", the bookmark, „Markierte Nachrichten" jumps back', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/report-sheet.mount.ts');
    await m.mountChat(true);
  });
  const chat = page.locator('#report-host');
  const bubble = chat.locator('[data-msg-id="h2"]');
  await bubble.getByText('Zweite').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Markieren' }).click();
  await expect(bubble.getByRole('img', { name: 'Markiert' })).toBeVisible();
  // Only this device: the mark lives in local storage, nothing was sent.
  await bubble.getByText('Zweite').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Markierung entfernen' })).toBeVisible();
  await page.keyboard.press('Escape');
  await chat.getByRole('button', { name: 'Menü', exact: true }).last().click();
  await page.getByRole('menuitem', { name: 'Markierte Nachrichten' }).click();
  await expect(chat.getByRole('heading', { name: 'Markierte Nachrichten' })).toBeVisible();
  await expect(chat.getByText('17.10.2026, ', { exact: false })).toBeVisible();
  await chat.getByRole('button', { name: 'Zweite' }).click();
  await expect(bubble).toHaveClass(/ring-warning/);
  // Unmarked, the page is empty.
  await bubble.getByText('Zweite').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Markierung entfernen' }).click();
  await expect(bubble.getByRole('img', { name: 'Markiert' })).toHaveCount(0);
  await chat.getByRole('button', { name: 'Menü', exact: true }).last().click();
  await page.getByRole('menuitem', { name: 'Markierte Nachrichten' }).click();
  await expect(chat.getByText('Noch nichts markiert.')).toBeVisible();
});

test('„Einstellungen fürs Melden" from the gear: switched off, the quick send takes nothing before and keeps no copy', async ({ page }) => {
  const sent: Sent[] = [];
  await page.route('**/support/report', async (route) => {
    sent.push(JSON.parse(route.request().postData() ?? '{}'));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ticket: 'f'.repeat(32) }) });
  });
  await page.goto('/');
  await page.evaluate(async () => { const m = await import('/tests/report-sheet.mount.ts'); await m.clearSaved(); });
  await mountSheet(page);
  await openFull(page);
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Einstellungen fürs Melden' }).click();
  await expect(dialog.getByText('Einstellungen fürs Melden')).toBeVisible();
  const keep = dialog.getByRole('switch', { name: 'Für mich speichern' });
  const earlier = dialog.getByRole('switch', { name: 'Nachrichten davor mitschicken' });
  const pin = dialog.getByRole('switch', { name: 'PIN für „Weitere Anliegen“' });
  await expect(keep).toHaveAttribute('aria-checked', 'true');
  await expect(earlier).toHaveAttribute('aria-checked', 'true');
  await expect(pin).toHaveAttribute('aria-checked', 'false');
  await keep.click();
  await earlier.click();
  // Back in the window, what was changed there holds for this report too.
  await dialog.getByRole('button', { name: 'Zurück' }).click();
  await expect(dialog.getByRole('switch', { name: /Für mich speichern/ })).toHaveAttribute('aria-checked', 'false');
  for (let i = 0; i < 5; i++) await expect(dialog.getByRole('checkbox').nth(i)).toHaveAttribute('aria-checked', 'false');
  // A new opening starts from the settings — the quick send sends only the message.
  await mountSheet(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Meldung senden' }).click();
  await expect(page.getByRole('dialog').getByText('Danke. Deine Meldung ist bei uns.')).toBeVisible();
  await expect(page.getByRole('dialog').getByText('Dort kannst du sie auch noch ergänzen.')).toHaveCount(0);
  expect(sent[0].messages.map((m) => m.text)).toEqual(['Du bist dumm']);
  expect(await page.evaluate(async () => (await import('/src/app/lib/saved-reports.ts')).listSavedReports().then((l) => l.length))).toBe(0);
});

test('reasons: several at once, 110/112 with „Drohung", note and block go along', async ({ page }) => {
  const sent: Sent[] = [];
  await page.route('**/support/report', async (route) => {
    sent.push(JSON.parse(route.request().postData() ?? '{}'));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ticket: 'b'.repeat(32) }) });
  });
  await page.goto('/');
  await mountSheet(page);
  await openFull(page);
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox', { name: 'Mobbing' }).click();
  await expect(dialog.getByText('Ruf sofort 110')).toHaveCount(0);
  await dialog.getByRole('checkbox', { name: 'Drohung oder Gefahr' }).click();
  await expect(dialog.getByText('Ruf sofort 110', { exact: false })).toBeVisible();
  await dialog.getByLabel('Möchtest du noch etwas sagen? (freiwillig)').fill('Jeden Tag.');
  await dialog.getByRole('switch', { name: /Jonas auch blockieren/ }).click();
  await dialog.getByRole('button', { name: 'Meldung senden' }).click();
  await expect(dialog.getByText('Jonas Bauer ist blockiert.')).toBeVisible();
  expect(sent[0].reasons).toEqual(['threat', 'mobbing']);
  expect(sent[0].note).toBe('Jeden Tag.');
  await dialog.getByRole('button', { name: 'Fertig' }).click();
  expect(await page.evaluate(() => (window as unknown as { __reportBlocked: number }).__reportBlocked)).toBe(1);
});

test('a refused send says so under the button and blocks nobody', async ({ page }) => {
  await page.route('**/support/report', (route) => route.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"support_unreachable"}' }));
  await page.goto('/');
  await mountSheet(page);
  await openFull(page);
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('switch', { name: /Jonas auch blockieren/ }).click();
  await dialog.getByRole('button', { name: 'Meldung senden' }).click();
  await expect(dialog.getByText('Server nicht erreichbar. Bitte versuche es später.')).toBeVisible();
  await expect(dialog.getByText('Danke. Deine Meldung ist bei uns.')).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __reportBlocked: number }).__reportBlocked)).toBe(0);
});

test('the chat ⋮ menu carries „Melden" and opens the window', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/report-sheet.mount.ts');
    await m.mountChat();
  });
  await page.locator('#report-host').getByRole('button', { name: 'Menü', exact: true }).last().click();
  const item = page.getByRole('menuitem', { name: 'Melden' });
  await expect(item).toBeVisible();
  await item.click();
  await expect(page.getByRole('dialog').getByText('Testkontakt melden')).toBeVisible();
});

test('„Meldung speichern" keeps it; without lock or PIN it opens at once, waits „Noch nicht gesendet", sends later, deletes in two steps', async ({ page }) => {
  const sent: Sent[] = [];
  const proofs: Array<{ fingerprint: string; signature: string }> = [];
  await page.route('**/support/report-proof', async (route) => {
    proofs.push(JSON.parse(route.request().postData() ?? '{}'));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, alId: 'AL-TEST-1', confirmedAt: Date.UTC(2026, 9, 17, 20, 0, 0) }) });
  });
  await page.route('**/support/report', async (route) => {
    sent.push(JSON.parse(route.request().postData() ?? '{}'));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ticket: 'c'.repeat(32) }) });
  });
  await page.goto('/');
  await page.evaluate(async () => { const m = await import('/tests/report-sheet.mount.ts'); await m.clearSaved(); });
  await mountSheet(page);
  let dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Meldung speichern' }).click();
  await expect(dialog.getByText('Gespeichert. Noch nichts ging an uns.')).toBeVisible();
  await expect(dialog.getByText('jederzeit ergänzen oder an uns senden', { exact: false })).toBeVisible();
  // No lock, no PIN: the line about asking for one is not there (3384).
  await expect(dialog.getByText('Zum Öffnen fragt die App', { exact: false })).toHaveCount(0);
  expect(sent).toHaveLength(0);

  await page.evaluate(async () => { const m = await import('/tests/report-sheet.mount.ts'); await m.mountMore(); });
  const host = page.locator('#report-host');
  // 3384 (Q280): no PIN is asked for a first time — the list opens at once.
  await expect(host.getByLabel('PIN', { exact: true })).toHaveCount(0);
  await expect(host.getByText('Meldung: Jonas Bauer')).toBeVisible();
  await expect(host.getByText('Noch nicht gesendet')).toBeVisible();
  await expect(host.getByText('6 Nachrichten', { exact: false })).toBeVisible();
  await host.getByText('Meldung: Jonas Bauer').click();
  await expect(host.getByText('Du bist dumm')).toBeVisible();
  // 3375bk: signed on this device, confirmed by us (the stand-in), the fingerprint shown.
  await expect(host.getByText('Echtheit', { exact: true })).toBeVisible();
  await expect(host.getByText('Unterschrieben von deinem Gerät', { exact: false })).toBeVisible();
  await expect(host.getByText('Bestätigt von Aregoland:', { exact: false })).toBeVisible();
  await expect(host.getByText(/^[0-9a-f]{64}$/)).toBeVisible();
  // Asked at saving; a second ask of the same fingerprint is harmless (the first time wins).
  expect(proofs.length).toBeGreaterThanOrEqual(1);
  expect(new Set(proofs.map((p) => p.fingerprint)).size).toBe(1);
  expect(proofs[0].fingerprint).toMatch(/^[0-9a-f]{64}$/);
  await host.getByRole('button', { name: 'Jetzt an Aregoland senden' }).click();
  await expect(host.getByText(/^Gesendet /)).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(sent[0].messages.map((m) => m.text).at(-1)).toBe('Du bist dumm');
  // The kept copy's fingerprint goes along, so we can say it is unchanged.
  expect((sent[0] as unknown as { proof?: string }).proof).toBe(proofs[0].fingerprint);

  await host.getByRole('button', { name: 'Löschen' }).click();
  // Two stages (0.1.8): „Löschen" in the first, „Ja, löschen" in „Bist du sicher?".
  dialog = page.getByRole('alertdialog');
  await dialog.getByRole('button', { name: 'Löschen' }).click();
  await page.getByRole('alertdialog', { name: 'Bist du sicher?' }).getByRole('button', { name: 'Ja, löschen' }).click();
  await expect(host.getByText('Hier liegt nichts mehr.')).toBeVisible();
});

test('a sent report is kept with its ticket; a PIN set under the settings then asks; „Ergänzen" sends the change on the ticket', async ({ page }) => {
  await page.route('**/support/report', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ticket: 'd'.repeat(32) }) }));
  const amends: Array<Record<string, unknown>> = [];
  await page.route('**/support/report-amend', async (route) => {
    amends.push(JSON.parse(route.request().postData() ?? '{}'));
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
  });
  await page.goto('/');
  await page.evaluate(async () => { const m = await import('/tests/report-sheet.mount.ts'); await m.clearSaved(); });
  await page.evaluate(async () => { const m = await import('/tests/report-sheet.mount.ts'); await m.seedJonasChat(); });
  await mountSheet(page);
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Meldung senden' }).click();
  await expect(dialog.getByText('Eine Kopie mit allen Fotos', { exact: false })).toBeVisible();
  await expect(dialog.getByText('Dort kannst du sie auch noch ergänzen.')).toBeVisible();
  await page.evaluate(async () => { const m = await import('/tests/report-sheet.mount.ts'); await m.mountMore(); });
  const host = page.locator('#report-host');
  // The PIN only as a switch on „Einstellungen fürs Melden" (Q280).
  await host.getByRole('button', { name: /Einstellungen fürs Melden/ }).click();
  await host.getByRole('switch', { name: 'PIN für „Weitere Anliegen“' }).click();
  await expect(host.getByText('Mindestens 6 Ziffern.')).toBeVisible();
  await host.getByLabel('PIN', { exact: true }).fill('123456');
  await host.getByLabel('PIN wiederholen').fill('123456');
  await host.getByRole('button', { name: 'PIN festlegen' }).click();
  await expect(host.getByRole('switch', { name: 'PIN für „Weitere Anliegen“' })).toHaveAttribute('aria-checked', 'true');
  // Set once the fields fold away (the PIN is derived first, PBKDF2).
  await expect(host.getByText('Mindestens 6 Ziffern.')).toHaveCount(0);
  await page.evaluate(async () => { const m = await import('/tests/report-sheet.mount.ts'); await m.mountMore(); });
  const pinField = host.getByLabel('PIN', { exact: true });
  await pinField.fill('000000');
  await host.getByRole('button', { name: 'Entsperren' }).click();
  await expect(host.getByText('Falsche PIN', { exact: false })).toBeVisible();
  await pinField.fill('123456');
  await host.getByRole('button', { name: 'Entsperren' }).click();
  await expect(host.getByText('Meldung: Jonas Bauer')).toBeVisible();
  await expect(host.getByText('Gesendet', { exact: true })).toBeVisible();

  // „Ergänzen" on the sent report: reasons, note, one message less — „Änderung an uns senden".
  await host.getByText('Meldung: Jonas Bauer').click();
  await host.getByRole('button', { name: 'Ergänzen' }).click();
  await expect(host.getByText('Meldung ergänzen')).toBeVisible();
  await host.getByRole('checkbox', { name: 'Beleidigung oder Belästigung' }).click();
  await host.getByLabel('Möchtest du noch etwas sagen? (freiwillig)').fill('Seit Wochen.');
  await host.getByRole('checkbox', { name: /Nachricht 4/ }).click();
  // 3384af: one more from the whole chat, through the selection state.
  await host.getByRole('button', { name: 'Weitere aus dem ganzen Chat wählen' }).click();
  const pick = page.getByRole('dialog', { name: 'Weitere aus dem ganzen Chat wählen' });
  await expect(pick.getByText('5 ausgewählt')).toBeVisible();
  await pick.getByRole('checkbox', { name: /Nachricht 2\b/ }).click();
  await pick.getByRole('button', { name: 'Fertig' }).click();
  await expect(host.getByRole('checkbox', { name: /Nachricht 2\b/ })).toHaveAttribute('aria-checked', 'true');
  await host.getByRole('button', { name: 'Änderung an uns senden' }).click();
  await expect(host.getByText('Ergänzt', { exact: true })).toBeVisible();
  await expect(host.getByText(/· an uns gesendet$/)).toBeVisible();
  expect(amends).toHaveLength(1);
  expect(amends[0].ticket).toBe('d'.repeat(32));
  expect(amends[0].reasons).toEqual(['insult']);
  expect(amends[0].note).toBe('Seit Wochen.');
  expect((amends[0].messages as Array<{ text: string }>).map((m) => m.text)).toEqual(['Nachricht 2', 'Nachricht 5', 'Nachricht 6', 'Nachricht 7', 'Nachricht 8', 'Du bist dumm']);
  expect(amends[0]).not.toHaveProperty('media');
});

test('with an app lock the gate is that lock, titled „Weitere Anliegen", with a way back', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/report-sheet.mount.ts');
    await m.enableAppLock('246813');
    await m.mountMore();
  });
  const lock = page.getByRole('dialog').filter({ hasText: 'Weitere Anliegen' });
  await expect(lock.getByText('Bestätige dich, um sie zu öffnen.')).toBeVisible();
  await expect(lock.getByRole('button', { name: 'Abbrechen' })).toBeVisible();
});

test('Hilfe › „Meine Anliegen": no row without a report, one plain row „Weitere Anliegen" with one', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => { const m = await import('/tests/report-sheet.mount.ts'); await m.clearSaved(); await m.mountHelp(); });
  const host = page.locator('#report-host');
  await expect(host.getByRole('button', { name: 'Hilfe-Suche' }).or(host.getByText('Wie können wir helfen?', { exact: false })).first()).toBeVisible();
  await expect(host.getByText('Weitere Anliegen')).toHaveCount(0);
  await mountSheet(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Meldung speichern' }).click();
  await expect(page.getByRole('dialog').getByText('Gespeichert. Noch nichts ging an uns.')).toBeVisible();
  await page.evaluate(async () => { const m = await import('/tests/report-sheet.mount.ts'); await m.mountHelp(); });
  await expect(host.getByText('Meine Anliegen')).toBeVisible();
  const row = host.getByRole('button', { name: /Weitere Anliegen/ });
  await expect(row).toBeVisible();
  await expect(row).not.toContainText(/\d/);
  await row.click();
  await expect(host.getByText('Weitere Anliegen').first()).toBeVisible();
  // 3384: without lock or PIN no PIN is asked — the list stands at once.
  await expect(host.getByLabel('PIN', { exact: true })).toHaveCount(0);
  await expect(host.getByText('Meldung: Jonas Bauer')).toBeVisible();
});

test('„Als Datei teilen": a PDF and a ZIP with the original photo, the text and the proof', async ({ page }) => {
  await page.route('**/support/report-proof', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, alId: 'AL-TEST-1', confirmedAt: Date.UTC(2026, 9, 17, 20, 0, 0) }) }));
  await page.goto('/');
  await page.evaluate(async () => { const m = await import('/tests/report-sheet.mount.ts'); await m.clearSaved(); });
  await mountSheet(page, true, true);
  await page.getByRole('dialog').getByRole('button', { name: 'Meldung speichern' }).click();
  await expect(page.getByRole('dialog').getByText('Gespeichert. Noch nichts ging an uns.')).toBeVisible();
  await page.evaluate(async () => { const m = await import('/tests/report-sheet.mount.ts'); await m.mountMore(); });
  const host = page.locator('#report-host');
  await host.getByText('Meldung: Jonas Bauer').click();
  await expect(host.getByRole('img', { name: 'Foto' })).toBeVisible();
  const downloads: import('@playwright/test').Download[] = [];
  page.on('download', (d) => downloads.push(d));
  await host.getByRole('button', { name: 'Als Datei teilen' }).click();
  await expect.poll(() => downloads.length, { timeout: 20_000 }).toBe(2);
  const names = downloads.map((d) => d.suggestedFilename()).sort();
  expect(names[0]).toMatch(/^Meldung-[\d-]+\.pdf$/);
  expect(names[1]).toMatch(/^Meldung-[\d-]+\.zip$/);
  const fs = await import('node:fs');
  const { execFileSync } = await import('node:child_process');
  const pdfPath = await downloads.find((d) => d.suggestedFilename().endsWith('.pdf'))!.path();
  const pdf = fs.readFileSync(pdfPath);
  expect(pdf.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');
  if (process.env.REPORT_PDF_OUT) fs.copyFileSync(pdfPath, process.env.REPORT_PDF_OUT);
  expect(pdf.subarray(-6).toString('latin1')).toContain('%%EOF');
  const zipPath = await downloads.find((d) => d.suggestedFilename().endsWith('.zip'))!.path();
  const listing = execFileSync('python3', ['-I', '-c', `
import sys, zipfile, base64
z = zipfile.ZipFile(sys.argv[1])
assert z.testzip() is None
names = sorted(z.namelist())
print(names)
print(z.read('medien/1.jpg') == base64.b64decode(sys.argv[2]))
txt = z.read('meldung.txt').decode('utf-8')
print('Jonas Bauer' in txt, 'Foto: medien/1.jpg' in txt)
print('Prüfwert (SHA-256):' in z.read('echtheit.txt').decode('utf-8'))
`, zipPath, await page.evaluate(async () => (await import('/tests/report-sheet.mount.ts')).TINY_JPEG_B64)]).toString().trim().split('\n');
  expect(listing[0]).toContain("'medien/1.jpg'");
  expect(listing[0]).toContain("'meldung.txt'");
  expect(listing[0]).toContain("'echtheit.txt'");
  expect(listing[1]).toBe('True');
  expect(listing[2]).toBe('True True');
  expect(listing[3]).toBe('True');
});

test('a send while the proof is being confirmed stays sent (3384f)', async ({ page }) => {
  await page.goto('/');
  const kept = await page.evaluate(async () => {
    const m = await import('/tests/report-sheet.mount.ts');
    await m.clearSaved();
    return m.proofDuringSend();
  });
  expect(kept.confirmedAt).toBe(Date.UTC(2026, 9, 17, 20, 0, 0));
  expect(kept.sentAt).toBe(Date.UTC(2026, 9, 17, 20, 5, 0));
  expect(kept.ticket).toBe('e'.repeat(32));
});
