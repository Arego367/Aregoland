import { test, expect } from '@playwright/test';
import type * as Mount from './group-chat-persist.mount';

/**
 * Der Gruppen-Chat-Verlauf muss den Neustart überleben — wie der 1:1-Verlauf.
 *
 * Zwei Raum-Prüfungen liefen auseinander: `chats.ts` hielt Gruppen für
 * speicherbar (`isStorableRoom`: `id1:id2` ODER `group-…`), der ChatScreen
 * hängte seinen einzigen `saveHistory`-Aufruf aber an ein Pair-Room-Gate
 * (`roomId.includes(':')`). Eine Gruppen-Room heißt `group-<hex>` und hat kein
 * `:` — also schrieb der Chat für Gruppen NIE. Jede gesendete Gruppen-Nachricht
 * war nach dem Neuladen weg, ebenso jede empfangene, die bei offenem Chat kam.
 * Dasselbe Gate sperrte das Löschen: es leerte nur die Ansicht.
 *
 * Darum am ECHT gemounteten ChatScreen: die Speicherschicht war nie kaputt, der
 * Aufrufer war es. Ein Test gegen `chats.ts` bliebe grün, während der Verlauf
 * verschwindet.
 */

const GROUP_ROOM = 'group-aabbccddeeff001122334455';
// Alt-Präfix der früheren Familien-Gruppen (room-id.ts): dieselben Gruppen
// laufen seit dem Rückbau (Aras 1039b) als normale Gruppen weiter und BEHALTEN
// ihre Kennung — ihr Verlauf muss darum weiter abgelegt werden. Vor der zentralen
// Raum-Kennungs-Weiche kannte `isStorableRoom` nur `group-`.
const FAMILY_ROOM = 'fg-aabbccddeeff001122334455';
const PAIR_ROOM = 'AC-TEST-1:AC-TEST-2';

async function load(page: import('@playwright/test').Page) {
  await page.goto('/');
  await page.evaluate(async () => {
    // Fehlt der Helfer, liefert Vites SPA-Fallback index.html mit HTTP 200 und
    // der Import platzt erst beim Auswerten — mit einer Meldung, die nichts sagt.
    try {
      (window as never as { M: typeof Mount }).M = await import('/tests/group-chat-persist.mount.ts');
    } catch (e) {
      throw new Error('Mount-Helfer nicht ladbar (Dev-Server aus diesem Checkout?): ' + String(e));
    }
  });
}

const M = (page: import('@playwright/test').Page) =>
  page.evaluate.bind(page) as <R, A>(fn: (arg: A) => R | Promise<R>, arg: A) => Promise<R>;

/** Profil-Menü → „Chatverlauf löschen" — mit echten Klicks (das Menü hört auf Pointer). */
async function openClearDialog(page: import('@playwright/test').Page) {
  // 878: Es gibt nur noch EIN Kopf-Menü — am Profil-Avatar (`common.menu`).
  // Die Chat-Aktionen liegen darin unter dem Trennstrich. Auf den Mount-Host
  // eingegrenzt: die echte App unter `#root` läuft daneben weiter und trägt
  // denselben Avatar-Knopf — ohne Eingrenzung wären es zwei Treffer.
  await page.locator('#chat-host').getByRole('button', { name: 'Menü' }).click();
  await page.getByRole('menuitem', { name: 'Chatverlauf löschen' }).click();
}

