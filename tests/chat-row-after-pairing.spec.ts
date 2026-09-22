import { test, expect, type Page } from '@playwright/test';

/**
 * DIE CHAT-ZEILE NACH DEM WEG ZURÜCK (Aufgabe 2098y, Befund des Testers).
 *
 * Der Befund: Nach der Geräte-Kopplung liegt auf dem neuen Gerät der VERLAUF —
 * er reist und wird sogar auf den eigenen Paar-Raum umgeschlüsselt —, die Zeile
 * in `aregoland_chats` aber nicht. Sie trägt Vorschau, Sortierung und den
 * Ungelesen-Zähler, und die sind Geräte-Sache. In Menschen stand darum „—",
 * während die Nachricht im Chat darunter lesbar war:
 *
 *   ALT: Zeugin 2098 / Beweisnachricht 2098 aus dem Bestandsgeraet
 *   NEU: Zeugin 2098 / —
 *
 * **Und es heilte nicht.** Gemessen vor dem Bau: `updateChatLastMessage` (der
 * Live-Empfang) und `applyMirroredChatPreview` (der Spiegel) steigen bei
 * fehlender Zeile beide sofort aus — eine spätere Nachricht ändert nichts, die
 * Zeile blieb für immer weg. Sie entsteht sonst nur beim VERKNÜPFEN eines
 * Kontakts, und das passiert auf dem gekoppelten Gerät nie.
 *
 * Was dieser Lauf hält, ist beides: dass die Zeile kommt — und dass sie NUR für
 * einen Kontakt kommt, der auf diesem Gerät schon steht. Das ist die Grenze, die
 * der Spiegel immer gezogen hat („der Spiegel legt keine Chats an"): er soll
 * keine KONTAKTE erfinden. Ein vorhandener bekommt seine Zeile, ein fremder
 * Absender läuft unverändert über `menschen-unknown.ts`.
 */

/** App mit Konto, danach direkt an den Modulen gemessen. */
async function app(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByText('Willkommen bei Aregoland')).toBeVisible({ timeout: 20_000 });
  await page.getByText('Ich habe die Datenschutzerkl').click();
  await page.getByRole('button', { name: 'Weiter' }).click();
  await page.getByText('Neues Konto anlegen').first().click();
  await expect(page.getByRole('heading', { name: 'Was willst du ausprobieren?' })).toBeVisible();
  await page.evaluate(() => localStorage.setItem('aregoland_onboarding_done', '1'));
  await page.reload();
  await expect(page.getByTestId('dashboard-tile-menschen')).toBeVisible({ timeout: 25_000 });
}

/** Legt einen Kontakt an (oder nicht) und misst beide Vorschau-Wege. */
async function messe(page: Page, mitKontakt: boolean) {
  return page.evaluate(async (kontaktAnlegen) => {
    const c = await import('/src/app/lib/chats.ts');
    const k = await import('/src/app/auth/contacts.ts');
    const id = await import('/src/app/auth/identity.ts');
    const me = id.loadIdentity()?.deviceId as string;
    const peer = 'bbbb2098y1111111111111111';
    const raum = [me, peer].sort().join(':');

    if (kontaktAnlegen) {
      k.saveContact({ deviceId: peer, displayName: 'Zeugin 2098y', publicKeyJwk: {}, addedAt: new Date().toISOString() } as never);
    }

    const vorher = c.loadPersistedChats().length;
    c.updateChatLastMessage(peer, 'Live-Nachricht');
    const nachLive = c.loadPersistedChats();
    c.applyMirroredChatPreview(raum, 'Spiegel-Nachricht');
    const nachSpiegel = c.loadPersistedChats();

    return {
      me, peer, raum, vorher,
      nachLive: nachLive.map((x) => ({ id: x.id, name: x.name, vorschau: x.lastMessage, raum: x.roomId })),
      nachSpiegel: nachSpiegel.map((x) => ({ id: x.id, vorschau: x.lastMessage, ungelesen: x.unreadCount })),
    };
  }, mitKontakt);
}

test('ein bekannter Kontakt bekommt seine Zeile — mit Name, Raum und Vorschau', async ({ page }) => {
  await app(page);
  const r = await messe(page, true);
  expect(r.vorher, 'ohne leere Ausgangslage misst der Rest nichts').toBe(0);

  expect(r.nachLive.length, 'die Zeile ist nicht entstanden').toBe(1);
  expect(r.nachLive[0].id).toBe(r.peer);
  expect(r.nachLive[0].name, 'ohne Namen steht in Menschen wieder nichts Brauchbares').toBe('Zeugin 2098y');
  expect(r.nachLive[0].raum, 'der Raum muss der Paar-Raum DIESES Geraets sein').toBe(r.raum);
  expect(r.nachLive[0].vorschau).toBe('Live-Nachricht');

  // Der Spiegel-Weg trägt dieselbe Zusicherung — beide Wege stiegen vorher aus.
  expect(r.nachSpiegel.length).toBe(1);
  expect(r.nachSpiegel[0].vorschau).toBe('Spiegel-Nachricht');
  // Und er fasst den Ungelesen-Zähler weiterhin nicht an.
  expect(r.nachSpiegel[0].ungelesen).toBe(0);
});

