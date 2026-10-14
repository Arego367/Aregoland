import { test, expect } from '@playwright/test';
import { seedFreshDevice } from './seed-device';

/**
 * Call Edge Cases
 *
 * - Ring-Timeout (30s) beendet Anruf automatisch
 * - Verbindungsverlust (PC disconnected/failed) → cleanup
 * - Hangup-Signal empfangen → cleanup
 * - Anruf-Knoepfe im Chat-Kopf: da bei 1:1, weg bei Gruppe
 *
 * 784 — drei Tests sind hier RAUSGEFLOGEN, weil sie nichts geprueft haben. Sie
 * bauten sich ein Objekt-Literal und sicherten danach zu, dass es die Form hat,
 * die sie ihm eben gegeben hatten:
 *   - „calls_enabled … sind in Identity-Typ definiert" prueft `'calls_enabled' in
 *     identity` auf einem im Test geschriebenen Literal → prueft den `in`-Operator.
 *   - „calls_enabled Default ist true" prueft `({}).calls_enabled ?? true` →
 *     prueft den `??`-Operator.
 *   - „CallSignal Typen sind korrekt strukturiert" prueft ein selbst getipptes
 *     Signal-Array gegen sich selbst.
 * Keiner importierte App-Code; alle drei blieben gruen, egal was die App tut. Was
 * sie dem Namen nach behaupteten (Typ-Struktur), klagt seit 775 der Typcheck in
 * Phase 0 des Gates wirklich ein — dafuer braucht es keinen Browser-Test.
 *
 * ACHTUNG, echte Luecke dahinter: mit ihnen faellt die letzte Nennung von
 * calls_enabled / max_call_participants aus tests/. Die Kinderschutz-Regeln zum
 * Anruf (App.tsx: `settings.calls_enabled === false` blockt; SpacesScreen:
 * max_call_participants) haben damit KEINEN Test — sie hatten vorher auch keinen,
 * nur einen, der so aussah. Eigener Schritt am Deckblatt 784.
 */

async function setupApp(page: any) {
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.setItem('aregoland_identity', JSON.stringify({
      deviceId: 'AC-TEST-EDGE-001',
      displayName: 'Edge Tester',
      publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'test', y: 'test' },
      privateKeyJwk: { kty: 'EC', crv: 'P-256', x: 'test', y: 'test', d: 'test' },
      createdAt: new Date().toISOString(),
    }));
  });
  await page.reload();
  await page.waitForTimeout(1000);
}

// Leichte Logik-/Struktur-Tests (keine echten WebRTC-Verbindungen), die im Kern-
// Ablauf-Gate aber in einem Worker NEBEN den echten Anruf-Tests laufen (workers: 2).
// Unter CPU-Stau kann der Setup (goto + reload + Vite-Kompilierung des dyn. Imports)
// das globale 30-s-Test-Timeout reissen — dann faellt der Test rein last-bedingt
// durch, auf dem CI-Runner vereinzelt durch alle Retries (Fehler #38/#39). Groesserer
// Rahmen gibt Luft; ein ECHTER Bruch faellt weiter an der Assertion durch, nicht am
// Timeout.
test.describe.configure({ timeout: 90_000 });

/**
 * Wartezeit fuer alles, was auf den fertigen App-Start wartet (Kachel-Raster da,
 * Chat-Liste da). Bewusst NICHT die 10 s, die hier vorher standen.
 *
 * Fehler #68 lief genau daran auf: der Rahmen oben wurde fuer #38/#39 auf 90 s
 * geoeffnet, die Warte-Zeiten INNEN blieben aber bei 10 s. Eine solche Zahl
 * waechst nicht mit — sie ist die erste, die reisst, sobald der Bau-Server
 * langsamer ist als beim Aufschreiben. So fiel „Gruppen-Chat hat keine
 * Anruf-Knoepfe" durch alle drei Versuche, obwohl an der App nichts kaputt war:
 * die Kachel war zum Ablauf der 10 s schlicht noch nicht gerendert (Playwright
 * kam ueber „waiting for getByTestId(...)" nicht hinaus).
 *
 * Gemessen: vom `goto` bis zur sichtbaren Kachel ~1,1 s auf einer ruhigen
 * 8-Kern-Maschine, ~4,0 s bei dreifacher Ueberlast. Der Bau-Server hat 2 Kerne
 * und 3 GB, faehrt das Gate mit 2 Arbeitern neben den echten WebRTC-Tests und
 * lagert dabei auf die Platte aus — dort ist ein Vielfaches davon normal.
 * 30 s decken das mit Reserve ab und bleiben klar unter dem 90-s-Rahmen: ein
 * ECHTER Bruch (Kachel weg, Chat kommt nicht) faellt weiter mit seiner eigenen
 * Meldung durch, nur eben 20 s spaeter.
 */