test.describe('Gruppen-Chat-Verlauf', () => {
  test.beforeEach(async ({ page }) => { await load(page); });

  test('empfangene Gruppen-Nachricht liegt bei offenem Chat im Speicher', async ({ page }) => {
    const stored = await M(page)(async (room) => {
      const m = (window as never as { M: typeof Mount }).M;
      m.resetStored(room);
      const mounted = await m.mountChat(room, true);
      if (!mounted) throw new Error('ChatScreen hat keinen Message-Handler registriert');
      await m.deliverMessage({
        id: 'g-1', text: 'Gruppen-Text', sender: 'them', timestamp: '12:00',
        status: 'delivered', type: 'text',
      });
      const out = m.readStored(room);
      m.unmountChat();
      m.resetStored(room);
      return out;
    }, GROUP_ROOM);

    expect(stored.map((s) => s.id)).toContain('g-1');
  });

  test('Familien-Gruppe (fg-…) persistiert wie eine normale Gruppe', async ({ page }) => {
    const stored = await M(page)(async (room) => {
      const m = (window as never as { M: typeof Mount }).M;
      m.resetStored(room);
      const mounted = await m.mountChat(room, true);
      if (!mounted) throw new Error('ChatScreen hat keinen Message-Handler registriert');
      await m.deliverMessage({
        id: 'fg-1', text: 'Familien-Text', sender: 'them', timestamp: '12:00',
        status: 'delivered', type: 'text',
      });
      await m.typeAndSend('Familien-Antwort');
      const out = m.readStored(room);
      m.unmountChat();
      m.resetStored(room);
      return out;
    }, FAMILY_ROOM);

    expect(stored.map((s) => s.id)).toContain('fg-1');
    expect(stored.some((s) => s.text === 'Familien-Antwort')).toBe(true);
  });

  test('selbst gesendete Gruppen-Nachricht liegt im Speicher', async ({ page }) => {
    const stored = await M(page)(async (room) => {
      const m = (window as never as { M: typeof Mount }).M;
      m.resetStored(room);
      await m.mountChat(room, true);
      await m.typeAndSend('Selbst-Gesendet-Gruppe');
      const out = m.readStored(room);
      m.unmountChat();
      m.resetStored(room);
      return out;
    }, GROUP_ROOM);

    expect(stored.some((s) => s.text === 'Selbst-Gesendet-Gruppe')).toBe(true);
  });

  /**
   * 896 — Die eigene Nachricht liegt SOFORT im Speicher, nicht erst wenn der
   * Persist-Effekt drankommt.
   *
   * Der Effekt war bis dahin der einzige Schreiber für selbst gesendete
   * Nachrichten. Effekte laufen nach dem Rendern — auf einem eingefrorenen
   * Android-Hintergrund-WebView unter Umständen gar nicht mehr. Der EMPFANG
   * schreibt darum seit 455 synchron (Aras: „sehe den Chat sofort, Nachricht ist
   * nicht drin, auch nach App-Neustart weg"); das Senden zog nie nach. Folge:
   * wer auf Senden tippt und sofort sperrt, verliert die Nachricht aus dem
   * eigenen Verlauf — beim Empfänger kommt sie über die Outbox trotzdem an.
   *
   * Der Test liest den Speicher OHNE Innehalten direkt nach dem Enter (siehe
   * `sendAndReadStoreSameTick`). Genau dieses fehlende `await` ist die Prüfung:
   * mit einer Wartezeit dazwischen wäre er auch dann grün, wenn allein der
   * Effekt schriebe.
   *
   * Gegenprobe vor dem Eintragen: in `ChatScreen.handleSendMessage`
   * `appendOwnMessage(newMessage)` zurück auf `setMessages((prev) => [...prev,
   * newMessage])` gedreht (= der Zustand vor 896) → rot („Verlauf leer");
   * zurückgebaut wieder grün. Der Test daneben ('selbst gesendete
   * Gruppen-Nachricht liegt im Speicher') bleibt bei dieser Gegenprobe GRÜN — er
   * wartet und sieht darum nur den Effekt. Deshalb steht dieser hier extra.
   */
  test('eigene Nachricht steht sofort im Speicher (ohne den Persist-Effekt)', async ({ page }) => {
    const sofort = await M(page)(async (room) => {
      const m = (window as never as { M: typeof Mount }).M;
      m.resetStored(room);
      await m.mountChat(room, false);
      const out = await m.sendAndReadStoreSameTick('Sofort-Persistent', room);
      m.unmountChat();
      m.resetStored(room);
      return out;
    }, PAIR_ROOM);

    expect(sofort.some((s) => s.text === 'Sofort-Persistent')).toBe(true);
  });

  test('Gegenprobe 1:1 — unverändert persistent', async ({ page }) => {
    const stored = await M(page)(async (room) => {
      const m = (window as never as { M: typeof Mount }).M;
      m.resetStored(room);
      await m.mountChat(room, false);
      await m.deliverMessage({
        id: 'd-1', text: 'DM-Text', sender: 'them', timestamp: '12:00',
        status: 'delivered', type: 'text',
      });
      const out = m.readStored(room);
      m.unmountChat();
      m.resetStored(room);
      return out;
    }, PAIR_ROOM);

    expect(stored.map((s) => s.id)).toContain('d-1');
  });

  test('Chat-Wechsel überschreibt den Verlauf des neuen Chats nicht', async ({ page }) => {
    const res = await M(page)(async (rooms) => {
      const m = (window as never as { M: typeof Mount }).M;
      // Ausgangslage: beide Chats haben schon Verlauf.
      m.seedStored(rooms.pair, [
        { id: 'bob-1', text: 'Bob-Geheimnis', sender: 'them', timestamp: '11:00', status: 'delivered', type: 'text' },
      ]);
      m.seedStored(rooms.group, [
        { id: 'grp-1', text: 'Gruppen-Alt', sender: 'them', timestamp: '11:30', status: 'delivered', type: 'text' },
      ]);
      // Bobs Chat offen, dann per Toast in die Gruppe wechseln — dieselbe
      // Instanz, nur neue Props (kein Remount), genau wie `openChat`.
      await m.mountChat(rooms.pair, false);
      await m.switchRoom(rooms.group, true);
      const out = { group: m.readStored(rooms.group), pair: m.readStored(rooms.pair) };
      m.unmountChat();
      m.resetStored(rooms.group);
      m.resetStored(rooms.pair);
      return out;
    }, { group: GROUP_ROOM, pair: PAIR_ROOM });

    // Der State gehört zum vorigen Raum; feuert der Persist-Effekt damit auf die
    // neue Raum-Id, landet Bobs Verlauf im Gruppen-Schlüssel und der echte
    // Gruppen-Verlauf ist weg.
    expect(res.group.map((s) => s.id)).toEqual(['grp-1']);
    expect(res.group.some((s) => s.text === 'Bob-Geheimnis')).toBe(false);
    expect(res.pair.map((s) => s.id)).toEqual(['bob-1']);
  });

  test('Löschen in der Gruppe räumt den Verlauf wirklich weg', async ({ page }) => {
    const before = await M(page)(async (room) => {
      const m = (window as never as { M: typeof Mount }).M;
      m.seedStored(room, [
        { id: 'g-alt', text: 'Alt', sender: 'them', timestamp: '11:00', status: 'delivered', type: 'text' },
      ]);
      await m.mountChat(room, true);
      return m.readStored(room).length;
    }, GROUP_ROOM);
    expect(before).toBe(1);

    await openClearDialog(page);
    // Zweistufig (0.1.8, 3276): „Löschen", dann „Ja, löschen".
    const dlg = page.getByRole('alertdialog');
    await dlg.getByRole('button', { name: 'Löschen', exact: true }).click();
    await dlg.getByRole('button', { name: 'Ja, löschen', exact: true }).click();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);

    const after = await M(page)((room) => {
      const m = (window as never as { M: typeof Mount }).M;
      const out = m.readStored(room).length;
      m.unmountChat();
      m.resetStored(room);
      return out;
    }, GROUP_ROOM);

    // Der Kern: vorher leerte das Gate nur die Ansicht, der Speicher blieb voll
    // und der Verlauf stand beim nächsten Öffnen wieder da.
    expect(after).toBe(0);
  });

  test('Die Wahl „Für beide löschen" gibt es nur im 1:1, nicht in der Gruppe', async ({ page }) => {
    await M(page)(async (room) => {
      await (window as never as { M: typeof Mount }).M.mountChat(room, true);
    }, GROUP_ROOM);
    await openClearDialog(page);
    // Eine Gruppe hat kein einzelnes Gegenüber, an das das Lösch-Signal ginge —
    // die Wahl versprach dort etwas, das nie passierte.
    await expect(page.getByRole('radio', { name: 'Für beide löschen' })).toHaveCount(0);
    await expect(page.getByRole('alertdialog').getByRole('button', { name: 'Löschen', exact: true })).toBeVisible();

    await M(page)(async (room) => {
      const m = (window as never as { M: typeof Mount }).M;
      m.unmountChat();
      await m.mountChat(room, false);
    }, PAIR_ROOM);
    await openClearDialog(page);
    await expect(page.getByRole('radio', { name: 'Für beide löschen' })).toBeVisible();
    await expect(page.getByRole('radio', { name: 'Nur lokal löschen' })).toBeChecked();
  });
});
