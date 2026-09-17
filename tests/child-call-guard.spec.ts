import { test, expect, type Page } from '@playwright/test';
import { seedFreshDevice } from './seed-device';

/**
 * Kinderschutz „Anrufe" — der Verwalter-Hauptschalter, gegen die laufende App
 * geprueft.
 *
 * Vorgeschichte (784): An dieser Regel hingen drei Tests, die Kinderschutz zu
 * pruefen BEHAUPTETEN und nichts prueften — sie bauten sich ein Objekt-Literal
 * und sicherten danach zu, dass es die Form hat, die sie ihm eben gegeben hatten
 * (`'calls_enabled' in identity`; `({}).calls_enabled ?? true` prueft den
 * `??`-Operator). Keiner importierte App-Code; alle blieben gruen, egal was die
 * App tut. Mit ihrem Rauswurf (784b) hatte die Regel gar keinen Test mehr.
 *
 * Beim Bau des Ersatzes kam heraus, dass es damals nichts zu pruefen GAB: die
 * Geraete-Pruefungen lasen `aregoland_child_settings.calls_enabled` — einen
 * Schluessel, den im Client niemand schrieb. Toter Code, der wie Kinderschutz
 * aussah; ein Test darauf waere ein gruener Haken auf einem Zustand gewesen, den
 * es im Betrieb nicht gibt (Deckblatt 786). Erst 786b hat den Schalter scharf
 * gestellt: der Verwalter-Wert kommt jetzt auf zwei Wegen aufs Kind-Geraet
 * (Boot-`/whoami` und die E2E-Zustellung `guardian-settings 'calls'`), und
 * `areChildCallsBlocked()` in `src/app/lib/child-lock.ts` ist das eine Gate
 * dahinter.
 *
 * WAS HIER GEPRUEFT IST — die GERAETE-Seite, also genau der Teil, den der Server
 * grundsaetzlich nicht kann: steht die direkte Leitung, laeuft der 1:1-Anruf ueber
 * den Daten-Kanal und der Server ist nicht im Weg (Netz-Physik, siehe 786c). Die
 * Server-Seite — Weck-Ruf `/push/call` in beide Richtungen und Haus-Beitritt —
 * klagt `signaling-server/call-push-childsafety.smoke.mjs` ein; sie gehoert
 * bewusst NICHT hierher.
 *
 * KEIN VON-HAND-SEED des Schluessels: aufgesetzt wird ueber den ECHTEN Zustellweg
 * (`applyGuardianSetting('calls', …)`), so wie der Verwalter ihn ausloest. Ein
 * Test, der `aregoland_child_settings` selbst schreibt, pruefte einen Zustand, den
 * nur er selbst herstellen kann — und haette die tote Verdrahtung von 786 nie
 * bemerkt. Genau daran starben die Vorgaenger.
 *
 * Nicht abgedeckt: der eingehende Ring (`use-p2p-handlers.ts:1000/1277`) — der
 * braucht eine echte P2P-Gegenstelle; dafuer ist `tests/call-2ctx-e2e.spec.ts` der
 * Ort. Und die Haus-Runde, die server-seitig ohnehin hart gated ist.
 */

/**
 * Wartezeit fuer alles, was auf den fertigen App-Start wartet (Kachel-Raster da,
 * Chat-Liste da) — plus der passend geoeffnete Test-Rahmen darunter.
 *
 * Hier stand dieselbe 10-s-Zahl, an der Fehler #68 in `call-edge-cases.spec.ts`
 * hochging (gleiches Muster: Menschen-Kachel klicken, Chat aufgehen sehen). Der
 * Bau-Server hat 2 Kerne und 3 GB, faehrt das Gate mit 2 Arbeitern neben den
 * echten WebRTC-Tests und lagert dabei auf die Platte aus; der App-Start braucht
 * dort ein Vielfaches der ~1,1 s einer ruhigen Maschine. 10 s sind damit eine
 * Muenze, kein Grenzwert — dieser Test war die naechste Kachel in derselben Reihe.
 *
 * Der Rahmen muss mitwachsen: bei den 30 s aus der Voreinstellung liefe die
 * groessere Wartezeit ins Leere, weil vorher das Test-Timeout zuschlaegt. Ein
 * ECHTER Bruch faellt weiter mit seiner eigenen Meldung durch, nur spaeter.
 */
const BOOT_WAIT_MS = 30_000;
test.describe.configure({ timeout: 90_000 });

