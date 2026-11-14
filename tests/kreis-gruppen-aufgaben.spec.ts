import { test, expect, type Page } from '@playwright/test';

/**
 * Group tasks in the Kreis (card 11 11.6, 11.29, 11.32) — Aras 4220p, built 4220r.
 *
 * What Aras saw: every task row in the group read „Alle“, also the one he made
 * for Mia alone; a task for himself with Mia as viewer was gone from his group;
 * on Mia's phone the task stood only in the Alltag, not in the group; Mia's
 * tick left the row open on his side; and saving a task opened from the group
 * left him in the Alltag.
 *
 * Measured in the running app, as a person sees it (since 4698, card 0.1.119):
 *   1. the card names the real people („Person · Fälligkeit");
 *   2. a task made in the group stands there whoever it names (its `groupId`);
 *      one without the mark is an own task and not in the group;
 *   3. a task done by its only invited person is done — off the card, on the
 *      page behind the gear under „Erledigt";
 *   4. a card opened by its creator and saved goes back to the group;
 *   5. (4871) the card shows open ones only, no count; a done one carries
 *      pencil and trash, and deleting asks first (card 0.1.119).
 *
 * Runs as:  npx playwright test tests/kreis-gruppen-aufgaben.spec.ts
 */

const GRUPPE = 'Familie Prüf';
const GID = 'group-4220r-aufgaben';
const MIA = 'AC-MIA-4220';
const KAI = 'AC-KAI-4220';

async function seed(page: Page, which: string[]): Promise<void> {
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/identity/revocation-check', (r) => r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }));
  await page.route('**/identity/suspension-check', (r) => r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }));
  await page.goto('/');
  await page.evaluate(async ([gid, gname, mia, kai, whichJson]) => {
    const which = JSON.parse(whichJson!) as string[];
    const { createIdentity, loadIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Aras Prüf');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' });
    const me = loadIdentity()!.deviceId;

    const { saveGroupMeta, saveGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    const { savePersistedChat } = await import('/src/app/lib/chats.ts');
    saveGroupMeta({ id: gid!, name: gname!, createdAt: new Date().toISOString() });
    saveGroupMembers(gid!, [
      { deviceId: me, displayName: 'Aras Prüf', role: 'owner' },
      { deviceId: mia!, displayName: 'Mia', role: 'member' },
      { deviceId: kai!, displayName: 'Kai', role: 'member' },
    ]);
    savePersistedChat({ id: gid!, name: gname!, avatarUrl: '', isGroup: true, lastMessage: '', roomId: gid!, time: '10:00', sortKey: Date.now(), unreadCount: 0 });
    const { setGroupAreasEnabled } = await import('/src/app/lib/group-areas.ts');
    setGroupAreasEnabled(gid!, ['tasks'], me);

    await (await import('/src/app/lib/core/app-core.ts')).whenCards();
    const { addTask, saveTasks, loadTasks } = await import('/src/app/lib/tasks.ts');
    const at = new Date().toISOString();
    // For Mia alone, made in the group — Mia has ticked it.
    if (which.includes('Küche aufräumen')) addTask({ title: 'Küche aufräumen', groupId: gid!, dueDate: '2026-11-02', invitedMembers: [{ deviceId: mia!, name: 'Mia', status: 'done', updatedAt: at }] });
    // For me, Mia may see it — nobody but me invited.
    if (which.includes('Nur wir zwei')) addTask({ title: 'Nur wir zwei', groupId: gid!, dueDate: '2026-11-03', invitedMembers: [{ deviceId: me, name: 'Aras Prüf', status: 'open', updatedAt: at }], viewers: [mia!] });
    // Received from Mia, from an app before the group mark: only its people say where it belongs.
    if (which.includes('Von Mia')) {
      const received = addTask({ title: 'Von Mia', dueDate: '2026-11-04', invitedMembers: [{ deviceId: me, name: 'Aras Prüf', status: 'open', updatedAt: at }] });
      saveTasks(loadTasks().map((t) => (t.id === received.id ? { ...t, invitedBy: mia! } : t)));
    }
    // For everybody of the group.
    if (which.includes('Für alle')) addTask({ title: 'Für alle', groupId: gid!, dueDate: '2026-11-05', invitedMembers: [
      { deviceId: mia!, name: 'Mia', status: 'open', updatedAt: at },
      { deviceId: kai!, name: 'Kai', status: 'open', updatedAt: at },
    ] });
  }, [GID, GRUPPE, MIA, KAI, JSON.stringify(which)]);
  await page.goto('/');
  await page.click('[data-testid="dashboard-tile-kreis"]');
  await page.getByRole('button').filter({ hasText: GRUPPE }).first().click();
  await expect(page.getByRole('heading', { name: GRUPPE })).toBeVisible();
}

// 4698 (card 0.1.119): the group shows its tasks as the one task card —
// title, „Person · Fälligkeit", Erledigt · Verschieben · Absagen. A task belongs
// to the group by its group id only; one without it is an own task.
const card = (page: Page, title: string) => page.locator('[data-task-card]').filter({ hasText: title });

test('group tasks: the people on the card, done ones off the card, no count', async ({ page }) => {
  await seed(page, ['Küche aufräumen', 'Nur wir zwei']);
  // Mia, its only invited person, has done „Küche aufräumen" — it stands as
  // done, and the card shows open ones only (4871), without a count.
  await expect(page.getByText(/offen · \d+ insgesamt/)).toHaveCount(0);
  await expect(card(page, 'Küche aufräumen')).toHaveCount(0);
  await expect(card(page, 'Nur wir zwei')).toContainText('Aras Prüf');
  await expect(card(page, 'Nur wir zwei').getByRole('button', { name: 'Nur wir zwei: Erledigt' })).toBeVisible();
});

