import { test, expect, type Page } from '@playwright/test';

/**
 * Die Drossel beim Zurückkommen (Card 4.115, `connect-stagger.ts`).
 *
 * **Der Anlass.** Kommt ein Gerät zurück — Netz wieder da (`online`), App nach
 * vorn geholt (`visibilitychange`), Handy entsperrt
 * (`aregolandnative:user-unlocked`) —, reicht `flushAllPending` alles Wartende
 * nach. Bis 1826 zog es dafür für JEDEN Raum mit Wartendem im selben Moment
 * eine Leitung hoch: gemessen mit diesem Lauf gegen den alten Stand, zwölf
 * wartende Räume → zwölf Aufbauten in einem einzigen Durchlauf, bei jedem der
 * drei Auslöser. Beim Kaltstart staffelte die App längst; auf dem
 * Rückkehr-Pfad griff das nicht.
 *
 * **Was gemessen wird: die Größe des ERSTEN Schubs, nicht Uhrzeiten.** Beim
 * ersten Aufruf nach dem Auslöser stellt der Lauf einen 0-ms-Zeitgeber; der
 * zählt, wie viele Aufbauten im selben Durchlauf noch dazukamen. Das hält unter
 * Last: ein Zeitgeber mit 0 ms läuft vor jedem, der 150 ms später fällig ist,
 * auch wenn der Hauptfaden eine Weile blockiert war. Ein Satz wie „höchstens
 * sieben je Sekunde" wäre dagegen eine Aussage über die Maschine — unter
 * Blockade fallen überfällige Zeitgeber zusammen, und der Lauf würde aus dem
 * falschen Grund rot. Die Zeitreihe steht darum nur im Protokoll; die
 * Staffel-Regel selbst prüft `tests/connect-stagger.smoke.mjs` mit
 * Attrappen-Zeitgebern.
 *
 * **Der Anker neben jeder Zählung:** alle zwölf Räume müssen am Ende erreicht
 * sein. Ohne ihn wäre „erster Schub = 1" auch dann grün, wenn die Drossel die
 * übrigen elf verschluckt — oder wenn der Messfühler zu spät säße und nur einen
 * Nachzügler sähe.
 *
 * **Und eine Untergrenze statt einer Obergrenze.** Ein Zeitgeber feuert nie
 * vor seiner Frist, Last kann ihn nur verspäten. „Der zwölfte Raum kommt
 * frühestens nach einer Sekunde" hält darum auch auf einer vollen Maschine — und
 * fängt eine Staffel, deren Verzüge alle auf 0 gefallen sind (der erste Schub
 * wäre dann trotzdem 1, weil die Zeitgeber erst NACH dem Messfühler stehen).
 * Die Sekunde ist die Zusage aus dem Auftrag („nicht zwölf Leitungen in
 * derselben Sekunde"), NICHT ein Wert aus `connect-stagger.ts`: in der ersten
 * Fassung kam die Grenze aus `connectStaggerDelayMs` selbst — der Mutant
 * „alle Verzüge 0" verstellte damit Staffel UND Grenze und blieb 3 von 3 grün.
 *
 * **Der offene Chat zuerst** (Bedingung 2 im Auftrag): geöffnet über das
 * App-eigene Benachrichtigungs-Ziel, nicht über einen Klickpfad. Gewählt wird
 * der Raum, den der Start-Durchlauf als LETZTEN anstieß — stünde er ohnehin
 * vorn, wäre der Vorrang nicht gemessen.
 *
 * Gezählt wird an `P2PManager.prototype` — dieselbe Modul-Instanz, die die App
 * benutzt (Vite liefert `/src/app/lib/p2p-manager.ts` einmal aus). Kein
 * Signaling-Server dahinter: keine Leitung wird je `connected`, jeder Raum
 * bleibt also auf dem Weg „Leitung hochziehen" — genau der, um den es geht.
 */

const ROOMS = 12;

async function stubIdentityRoutes(page: Page): Promise<void> {
  // Hinter der Test-Adresse steht nur Vite — dieselben drei Attrappen wie in
  // `alltag-heute.spec.ts`, sonst hängt das Anlegen der Identität am Netz.
  await page.route('**/identity/id-taken*', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }),
  );
  await page.route('**/identity/revocation-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }),
  );
  await page.route('**/identity/suspension-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }),
  );
}

/**
 * Messfühler vor jedem Seiten-Skript: zählt `connect` und
 * `ensureFreshConnection` samt Schub-Zugehörigkeit. Er sitzt, bevor die App
 * ihre erste Leitung aufmacht — der Kaltstart wartet vorher auf das
 * Signal-Setup, der Import hier nicht.
 */