/** Toast-Text des Gates (i18n `groupCall.callsDisabled`). */
const BLOCKED_TOAST = 'Anrufe sind bei dir ausgeschaltet.';
/** Text des CallOverlay im Zustand `dialing` — Beleg, dass ein Anruf WIRKLICH losging. */
const DIALING_TEXT = 'Sichere Verbindung wird erstellt …';
/**
 * Die sichtbare Zeile im Anruf-Fenster. Seit 1745at steht derselbe Text zusätzlich
 * unsichtbar in der Anruf-Ansage an der App-Wurzel (`CallAnnouncer`); gemeint ist
 * hier das Fenster, also die Zeile außerhalb eines Ansage-Bereichs.
 */
const dialingLine = (page: import('@playwright/test').Page) =>
  page.locator('p:not([data-live-region] *)', { hasText: DIALING_TEXT });

interface Seeded {
  me: { deviceId: string };
  peer: { deviceId: string; displayName: string };
}

/**
 * Legt ein KIND-Konto mit einem beidseitig bestaetigten Kontakt und dessen Chat an.
 *
 * FSK 6 als Voreinstellung — 987: DORT lebt der Verwalter-Schalter. Ab FSK 12
 * bestimmt das Kind selbst (`isChildSelfDetermined`), da greift kein
 * Verwalter-Hebel mehr; wer 12 seeded, prueft die AUFHEBUNG der Regel (siehe den
 * letzten Test unten). Frueher stand hier 12, weil ein FSK-0/6-Kind zusaetzlich
 * hart gelockt ist (`isChildLocked` → `filterEntriesForChildLock`) und nur
 * verwalter-genehmigte Kontakte saehe — deshalb markiert der Seed den Kontakt
 * jetzt als genehmigt (`aregoland_guardian_approved`). Das ist ohnehin der echte
 * Zustand eines FSK-6-Kindes: seine Kontakte hat der Verwalter freigegeben.
 *
 * Die Geraete-ID kommt aus der ECHTEN Ableitung der App (`deriveDeviceIdFromJwk`),
 * nicht frei erfunden — gleiche Falle wie in call-edge-cases.spec.ts.
 */