test('Gegenprobe: ohne Kontakt entsteht KEINE Zeile', async ({ page }) => {
  // Die Zeile, auf die es ankommt. Der Spiegel legt bewusst keine Chats an,
  // damit er keine KONTAKTE erfindet — ein fremder Absender darf hier nicht als
  // Chat auftauchen, der laeuft ueber `menschen-unknown.ts`.
  await app(page);
  const r = await messe(page, false);
  expect(r.vorher).toBe(0);
  expect(r.nachLive.length, 'ein Fremder hat eine Chat-Zeile bekommen').toBe(0);
  expect(r.nachSpiegel.length, 'ein Fremder hat ueber den Spiegel eine Zeile bekommen').toBe(0);
});

test('Gegenprobe: ein Gruppen-Raum erzeugt ueber den Spiegel keine Zeile', async ({ page }) => {
  // Aus einem Gruppen-Raum laesst sich kein Gegenueber erschliessen, und
  // Gruppen-Zeilen entstehen ueber ihre eigenen Wege (Einladung, Anlegen).
  await app(page);
  const r = await page.evaluate(async () => {
    const c = await import('/src/app/lib/chats.ts');
    const k = await import('/src/app/auth/contacts.ts');
    const peer = 'bbbb2098y1111111111111111';
    k.saveContact({ deviceId: peer, displayName: 'Zeugin 2098y', publicKeyJwk: {}, addedAt: new Date().toISOString() } as never);
    c.applyMirroredChatPreview('g:gruppe2098y', 'Gruppen-Nachricht');
    return { chats: c.loadPersistedChats().length };
  });
  expect(r.chats).toBe(0);
});

/**
 * **2098au — die Zeile beim NACHLADEN, nicht erst bei der nächsten Nachricht.**
 *
 * Der Tester hat den Bau oben über den echten Relay gefahren und die eine Hälfte
 * bestätigt: eine LIVE ankommende Nachricht legt die Zeile an. Die andere Hälfte
 * stand noch offen — und sie ist der Fall, um den dieses Deckblatt überhaupt
 * geht. Gemessen direkt nach „Zurückholen", vor jedem Klick:
 *
 *   NEU: chats=[]  kontakte=[dddd…]  raeume=[{ …:dddd…, 1 Nachricht }]
 *   Menschen: Zeugin 2098ar / —
 *
 * Kontakt da, Nachricht da, auf den eigenen Paar-Raum umgeschlüsselt — und keine
 * Zeile, bis dieser Mensch zufällig wieder schreibt.
 *
 * Diese Läufe fahren darum die ECHTE Empfangsseite (`chatMirrorPot.applyUpsert`)
 * mit `live: false`, nicht die neue Funktion allein — und sie starten in dem
 * kaputten Zustand, den der Befund nennt (keine Zeile), statt auf einen guten zu
 * warten. Dazu die Gegenprobe, die den alten Grund festhält: eine BESTEHENDE
 * Zeile darf der Backfill nicht nach oben ziehen.
 */
async function backfill(page: Page, roomId: string, text: string, timestamp: string, id: string) {
  return page.evaluate(async (a) => {
    const m = await import('/src/app/lib/chat-mirror-sync.ts');
    const c = await import('/src/app/lib/chats.ts');
    await m.chatMirrorPot.applyUpsert(
      { roomId: a.roomId, message: { id: a.id, text: a.text, sender: 'them', timestamp: a.timestamp, status: 'delivered', type: 'text' } } as never,
      { live: false } as never,
    );
    return c.loadPersistedChats().map((x) => ({ id: x.id, name: x.name, raum: x.roomId, vorschau: x.lastMessage, sortKey: x.sortKey, ungelesen: x.unreadCount }));
  }, { roomId, text, timestamp, id });
}

