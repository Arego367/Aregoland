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
 */
type Sent = { target: { kind: string; name: string; deviceId?: string }; reasons: string[]; note: string; messages: Array<{ text: string; reported: boolean; mine: boolean }> };

async function mountSheet(page: import('@playwright/test').Page, canBlock = true, withPhoto = false) {
  await page.evaluate(async ([b, p]) => {
    const m = await import('/tests/report-sheet.mount.ts');
    await m.mountSheet({ canBlock: b, withPhoto: p });
  }, [canBlock, withPhoto] as const);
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
  await expect(dialog.getByText('Du bist dumm')).toBeVisible();
  const checks = dialog.getByRole('checkbox');
  // 5 earlier messages + 6 reasons.
  await expect(checks).toHaveCount(11);
  for (let i = 0; i < 5; i++) await expect(checks.nth(i)).toHaveAttribute('aria-checked', 'true');
  await expect(dialog.getByText('Diese Nachricht und 5 weitere gehen lesbar an uns.', { exact: false })).toBeVisible();
  await dialog.getByRole('button', { name: 'Ältere Nachrichten zeigen (3)' }).click();
  await expect(checks).toHaveCount(14);
  await expect(checks.nth(0)).toHaveAttribute('aria-checked', 'false');
  // The footer is in view without scrolling.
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

test('reasons: several at once, 110/112 with „Drohung", note and block go along', async ({ page }) => {
  const sent: Sent[] = [];
  await page.route('**/support/report', async (route) => {
    sent.push(JSON.parse(route.request().postData() ?? '{}'));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ticket: 'b'.repeat(32) }) });
  });
  await page.goto('/');
  await mountSheet(page);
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

test('„Meldung speichern" keeps it; behind a new PIN it waits „Noch nicht gesendet", sends later, deletes in two steps', async ({ page }) => {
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
  await expect(dialog.getByRole('switch', { name: /Für mich speichern/ })).toHaveAttribute('aria-checked', 'true');
  await dialog.getByRole('button', { name: 'Meldung speichern' }).click();
  await expect(dialog.getByText('Gespeichert. Noch nichts ging an uns.')).toBeVisible();
  expect(sent).toHaveLength(0);

  await page.evaluate(async () => { const m = await import('/tests/report-sheet.mount.ts'); await m.mountMore(); });
  const host = page.locator('#report-host');
  await expect(host.getByText('Lege eine PIN fest', { exact: false })).toBeVisible();
  await host.getByLabel('PIN', { exact: true }).fill('123456');
  await host.getByLabel('PIN wiederholen').fill('123456');
  await host.getByRole('button', { name: 'PIN festlegen' }).click();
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

test('with the toggle on, a sent report is kept with its ticket; the PIN then asks', async ({ page }) => {
  await page.route('**/support/report', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ticket: 'd'.repeat(32) }) }));
  await page.goto('/');
  await page.evaluate(async () => { const m = await import('/tests/report-sheet.mount.ts'); await m.clearSaved(); });
  await mountSheet(page);
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Meldung senden' }).click();
  await expect(dialog.getByText('Eine Kopie mit allen Fotos', { exact: false })).toBeVisible();
  await page.evaluate(async () => { const m = await import('/tests/report-sheet.mount.ts'); await m.mountMore(); });
  const host = page.locator('#report-host');
  const pinField = host.getByLabel('PIN', { exact: true });
  await expect(pinField).toBeVisible();
  // the PIN of the test before stands on this origin — or none: set one either way
  if (await host.getByLabel('PIN wiederholen').count()) {
    await pinField.fill('123456');
    await host.getByLabel('PIN wiederholen').fill('123456');
    await host.getByRole('button', { name: 'PIN festlegen' }).click();
  } else {
    await pinField.fill('000000');
    await host.getByRole('button', { name: 'Entsperren' }).click();
    await expect(host.getByText('Falsche PIN', { exact: false })).toBeVisible();
    await pinField.fill('123456');
    await host.getByRole('button', { name: 'Entsperren' }).click();
  }
  await expect(host.getByText('Meldung: Jonas Bauer')).toBeVisible();
  await expect(host.getByText('Gesendet', { exact: true })).toBeVisible();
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
  await expect(host.getByLabel('PIN', { exact: true })).toBeVisible();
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
  const pin = host.getByLabel('PIN', { exact: true });
  if (await host.getByLabel('PIN wiederholen').count()) {
    await pin.fill('123456'); await host.getByLabel('PIN wiederholen').fill('123456');
    await host.getByRole('button', { name: 'PIN festlegen' }).click();
  } else {
    await pin.fill('123456'); await host.getByRole('button', { name: 'Entsperren' }).click();
  }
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