async function installProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as any;
    w.__probe = { calls: [] as any[], batches: { connect: [] as number[], ensureFreshConnection: [] as number[] }, open: {} as Record<string, number | undefined> };
    void import('/src/app/lib/p2p-manager.ts').then(({ P2PManager }) => {
      for (const method of ['connect', 'ensureFreshConnection'] as const) {
        const orig = (P2PManager.prototype as any)[method];
        (P2PManager.prototype as any)[method] = function (roomId: string, ...rest: unknown[]) {
          const p = w.__probe;
          if (p.open[method] === undefined) {
            p.open[method] = p.batches[method].push(0) - 1;
            setTimeout(() => { p.open[method] = undefined; }, 0);
          }
          p.batches[method][p.open[method]!]++;
          p.calls.push({ method, roomId, t: performance.now() });
          return orig.call(this, roomId, ...rest);
        };
      }
      w.__probeReady = true;
    });
  });
}

async function resetProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const p = (window as any).__probe;
    p.calls = [];
    p.batches = { connect: [], ensureFreshConnection: [] };
    p.open = {};
  });
}

type ProbeView = { first: number | undefined; rooms: number; order: string[]; offsets: number[] };

async function probeView(page: Page, method: 'connect' | 'ensureFreshConnection', rooms: string[]): Promise<ProbeView> {
  return page.evaluate(({ method, rooms }) => {
    const p = (window as any).__probe;
    const mine = p.calls.filter((c: any) => c.method === method && rooms.includes(c.roomId));
    const t0 = mine[0]?.t ?? 0;
    return {
      first: p.batches[method][0],
      rooms: new Set(mine.map((c: any) => c.roomId)).size,
      order: mine.map((c: any) => c.roomId),
      offsets: mine.map((c: any) => Math.round(c.t - t0)),
    };
  }, { method, rooms });
}

/** Nicht alle zwölf in derselben Sekunde: der letzte frühestens nach 1000 ms. */
const NOT_SAME_SECOND_MS = 1_000;
function expectNotEarly(label: string, v: ProbeView): void {
  const last = v.offsets.at(-1) ?? 0;
  expect.soft(last, `${label}: der ${ROOMS}. Raum kam schon nach ${last} ms — alle ${ROOMS} in derselben Sekunde`).toBeGreaterThanOrEqual(NOT_SAME_SECOND_MS);
}

/** Identität anlegen, dann `seed` im Kontext der Seite, dann neu laden. */
async function openApp(page: Page, seed: 'pending' | 'chats'): Promise<string[]> {
  await stubIdentityRoutes(page);
  await installProbe(page);
  await page.goto('/');
  const rooms = await page.evaluate(async ({ seed, n }) => {
    // Die ECHTEN Funktionen der App statt selbstgebauter Einträge — gleiche
    // Begründung wie in `alltag-heute.spec.ts`.
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    const me = await createIdentity('Drossel Tester');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'self' });
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    const chats = await import('/src/app/lib/chats.ts');
    const out: string[] = [];
    for (let i = 0; i < n; i++) {
      const peer = `peer-drossel-${String(i).padStart(2, '0')}`;
      const roomId = deriveRoomId(me.deviceId, peer);
      out.push(roomId);
      if (seed === 'pending') {
        chats.savePendingMessage(roomId, `drossel-${i}`, `wartet ${i}`);
      } else {
        chats.savePersistedChat({
          id: peer, name: `Kontakt ${i}`, avatarUrl: '', isGroup: false,
          lastMessage: '', time: '12:00', sortKey: Date.now() - i, unreadCount: 0, roomId,
        });
      }
    }
    return out;
  }, { seed, n: ROOMS });
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-menschen"]', { state: 'visible' });
  await expect.poll(() => page.evaluate(() => (window as any).__probeReady === true)).toBe(true);
  return rooms;
}

const TRIGGERS = [
  { name: 'online', fire: () => window.dispatchEvent(new Event('online')) },
  { name: 'visibilitychange', fire: () => document.dispatchEvent(new Event('visibilitychange')) },
  { name: 'aregolandnative:user-unlocked', fire: () => window.dispatchEvent(new Event('aregolandnative:user-unlocked')) },
] as const;