test('group tasks: one without the group mark is no group task, „Für alle" names its people', async ({ page }) => {
  await seed(page, ['Von Mia', 'Für alle']);
  await expect(card(page, 'Von Mia')).toHaveCount(0);
  await expect(card(page, 'Für alle')).toContainText('Mia +1');
});

test('the gear opens „Gruppen-Aufgaben": done ones there, the stage brings them into Alltag', async ({ page }) => {
  await seed(page, ['Küche aufräumen', 'Nur wir zwei']);
  await page.getByRole('button', { name: `Gruppen-Aufgaben in ${GRUPPE} einstellen` }).click();
  // The page title stands in the app bar and in the column frame's head (4873).
  await expect(page.getByRole('heading', { name: 'Gruppen-Aufgaben' }).first()).toBeVisible();
  // 4871: small heads with the number, one card „Einstellungen".
  await expect(page.getByRole('heading', { name: 'Offen · 1' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Erledigt · 1' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Erledigt' })).toContainText('Küche aufräumen');
  const settings = page.getByRole('region', { name: 'Einstellungen' });
  await expect(settings.getByRole('radiogroup', { name: 'Sichtbare Aufgaben in der Gruppe' })).toBeVisible();
  await expect(settings.getByRole('button', { name: 'Aufgaben ausblenden' })).toBeVisible();
  await expect(page.getByText('Erledigte auf der Karte zeigen')).toHaveCount(0);
  await settings.getByRole('radiogroup', { name: 'Im Alltag anzeigen' }).getByRole('radio', { name: 'Alle' }).click();
  await expect(settings.getByRole('radiogroup', { name: 'Im Alltag anzeigen' }).getByRole('radio', { name: 'Alle' })).toHaveAttribute('aria-checked', 'true');
  // The card in the group still shows open ones only. The page's own „Zurück“
  // is the last one (the column frame's leads out of Kreis, 4873).
  await page.getByRole('button', { name: 'Zurück' }).last().click();
  await expect(card(page, 'Küche aufräumen')).toHaveCount(0);
  await expect(card(page, 'Nur wir zwei')).toBeVisible();
});

test('a done task I made: pencil and trash, deleting asks and removes it', async ({ page }) => {
  await seed(page, ['Küche aufräumen', 'Nur wir zwei']);
  await page.getByRole('button', { name: `Gruppen-Aufgaben in ${GRUPPE} einstellen` }).click();
  const done = page.getByRole('region', { name: 'Erledigt' });
  const kitchen = done.locator('[data-task-card]').filter({ hasText: 'Küche aufräumen' });
  await expect(kitchen.getByRole('button', { name: 'Wieder öffnen' })).toBeVisible();
  await expect(kitchen.getByRole('button', { name: '„Küche aufräumen“ bearbeiten' })).toBeVisible();
  // Not struck through any more.
  await expect(kitchen.getByText('Küche aufräumen', { exact: true })).not.toHaveCSS('text-decoration-line', 'line-through');
  await kitchen.getByRole('button', { name: '„Küche aufräumen“ löschen' }).click();
  const ask = page.getByRole('alertdialog');
  await expect(ask).toContainText('„Küche aufräumen“ löschen?');
  await expect(ask).toContainText('Sie verschwindet bei allen in der Gruppe.');
  await ask.getByRole('button', { name: 'Löschen', exact: true }).click();
  await ask.getByRole('button', { name: /^Ja, löschen/ }).click();
  await expect(done).toContainText('Keine erledigten Aufgaben');
  await expect(page.getByRole('button', { name: 'Alle erledigten löschen' })).toHaveCount(0);
});

test('a task opened by its creator in the group and saved goes back to the group', async ({ page }) => {
  await seed(page, ['Nur wir zwei']);
  await page.getByRole('button', { name: '„Nur wir zwei“ öffnen' }).click();
  const editor = page.getByRole('heading', { name: 'Aufgabe bearbeiten' });
  await expect(editor).toBeVisible();
  await page.getByRole('button', { name: 'Speichern', exact: true }).last().click();
  await expect(editor).toHaveCount(0);
  // Back in the group window, not in the Alltag (11.29 for an existing entry).
  await expect(page.getByRole('heading', { name: GRUPPE })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Chat öffnen' })).toBeVisible();
});

test('„+ Aufgabe" opens „Neue Aufgabe" at once: only the group\'s members, all chosen', async ({ page }) => {
  await seed(page, ['Nur wir zwei']);
  await page.getByRole('button', { name: `Aufgabe in ${GRUPPE} anlegen` }).first().click();
  // 4698 (0.1.119): no „Aufgabe zuweisen" sheet before it any more.
  await expect(page.getByRole('heading', { name: 'Neue Aufgabe' })).toBeVisible();
  await expect(page.getByText(`Nur Mitglieder von ${GRUPPE} · voreingestellt: alle`)).toBeVisible();
  // 4894: one row that opens — everybody chosen, me as the first row.
  await expect(page.getByText(`Alle aus ${GRUPPE}`, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Ändern' }).click();
  const picker = page.getByRole('group', { name: 'Für wen' });
  await expect(picker.getByRole('checkbox')).toHaveCount(3);
  await expect(picker.getByRole('checkbox').first()).toHaveAccessibleName(/\(du\)$/);
  await expect(picker.getByRole('checkbox', { name: 'Mia' })).toHaveAttribute('aria-checked', 'true');
  await expect(picker.getByRole('checkbox', { name: 'Kai' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('switch', { name: 'Für alle in der Gruppe sichtbar' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('switch', { name: 'Ich mache selbst mit' })).toHaveCount(0);
});
