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
 * Measured in the running app, as a person sees it:
 *   1. the chip names the real people („Mia“, „Alle“ only for everybody);
 *   2. a task made in the group stands there whoever it names (its `groupId`),
 *      and one RECEIVED from Mia (no group mark yet) stands there by its owner;
 *   3. a task done by its only invited person reads done;
 *   4. a row opened from the group and saved goes back to the group.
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

const row = (page: Page, title: string) => page.getByRole('button', { name: `Aufgabe ${title} öffnen` });

test('group tasks: the real people on the chip, the group mark, the done state', async ({ page }) => {
  await seed(page, ['Küche aufräumen', 'Nur wir zwei']);

  await expect(row(page, 'Küche aufräumen')).toBeVisible();
  await expect(row(page, 'Küche aufräumen')).toContainText('Mia');
  await expect(row(page, 'Küche aufräumen')).not.toContainText('Alle');
  // Mia, its only invited person, has done it.
  await expect(row(page, 'Küche aufräumen').getByText('Küche aufräumen')).toHaveClass(/line-through/);

  await expect(row(page, 'Nur wir zwei')).toBeVisible();
  await expect(row(page, 'Nur wir zwei')).toContainText('Mia');
});

test('group tasks: a received one by its owner, „Alle“ only for everybody', async ({ page }) => {
  await seed(page, ['Von Mia', 'Für alle']);
  await expect(row(page, 'Von Mia')).toBeVisible();
  await expect(row(page, 'Von Mia')).toContainText('Mia');
  await expect(row(page, 'Für alle')).toContainText('Alle');
});

test('a task opened in the group and saved goes back to the group', async ({ page }) => {
  await seed(page, ['Küche aufräumen']);
  await row(page, 'Küche aufräumen').click();
  const editor = page.getByRole('heading', { name: 'Aufgabe bearbeiten' });
  await expect(editor).toBeVisible();
  await page.getByRole('button', { name: 'Speichern', exact: true }).last().click();
  await expect(editor).toHaveCount(0);
  // Back in the group window, not in the Alltag (11.29 for an existing entry).
  await expect(page.getByRole('heading', { name: GRUPPE })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Chat öffnen' })).toBeVisible();
});