const BOOT_WAIT_MS = 30_000;

test.describe('Ring-Timeout', () => {

  test('RING_TIMEOUT_MS ist 30 Sekunden', async ({ page }) => {
    await setupApp(page);

    const result = await page.evaluate(async () => {
      // RING_TIMEOUT_MS wird aus call-manager exportiert
      const mod = await import('/src/app/lib/call-manager.ts');
      return { ringTimeout: mod.RING_TIMEOUT_MS };
    });

    expect(result.ringTimeout).toBe(30_000);
  });

  test('Ring-Timeout sendet hangup und wechselt zu idle (kurzer Timeout-Test)', async ({ page, context }) => {
    await context.grantPermissions(['camera', 'microphone']);
    await setupApp(page);

    // Wir testen die Cleanup-Logik direkt — den echten 30s Timeout
    // koennen wir im E2E nicht abwarten, aber wir verifizieren dass
    // ein empfangenes hangup-Signal korrekt aufgeraeumt wird
    const result = await page.evaluate(async () => {
      const { CallManager } = await import('/src/app/lib/call-manager.ts');
      const cm = new CallManager();
      const states: string[] = [];
      cm.onStateChange((s) => states.push(s));

      const mockSend = async () => true;
      await cm.startCall('audio', mockSend);

      // Hangup-Signal simulieren (wie nach Timeout)
      await cm.handleSignal({
        _t: 'call', action: 'hangup', callType: 'audio',
      });

      cm.destroy();
      return { states, finalState: cm.getState() };
    });

    expect(result.states).toContain('ringing');
    expect(result.states).toContain('ended');
    expect(result.finalState).toBe('idle');
  });
});

test.describe('Verbindungsverlust Edge Cases', () => {

  test('PC connectionState failed loest cleanup aus', async ({ page, context }) => {
    await context.grantPermissions(['camera', 'microphone']);
    await setupApp(page);

    const result = await page.evaluate(async () => {
      const { CallManager } = await import('/src/app/lib/call-manager.ts');
      const cm = new CallManager();
      const states: string[] = [];
      cm.onStateChange((s) => states.push(s));

      // Offer empfangen + annehmen
      const pc = new RTCPeerConnection();
      pc.addTransceiver('audio');
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      pc.close();

      const mockSend = async () => true;
      await cm.handleSignal({
        _t: 'call', action: 'offer', callType: 'audio', sdp: offer.sdp!,
      }, mockSend);
      await cm.acceptCall();

      // Hangup simuliert Verbindungsverlust
      cm.hangup();

      const finalState = cm.getState();
      const localStream = cm.getLocalStream();
      const remoteStream = cm.getRemoteStream();
      cm.destroy();
      return { states, finalState, localStream, remoteStream };
    });

    expect(result.finalState).toBe('idle');
    expect(result.localStream).toBeNull();
    expect(result.remoteStream).toBeNull();
  });

  test('destroy raeumt alles auf', async ({ page, context }) => {
    await context.grantPermissions(['camera', 'microphone']);
    await setupApp(page);

    const result = await page.evaluate(async () => {
      const { CallManager } = await import('/src/app/lib/call-manager.ts');
      const cm = new CallManager();

      const mockSend = async () => true;
      await cm.startCall('video', mockSend);

      cm.destroy();
      return {
        state: cm.getState(),
        localStream: cm.getLocalStream(),
        remoteStream: cm.getRemoteStream(),
      };
    });

    expect(result.state).toBe('idle');
    expect(result.localStream).toBeNull();
    expect(result.remoteStream).toBeNull();
  });
});