test('nachgeladene Geschichte legt die fehlende Zeile an — mit der Zeit der Nachricht', async ({ page }) => {
  await app(page);
  const { me, peer, raum, vorher } = await page.evaluate(async () => {
    const c = await import('/src/app/lib/chats.ts');
    const k = await import('/src/app/auth/contacts.ts');
    const id = await import('/src/app/auth/identity.ts');
    const me = id.loadIdentity()?.deviceId as string;
    const peer = 'cccc2098au111111111111111';
    k.saveContact({ deviceId: peer, displayName: 'Zeugin 2098au', publicKeyJwk: {}, addedAt: new Date().toISOString() } as never);
    return { me, peer, raum: [me, peer].sort().join(':'), vorher: c.loadPersistedChats().length };
  });
  // Der kaputte Zustand, in dem der Befund gemessen wurde: KEINE Zeile.
  expect(vorher, 'ohne leere Ausgangslage misst der Rest nichts').toBe(0);

  const alt = '2026-09-01T10:00:00.000Z';
  const neu = '2026-09-02T10:00:00.000Z';

  const nachErst = await backfill(page, raum, 'Aeltere Nachricht 2098au', alt, 'msg-alt');
  expect(nachErst.length, 'die Zeile ist beim Nachladen nicht entstanden').toBe(1);
  expect(nachErst[0].id).toBe(peer);
  expect(nachErst[0].name, 'ohne Namen steht in Menschen wieder nichts Brauchbares').toBe('Zeugin 2098au');
  expect(nachErst[0].raum, 'der Raum muss der Paar-Raum DIESES Geraets sein').toBe(raum);
  expect(nachErst[0].vorschau).toBe('Aeltere Nachricht 2098au');
  // Die Zeit kommt aus der NACHRICHT — daran haengt, dass nichts nach oben springt.
  expect(nachErst[0].sortKey, 'die Zeile traegt nicht die Zeit ihrer Nachricht').toBe(Date.parse(alt));
  expect(nachErst[0].ungelesen, 'nachgeladene Geschichte ist nichts Ungelesenes').toBe(0);

  // Eine juengere nachgeladene Nachricht loest die Vorschau ab — sonst zeigte die
  // Zeile, was beim Nachladen zufaellig zuerst ankam.
  const nachZweit = await backfill(page, raum, 'Juengere Nachricht 2098au', neu, 'msg-neu');
  expect(nachZweit.length).toBe(1);
  expect(nachZweit[0].vorschau).toBe('Juengere Nachricht 2098au');
  expect(nachZweit[0].sortKey).toBe(Date.parse(neu));

  // Und eine AELTERE danach bewegt nichts mehr.
  const nachDritt = await backfill(page, raum, 'Noch aeltere 2098au', '2026-08-01T10:00:00.000Z', 'msg-uralt');
  expect(nachDritt[0].vorschau, 'eine aeltere Nachricht hat die Vorschau ueberschrieben').toBe('Juengere Nachricht 2098au');
  expect(nachDritt[0].sortKey).toBe(Date.parse(neu));
  expect(me).toBeTruthy();
});

test('Gegenprobe: eine BESTEHENDE Zeile zieht der Backfill nicht nach oben', async ({ page }) => {
  // Der Grund, aus dem der Backfill die Vorschau nie anfasste, gilt unveraendert:
  // alte Unterhaltungen duerfen nicht springen. Er gilt nur nicht fuer das Nichts.
  await app(page);
  const raum = await page.evaluate(async () => {
    const c = await import('/src/app/lib/chats.ts');
    const k = await import('/src/app/auth/contacts.ts');
    const id = await import('/src/app/auth/identity.ts');
    const me = id.loadIdentity()?.deviceId as string;
    const peer = 'dddd2098au111111111111111';
    k.saveContact({ deviceId: peer, displayName: 'Zeugin 2098au b', publicKeyJwk: {}, addedAt: new Date().toISOString() } as never);
    c.updateChatLastMessage(peer, 'Live-Nachricht von jetzt');
    return [me, peer].sort().join(':');
  });
  const vorher = await page.evaluate(async () => (await import('/src/app/lib/chats.ts')).loadPersistedChats()[0].sortKey);

  const nach = await backfill(page, raum, 'Uralte nachgeladene Nachricht', '2020-01-01T10:00:00.000Z', 'msg-2020');
  expect(nach.length).toBe(1);
  expect(nach[0].vorschau, 'der Backfill hat eine bestehende Vorschau ueberschrieben').toBe('Live-Nachricht von jetzt');
  expect(nach[0].sortKey, 'der Backfill hat eine bestehende Zeile bewegt').toBe(vorher);
});

test('Gegenprobe: ohne Kontakt legt auch das Nachladen keine Zeile an', async ({ page }) => {
  await app(page);
  const me = await page.evaluate(async () => (await import('/src/app/auth/identity.ts')).loadIdentity()?.deviceId as string);
  const fremd = 'eeee2098au111111111111111';
  const nach = await backfill(page, [me, fremd].sort().join(':'), 'Fremde Nachricht', '2026-09-01T10:00:00.000Z', 'msg-fremd');
  expect(nach.length, 'ein Fremder hat ueber das Nachladen eine Zeile bekommen').toBe(0);
});
