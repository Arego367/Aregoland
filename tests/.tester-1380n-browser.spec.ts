// TESTER-Prüflauf 1380n — Bestand nach dem Präfix-Wechsel, im echten Browser.
import { test, expect, type Page } from '@playwright/test';

async function freshAccount(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByText('Willkommen bei Aregoland')).toBeVisible({ timeout: 20_000 });
  await page.getByText('Ich habe die Datenschutzerkl').click();
  await page.getByRole('button', { name: 'Weiter' }).click();
  await page.getByText('Neues Konto anlegen').first().click();
  await expect(page.getByTestId('dashboard-tile-kreis')).toBeVisible({ timeout: 25_000 });
  await page.evaluate(async () => {
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 12, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' });
  });
}

const ALT = 'group-' + 'a1b2c3d4e5f6a1b2c3d4e5f6';
const FG  = 'fg-' + 'b2c3d4e5f6a1b2c3d4e5f6a1';

test.describe('1380n — Bestand trägt nach dem Präfix-Wechsel', () => {
  test('B1 Weiche kennt jede Sorte, Verlauf und Senden laufen', async ({ page }) => {
    await freshAccount(page);
    const r = await page.evaluate(async ([alt, fg]) => {
      const RI: any = await import('/src/app/lib/room-id.ts');
      const CH: any = await import('/src/app/lib/chats.ts');
      const MG: any = await import('/src/app/lib/menschen-group-members.ts');
      const ID: any = await import('/src/app/auth/identity.ts');
      const me = ID.loadIdentity();
      // Eine echte neue Gruppe anlegen (die gebundene Sorte)
      const neu = await MG.createGroup({ name: 'Neue Runde',
        owner: { deviceId: me.deviceId, displayName: me.displayName, role: 'owner' },
        members: [{ deviceId: 'LEA', displayName: 'Lea', role: 'member' }] });
      // Zwei Bestandsgruppen daneben
      const bestand: any = {};
      for (const [gid, name] of [[alt, 'Alte Runde'], [fg, 'Ex-Familie']]) {
        MG.saveGroupMeta({ id: gid, name, createdAt: new Date().toISOString() });
        MG.saveGroupMembers(gid, [
          { deviceId: me.deviceId, displayName: me.displayName, role: 'owner' },
          { deviceId: 'LEA', displayName: 'Lea', role: 'member' }]);
        CH.saveHistory(gid, [{ id: 'x1', text: 'alt', sender: 'them', timestamp: '09:00', status: 'delivered', type: 'text' }]);
        CH.savePersistedChat({ id: gid, name, avatarUrl: '', isGroup: true, lastMessage: 'alt',
          roomId: gid, time: '09:00', sortKey: Date.now(), unreadCount: 0 });
      }
      const sorten: any = {};
      for (const [gid, label] of [[neu.id, 'neu'], [alt, 'alt'], [fg, 'fg']]) {
        // Senden würde später schreiben — jetzt anhängen und wieder lesen
        const vorher = CH.loadHistory(gid);
        CH.saveHistory(gid, [...vorher, { id: 'neu1', text: 'geht das raus?', sender: 'me', timestamp: '10:00', status: 'sent', type: 'text' }]);
        sorten[label] = {
          id: gid,
          istGruppenRaum: RI.isGroupRoomId(gid),
          isGroupId: MG.isGroupId(gid),          // der Zweig, den sendMessage fragt
          verlaufNachSchreiben: CH.loadHistory(gid).length,
          inChatListe: CH.loadPersistedChats().some((c: any) => c.id === gid),
          ichBinOwner: MG.isGroupOwner(gid, me.deviceId),
        };
      }
      return sorten;
    }, [ALT, FG]);
    console.log('B1', JSON.stringify(r, null, 1));
    for (const [label, s] of Object.entries<any>(r)) {
      expect(s.istGruppenRaum, `${label}: Weiche erkennt die Sorte`).toBeTruthy();
      expect(s.isGroupId, `${label}: sendMessage nimmt den Gruppen-Zweig`).toBeTruthy();
      expect(s.verlaufNachSchreiben, `${label}: Verlauf wird geschrieben und gelesen`).toBeGreaterThanOrEqual(1);
      expect(s.ichBinOwner, `${label}: Eigentümer bleibt Eigentümer`).toBeTruthy();
    }
    expect(r.neu.id.startsWith('group-g'), 'neue Gruppe trägt die neue gebundene Sorte').toBeTruthy();
    expect(r.alt.verlaufNachSchreiben, 'Bestandsgruppe: alter Verlauf + neue Zeile').toBe(2);
    expect(r.fg.verlaufNachSchreiben, 'Ex-Familie: alter Verlauf + neue Zeile').toBe(2);
  });

  test('B2 Bestandsgruppe im echten UI öffnen und schreiben', async ({ page }) => {
    await freshAccount(page);
    await page.evaluate(async ([alt]) => {
      const CH: any = await import('/src/app/lib/chats.ts');
      const MG: any = await import('/src/app/lib/menschen-group-members.ts');
      const ID: any = await import('/src/app/auth/identity.ts');
      const me = ID.loadIdentity();
      MG.saveGroupMeta({ id: alt, name: 'Alte Runde', createdAt: new Date().toISOString() });
      MG.saveGroupMembers(alt, [
        { deviceId: me.deviceId, displayName: me.displayName, role: 'owner' },
        { deviceId: 'LEA', displayName: 'Lea', role: 'member' }]);
      CH.saveHistory(alt, [{ id: 'x1', text: 'Hallo aus der alten Zeit', sender: 'them', timestamp: '09:00', status: 'delivered', type: 'text' }]);
      CH.savePersistedChat({ id: alt, name: 'Alte Runde', avatarUrl: '', isGroup: true,
        lastMessage: 'Hallo aus der alten Zeit', roomId: alt, time: '09:00', sortKey: Date.now(), unreadCount: 0 });
    }, [ALT]);
    await page.reload();
    await expect(page.getByTestId('dashboard-tile-kreis')).toBeVisible({ timeout: 25_000 });
    await page.getByTestId('dashboard-tile-kreis').click();
    await expect(page.getByText('Alte Runde').first()).toBeVisible({ timeout: 15_000 });
    await page.getByText('Alte Runde').first().click();
    await page.getByRole('button', { name: 'Chat öffnen' }).first().click();
    // Chat ist offen — der alte Verlauf muss dastehen (Weiche trägt beim Lesen)
    await expect(page.getByText('Hallo aus der alten Zeit').first()).toBeVisible({ timeout: 15_000 });
    const feld = page.getByRole('textbox').last();
    await feld.fill('Neue Zeile vom Tester');
    await feld.press('Enter');
    await expect(page.getByText('Neue Zeile vom Tester')).toBeVisible({ timeout: 15_000 });
    const nach = await page.evaluate(async ([alt]) => {
      const CH: any = await import('/src/app/lib/chats.ts');
      return CH.loadHistory(alt).map((m: any) => m.text);
    }, [ALT]);
    console.log('B2 Verlauf nach dem Schreiben:', JSON.stringify(nach));
    expect(nach, 'die neue Zeile liegt im gespeicherten Verlauf').toContain('Neue Zeile vom Tester');
    expect(nach, 'der alte Verlauf steht noch').toContain('Hallo aus der alten Zeit');
  });
});