test.describe('Call-Button Zustand im ChatScreen', () => {

  /**
   * Setzt eine Identitaet mit einem beidseitig bestaetigten Kontakt auf und
   * oeffnet dessen Chat. Wirft, wenn der Chat nicht aufgeht — genau daran lag der
   * alte Test: er hing an `if (await chatItem.isVisible())` und lief bei
   * ausbleibendem Chat mit null Zusicherungen durch.
   *
   * Zwei Fallen, in die die alte Fassung lief:
   *  - Die Geraete-ID muss zum Schluessel passen. Eine frei erfundene
   *    (`AC-TEST-CHATBTN-001`) haelt der App-Bootstrap fuers Seed fuer ungueltig
   *    und legt still eine frische Identitaet an → Onboarding statt Chat-Liste.
   *    Darum die ECHTE Ableitung der App nutzen (deriveDeviceIdFromJwk) statt sie
   *    hier nachzubauen.
   *  - Der Kontakt-Status liegt unter `aregoland_contact_status` (Einzahl,
   *    chats.ts STATUS_KEY). Die alte Fassung schrieb `…_statuses` — einen
   *    Schluessel, den die App nie liest.
   */
  async function openChatWithContact(page: any) {
    // Erst den Origin herstellen, damit die App-Module importierbar sind.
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
      return { me: await makeAccount('Button Tester'), peer: await makeAccount('Call Partner') };
    });

    // Seed VOR dem naechsten Laden setzen — sonst legt der App-Bootstrap eine
    // eigene Identitaet an, bevor er ihn sieht. Einmal, wie auf einem frischen
    // Geraet: der Geraete-Tresor glaubt nach dem ersten Start keinen Klartext
    // mehr (tests/seed-device.ts, Card 0.88).
    await seedFreshDevice(page, (s: any) => {
      localStorage.setItem('aregoland_identity', JSON.stringify(s.me));
      localStorage.setItem('aregoland_fsk', JSON.stringify({
        level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'self',
      }));
      localStorage.setItem('aregoland_contacts', JSON.stringify([{
        deviceId: s.peer.deviceId,
        displayName: s.peer.displayName,
        publicKeyJwk: s.peer.publicKeyJwk,
        addedAt: new Date().toISOString(),
      }]));
      localStorage.setItem('aregoland_contact_status', JSON.stringify({
        [s.peer.deviceId]: 'mutual',
      }));
      localStorage.setItem('aregoland_chats', JSON.stringify([
        {
          id: s.peer.deviceId,
          name: s.peer.displayName,
          avatarUrl: '',
          isGroup: false,
          lastMessage: 'Hi',
          roomId: [s.peer.deviceId, s.me.deviceId].sort().join(':'),
          time: '10:00',
          sortKey: Date.now(),
          unreadCount: 0,
        },
        // Gruppen-Chat gleich mitsaen statt spaeter umzuschreiben: addInitScript
        // laeuft bei JEDER Navigation und wuerde eine nachtraegliche Aenderung
        // wieder ueberbuegeln.
        {
          id: 'group-test-1',
          name: 'Test Gruppe',
          avatarUrl: '',
          isGroup: true,
          lastMessage: 'Hallo zusammen',
          roomId: 'group-test-1',
          time: '10:01',
          sortKey: Date.now() - 1000,
          unreadCount: 0,
        },
      ]));
    }, seed, 'chat-contact');

    await page.goto('/');

    const verstanden = page.getByRole('button', { name: 'Verstanden' }).first();
    if (await verstanden.isVisible({ timeout: 3000 }).catch(() => false)) {
      await verstanden.click();
    }

    // 1:1-Chats liegen unter der „Menschen"-Kachel (eigene Chat-Kachel gibt es
    // nicht mehr). Kein stilles catch: kommt die Kachel nicht, ist der Test rot.
    //
    // Die Wartezeit ist mit Absicht gross, siehe BOOT_WAIT_MS.
    await page.getByTestId('dashboard-tile-menschen').click({ timeout: BOOT_WAIT_MS });

    return seed;
  }

  /**
   * Oeffnet einen der geseeten Chats aus der Menschen-Liste. Der Chat MUSS
   * aufgehen — diese Zusicherung ist die Kontrolle jedes Tests hier unten: ohne
   * sie waere „Knopf nicht gefunden" auf einer leeren Seite trivial erfuellt, und
   * genau so lief der Vorgaenger gruen durch.
   */
  async function openChat(page: any, name: string) {
    const chatItem = page.getByText(name).first();
    await expect(chatItem, `Chat „${name}" kam nicht hoch`).toBeVisible({ timeout: BOOT_WAIT_MS });
    await chatItem.click();
  }

  test('Call-Buttons existieren in ChatScreen', async ({ page }) => {
    await openChatWithContact(page);
    await openChat(page, 'Call Partner');

    // Die ECHTEN Anruf-Knoepfe aus dem Chat-Kopf (AppHeader `callActions` →
    // aria-label aus chat.callVideo / chat.callAudio). Der Vorgaenger zaehlte
    // stattdessen `button[disabled]` app-weit und sicherte `>= 0` zu — das ist bei
    // einem Zaehler immer wahr, der Test konnte nicht durchfallen.
    //
    // Der Kommentar dort („Sie sind disabled weil kein P2P connected") war
    // ausserdem ueberholt: seit 1337 sind die Knoepfe NICHT mehr disabled —
    // startCall wirft einen Toast, statt den Klick stumm zu schlucken. Ein
    // „scharfgestelltes" toBeGreaterThan(0) haette also eine Annahme
    // festgeschrieben, die der Code laengst aufgegeben hat.
    await expect(page.getByLabel('Sprachanruf starten')).toBeVisible();
    await expect(page.getByLabel('Videoanruf starten')).toBeVisible();

    // Anklickbar, nicht ausgegraut — das ist die Zusicherung aus 1337.
    await expect(page.getByLabel('Sprachanruf starten')).toBeEnabled();
    await expect(page.getByLabel('Videoanruf starten')).toBeEnabled();
  });

  test('Gruppen-Chat hat keine Anruf-Knoepfe', async ({ page }) => {
    // Gegenprobe zum Test darueber: sie belegt, dass die Knoepfe wirklich am
    // Chat-Typ haengen und nicht einfach immer da sind (1188: Gruppen-Chat hat
    // vorerst keinen Anruf-Knopf, Multi-Party-Audio folgt in eigener Welle).
    // Ohne sie koennte „Knopf ist sichtbar" auch von irgendwo sonst kommen.
    //
    // Der Weg fuehrt ueber den KREIS, nicht ueber Menschen: dort stehen seit
    // 1039h nur noch direkte Kontakte (Aras 1039e). Gruppen-Zeile antippen
    // (eigenes Fenster, 3110) → „Chat oeffnen". Faellt der Kreis-Weg weg, ist dieser Test rot — genau
    // richtig, dann waere der Gruppen-Chat naemlich gar nicht mehr erreichbar.
    await openChatWithContact(page);
    // Zurueck auf die Startseite ueber den Kopf-Knopf: die Navigation ist
    // App-Zustand, kein URL-Wechsel — `goBack()` traefe daneben, und ein Reload
    // stellt den zuletzt offenen Schirm wieder her (landet also wieder hier).
    await page.getByRole('button', { name: 'Zurück' }).first().click();
    await page.getByTestId('dashboard-tile-kreis').click({ timeout: BOOT_WAIT_MS });
    const groupCard = page.getByText('Test Gruppe').first();
    await expect(groupCard, 'Gruppen-Karte kam im Kreis nicht hoch').toBeVisible({ timeout: BOOT_WAIT_MS });
    await groupCard.click();
    await page.getByRole('button', { name: 'Chat öffnen' }).first().click();

    await expect(page.getByLabel('Sprachanruf starten')).toHaveCount(0);
    await expect(page.getByLabel('Videoanruf starten')).toHaveCount(0);
  });
});