async function seedChildWithChat(page: Page, { fsk = 6 }: { fsk?: number } = {}): Promise<Seeded> {
  await page.goto('/');

  const seed = await page.evaluate(async () => {
    const { deriveDeviceIdFromJwk } = await import('/src/app/auth/crypto.ts');
    const makeAccount = async (displayName: string) => {
      const kp = await crypto.subtle.generateKey(
        { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
      );
      const publicKeyJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
      const privateKeyJwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
      return {
        displayName,
        publicKeyJwk,
        privateKeyJwk,
        deviceId: await deriveDeviceIdFromJwk(publicKeyJwk),
        createdAt: new Date().toISOString(),
      };
    };
    return { me: await makeAccount('Kind Tester'), peer: await makeAccount('Oma') };
  });

  // Seed VOR dem naechsten Laden setzen — sonst legt der App-Bootstrap eine
  // eigene Identitaet an, bevor er ihn sieht. Einmal, wie auf einem frischen
  // Geraet: der Geraete-Tresor glaubt nach dem ersten Start keinen Klartext
  // mehr (tests/seed-device.ts, Card 0.88).
  await seedFreshDevice(page, (s: Seeded & { me: Record<string, unknown>; fsk: number }) => {
    // `is_child` schreibt die App sonst ueber setKindStatus(); hier direkt auf den
    // Blob, weil der Verwalter-Anbindungs-Weg fuer diesen Test nichts beitraegt.
    localStorage.setItem('aregoland_identity', JSON.stringify({ ...s.me, is_child: true }));
    localStorage.setItem('aregoland_fsk', JSON.stringify({
      level: s.fsk, verified: true, verifiedAt: new Date().toISOString(), method: 'self',
    }));
    // Auf FSK 0/6 sieht das Kind nur verwalter-genehmigte Kontakte — ohne diese
    // Zeile fiele der geseete Chat aus der Liste und der Test scheiterte an einer
    // Regel, um die es hier gar nicht geht.
    localStorage.setItem('aregoland_guardian_approved', JSON.stringify([s.peer.deviceId]));
    localStorage.setItem('aregoland_contacts', JSON.stringify([{
      deviceId: s.peer.deviceId,
      displayName: s.peer.displayName,
      publicKeyJwk: (s.peer as unknown as { publicKeyJwk: unknown }).publicKeyJwk,
      addedAt: new Date().toISOString(),
    }]));
    localStorage.setItem('aregoland_contact_status', JSON.stringify({
      [s.peer.deviceId]: 'mutual',
    }));
    localStorage.setItem('aregoland_chats', JSON.stringify([{
      id: s.peer.deviceId,
      name: s.peer.displayName,
      avatarUrl: '',
      isGroup: false,
      lastMessage: 'Hallo',
      roomId: [s.peer.deviceId, s.me.deviceId].sort().join(':'),
      time: '10:00',
      sortKey: Date.now(),
      unreadCount: 0,
    }]));
  }, { ...seed, fsk }, 'child-chat');

  await page.goto('/');
  const verstanden = page.getByRole('button', { name: 'Verstanden' }).first();
  if (await verstanden.isVisible({ timeout: 3000 }).catch(() => false)) {
    await verstanden.click();
  }
  return seed;
}

/**
 * Loest die ECHTE Verwalter-Zustellung aus (derselbe Weg, den der Verwalter-Kanal
 * nimmt) und liefert deren Ergebnis zurueck. `applied:false` hiesse: der Wert kam
 * gar nicht an — dann pruefte alles danach nichts mehr, darum wird es zugesichert.
 */
async function deliverCallsSetting(page: Page, enabled: boolean): Promise<void> {
  const res = await page.evaluate(async (val: string) => {
    const { applyGuardianSetting } = await import('/src/app/lib/guardian-settings.ts');
    return applyGuardianSetting('calls', val);
  }, String(enabled));
  expect(res, `Verwalter-Zustellung 'calls'=${enabled} kam nicht an`).toMatchObject({ applied: true });
}

/** Oeffnet den Chat des geseeten Kontakts. Der Chat MUSS aufgehen — sonst ist der Test rot. */
async function openChat(page: Page, name: string): Promise<void> {
  await page.getByTestId('dashboard-tile-menschen').click({ timeout: BOOT_WAIT_MS });
  const chatItem = page.getByText(name).first();
  await expect(chatItem, `Chat „${name}" kam nicht hoch`).toBeVisible({ timeout: BOOT_WAIT_MS });
  await chatItem.click();
}

test.describe('Verwalter-Schalter „Anrufe" — Zustellung bis ans Gate', () => {
  test('Zustellung schaltet das Gate scharf und wieder auf', async ({ page }) => {
    await page.goto('/');

    const result = await page.evaluate(async () => {
      const { applyGuardianSetting } = await import('/src/app/lib/guardian-settings.ts');
      const { areChildCallsBlocked } = await import('/src/app/lib/child-lock.ts');

      const id = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
      id.is_child = true;
      localStorage.setItem('aregoland_identity', JSON.stringify(id));

      // Vor jeder Zustellung: nie zugestellt gilt als ERLAUBT (Server-Default 1).
      // Das ist die Kontrolle — ohne sie waere „gesperrt" auch dann gruen, wenn das
      // Gate einfach immer true lieferte.
      const vorher = areChildCallsBlocked();
      const aus = applyGuardianSetting('calls', 'false');
      const nachAus = areChildCallsBlocked();
      const an = applyGuardianSetting('calls', 'true');
      const nachAn = areChildCallsBlocked();
      // Muell-Payload darf nichts anfassen (der Zweig gibt NOT_APPLIED zurueck).
      const muell = applyGuardianSetting('calls', 'vielleicht');
      const nachMuell = areChildCallsBlocked();
      return { vorher, aus, nachAus, an, nachAn, muell, nachMuell };
    });

    expect(result.vorher, 'ohne Zustellung ist Anrufen erlaubt').toBe(false);
    expect(result.aus).toMatchObject({ applied: true, changed: true });
    expect(result.nachAus, 'nach „aus" muss das Gate sperren').toBe(true);
    expect(result.an).toMatchObject({ applied: true, changed: true });
    expect(result.nachAn, 'nach „an" muss das Gate wieder aufmachen').toBe(false);
    // Ein unbekannter Wert darf den Schalter nicht umlegen.
    expect(result.muell).toMatchObject({ applied: false });
    expect(result.nachMuell).toBe(false);
  });

  test('Der Schalter gilt nur fuer Kind-Konten', async ({ page }) => {
    await page.goto('/');

    const result = await page.evaluate(async () => {
      const { applyGuardianSetting } = await import('/src/app/lib/guardian-settings.ts');
      const { areChildCallsBlocked, loadChildCallsEnabled } = await import('/src/app/lib/child-lock.ts');
      // KEIN Kind-Flag — die frische Identitaet der App ist ein normales Konto.
      applyGuardianSetting('calls', 'false');
      return { blocked: areChildCallsBlocked(), roh: loadChildCallsEnabled() };
    });

    // Der Wert liegt da (die Zustellung schreibt ihn), aber das Gate greift nicht:
    // ein Erwachsener wird nie vom Verwalter-Schalter gesperrt. Die zweite Zeile ist
    // die Kontrolle — ohne sie waere „nicht gesperrt" auch gruen, wenn die
    // Zustellung gar nichts geschrieben haette.
    expect(result.roh, 'die Zustellung hat den Wert geschrieben').toBe(false);
    expect(result.blocked, 'Erwachsener darf trotz Zustellung anrufen').toBe(false);
  });

  test('Die Zustellung loescht die Nachbar-Felder nicht', async ({ page }) => {
    await page.goto('/');

    const result = await page.evaluate(async () => {
      const { applyGuardianSetting } = await import('/src/app/lib/guardian-settings.ts');
      const { saveVisibleSpaceIds, loadVisibleSpaceIds } = await import('/src/app/lib/calendar-proposals.ts');
      // Beide Seiten teilen sich `aregoland_child_settings`; child-lock.ts warnt
      // ausdruecklich, dass ein setItem mit dem ganzen Objekt die Felder der
      // anderen Seite loeschte. Genau das wird hier eingeklagt.
      saveVisibleSpaceIds(['haus-1', 'haus-2']);
      applyGuardianSetting('calls', 'false');
      const nachCalls = loadVisibleSpaceIds();
      saveVisibleSpaceIds(['haus-3']);
      const settings = JSON.parse(localStorage.getItem('aregoland_child_settings') ?? '{}');
      return { nachCalls, callsNachSpaces: settings.calls_enabled, spacesNachSpaces: settings.visibleSpaceIds };
    });

    expect(result.nachCalls, 'die Anruf-Zustellung hat die Haus-Liste geloescht').toEqual(['haus-1', 'haus-2']);
    expect(result.callsNachSpaces, 'die Haus-Liste hat den Anruf-Schalter geloescht').toBe(false);
    expect(result.spacesNachSpaces).toEqual(['haus-3']);
  });
});

test.describe('Verwalter-Schalter „Anrufe" — 1:1-Anruf in der laufenden App', () => {
  test('Kind mit gesperrten Anrufen kommt aus dem Chat nicht raus', async ({ page }) => {
    const seed = await seedChildWithChat(page);
    await deliverCallsSetting(page, false);
    await openChat(page, seed.peer.displayName);

    // Der Knopf ist DA und anklickbar — das Gate sitzt im Klick, nicht im Rendern
    // (1337: lieber ein Toast als ein stumm geschluckter Klick). Zugleich die
    // Kontrolle: ohne diese Zeile waere „kein Anruf" auch dann gruen, wenn der Chat
    // gar nicht aufgegangen waere.
    const anrufen = page.getByLabel('Sprachanruf starten');
    await expect(anrufen).toBeVisible();
    await expect(anrufen).toBeEnabled();

    await anrufen.click();

    await expect(page.getByText(BLOCKED_TOAST)).toBeVisible({ timeout: 5000 });
    // Und es ging wirklich kein Anruf raus: der Wähl-Schirm kommt nicht.
    await expect(page.getByText(DIALING_TEXT)).toHaveCount(0);
  });

  test('Kontrolle: mit erlaubten Anrufen geht der Anruf raus', async ({ page }) => {
    const seed = await seedChildWithChat(page);
    // Gleiche Lage, nur der Schalter steht auf AN — die Gegenprobe zum Test darueber.
    // Ohne sie belegte „Toast erschienen" nicht, dass er am Schalter haengt.
    await deliverCallsSetting(page, true);
    await openChat(page, seed.peer.displayName);

    await page.getByLabel('Sprachanruf starten').click();

    // Der Wähl-Schirm kommt hoch (ChatScreen setzt outgoingDialing sofort, noch vor
    // jedem P2P) — Beleg, dass derselbe Klick ohne Sperre wirklich einen Anruf startet.
    await expect(dialingLine(page)).toBeVisible({ timeout: 5000 });
    await expect(page.getByText(BLOCKED_TOAST)).toHaveCount(0);
  });

  // 987 (Aras-Grundsatz aus 921): Ab Altersfreigabe 12 ist das Kind eigenstaendig —
  // „Anrufen ganz abschalten" ist der Hebel, der am spuerbarsten ins Leben eingreift,
  // und ab 12 gehoert er dem Kind. Entscheidend ist der SELBE Ablauf wie im Test
  // darueber, nur eine Stufe hoeher: die Zustellung laeuft, aber sie wirkt nicht.
  // Das ist zugleich die Absicherung gegen die eingefrorene Sperre — ein mit 11
  // gesetztes „aus" darf ab 12 nicht stehen bleiben, weil es niemand mehr loesen
  // koennte (der Verwalter darf den Schalter ab 12 nicht mehr anfassen).
  test('Ab Altersfreigabe 12 sperrt der Verwalter-Schalter nicht mehr', async ({ page }) => {
    const seed = await seedChildWithChat(page, { fsk: 12 });
    await deliverCallsSetting(page, false);
    await openChat(page, seed.peer.displayName);

    await page.getByLabel('Sprachanruf starten').click();

    await expect(dialingLine(page)).toBeVisible({ timeout: 5000 });
    await expect(page.getByText(BLOCKED_TOAST)).toHaveCount(0);
  });
});