test.describe('Drossel beim Zurückkommen (1826)', () => {
  test('Rückkehr mit zwölf wartenden Räumen: erster Schub ein Raum, alle zwölf erreicht — bei allen drei Auslösern', async ({ page }) => {
    test.setTimeout(90_000);
    const rooms = await openApp(page, 'pending');

    // Vorbedingung: die App sieht die zwölf Räume als wartend. Ohne das wäre
    // jede Zählung unten eine Zählung über nichts.
    const pending = await page.evaluate(async () => {
      const { getRoomsWithPending } = await import('/src/app/lib/chats.ts');
      return getRoomsWithPending();
    });
    expect(rooms.every((r) => pending.includes(r)), 'die zwölf Räume stehen nicht als wartend da').toBe(true);

    // Der Start-Durchlauf (757be, 4 s nach dem Laden) zieht die Räume selbst
    // einmal hoch. Abwarten, bis er durch ist — sonst fiele er in die erste
    // Messung.
    await expect.poll(async () => (await probeView(page, 'ensureFreshConnection', rooms)).rooms, { timeout: 20_000 }).toBe(ROOMS);
    await page.waitForTimeout(3_000);
    const startRun = await probeView(page, 'ensureFreshConnection', rooms);

    // `visibilitychange` wirkt nur, wenn die Seite sichtbar ist.
    expect(await page.evaluate(() => document.visibilityState)).toBe('visible');

    for (const trigger of TRIGGERS) {
      await resetProbe(page);
      await page.evaluate(trigger.fire);
      // Anker VOR dem Ablesen: alle zwölf erreicht.
      await expect.poll(async () => (await probeView(page, 'ensureFreshConnection', rooms)).rooms, {
        timeout: 15_000,
        message: `${trigger.name}: nicht alle ${ROOMS} Räume erreicht`,
      }).toBe(ROOMS);
      const v = await probeView(page, 'ensureFreshConnection', rooms);
      console.log(`[1826] ${trigger.name}: erster Schub ${v.first}, Zeitreihe ms ${v.offsets.join(',')}`);
      // `soft`: ein roter Auslöser hält die Messung der beiden anderen nicht an.
      expect.soft(v.first, `${trigger.name}: ${v.first} Aufbauten im ersten Durchlauf — erwartet ist genau einer`).toBe(1);
      // Kein Raum doppelt: die Staffel ruft jeden einmal.
      expect.soft(v.offsets.length, `${trigger.name}: Räume mehrfach angestoßen`).toBe(ROOMS);
      expectNotEarly(trigger.name, v);
      await page.waitForTimeout(500);
    }

    // Der offene Chat zuerst. Der Start-Durchlauf lief ohne offenen Chat — sein
    // letzter Raum ist also einer, den die natürliche Reihenfolge NICHT vorn hat.
    const natural = startRun.order;
    const preferred = natural.at(-1)!;
    expect(natural[0], 'Vorbedingung: der gewählte Raum stand beim Start nicht vorn').not.toBe(preferred);
    const name = await page.evaluate(async ({ roomId }) => {
      const chats = await import('/src/app/lib/chats.ts');
      const { loadIdentity } = await import('/src/app/auth/identity.ts');
      const me = loadIdentity()!.deviceId;
      const peer = roomId.split(':').find((x: string) => x !== me)!;
      const name = `Kontakt ${peer.slice(-2)}`;
      chats.savePersistedChat({
        id: peer, name, avatarUrl: '', isGroup: false,
        lastMessage: '', time: '12:00', sortKey: Date.now(), unreadCount: 0, roomId,
      });
      const { NOTIFICATION_TARGET_EVENT } = await import('/src/app/lib/notification-target.ts');
      window.dispatchEvent(new CustomEvent(NOTIFICATION_TARGET_EVENT, { detail: { screen: 'chat', chatId: peer } }));
      return name;
    }, { roomId: preferred });
    // Anker: der Chat ist wirklich offen, bevor gemessen wird.
    await expect(page.getByText(name).first()).toBeVisible();
    await page.waitForTimeout(3_000);
    await resetProbe(page);
    await page.evaluate(TRIGGERS[0].fire);
    await expect.poll(async () => (await probeView(page, 'ensureFreshConnection', rooms)).rooms, {
      timeout: 15_000,
      message: `offener Chat: nicht alle ${ROOMS} Räume erreicht`,
    }).toBe(ROOMS);
    const pv = await probeView(page, 'ensureFreshConnection', rooms);
    console.log(`[1826] offener Chat: erster Raum ${pv.order[0] === preferred ? 'der offene' : 'ein anderer'}, erster Schub ${pv.first}`);
    expect.soft(pv.order[0], 'der Raum des offenen Chats stand nicht vorn').toBe(preferred);
    expect.soft(pv.first, `offener Chat: ${pv.first} Aufbauten im ersten Durchlauf`).toBe(1);
  });

  test('Kaltstart mit zwölf Chats: dieselbe Staffel — erster Schub ein Raum, alle zwölf verbunden', async ({ page }) => {
    test.setTimeout(60_000);
    const rooms = await openApp(page, 'chats');
    await expect.poll(async () => (await probeView(page, 'connect', rooms)).rooms, {
      timeout: 15_000,
      message: `Kaltstart: nicht alle ${ROOMS} Räume verbunden`,
    }).toBe(ROOMS);
    const v = await probeView(page, 'connect', rooms);
    console.log(`[1826] Kaltstart: erster Schub ${v.first}, Zeitreihe ms ${v.offsets.join(',')}`);
    expect.soft(v.first, `Kaltstart: ${v.first} Verbindungen im ersten Durchlauf — erwartet ist genau eine`).toBe(1);
    expectNotEarly('Kaltstart', v);
  });
});
