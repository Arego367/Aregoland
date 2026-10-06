import { test, expect, type Page } from '@playwright/test';

/**
 * CallOverlay — die Anruf-Oberflaeche, ECHT geprueft.
 *
 * Vorgeschichte: Diese Datei pruefte ihr eigenes Handwerk. Drei der vier Tests
 * bauten das Overlay per `document.createElement` von Hand nach — sie setzten
 * `aria-label="Annehmen"` selbst und sicherten danach zu, dass
 * `querySelector('[aria-label="Annehmen"]')` es findet; sie setzten
 * `timer.textContent = '05:32'` und sicherten `'05:32'` zu. `CallOverlay.tsx` war
 * in keinem davon geladen. Belegt statt vermutet: mit der auf `return null`
 * ausgebauten Komponente liefen alle Tests weiter gruen — auch die aus
 * video-call-ui.spec.ts (deren einzige Zusicherung `expect(true).toBe(true)` war).
 * Beide Dateien standen im Deploy-Gate und deckten damit eine Luecke zu, statt sie
 * zu schliessen: die Anruf-UI war nirgends geprueft. Die Logik darunter ist es
 * sehr wohl (call-2ctx-e2e baut echte WebRTC-Verbindungen) — was der Nutzer beim
 * Anruf SIEHT, war es nicht.
 *
 * Nebenbefund, der zeigt wie weit der Nachbau weg war: fuer einen eingehenden
 * VIDEO-Anruf rendert das echte Overlay „Videoanruf annehmen", nicht „Annehmen".
 * Der Hand-Nachbau hatte hier immer „Annehmen" — und war trotzdem gruen.
 *
 * Jetzt laeuft jeder Test gegen die ECHTE Komponente (tests/harness/
 * call-overlay-harness.ts mountet sie mitsamt echtem i18n und echten Stilen) und
 * prueft Zusicherungen, die der Quelltext ausdruecklich gibt:
 *   - idle rendert nichts                              (CallOverlay.tsx: `if (callState === 'idle') return null`)
 *   - incoming zeigt Annehmen + Ablehnen, Klick meldet zurueck
 *   - dialing zeigt NUR Abbrechen                      (kein Stummschalten ohne eigenen Stream)
 *   - active zeigt Mikrofon + Auflegen, Timer laeuft
 *   - der Remote-Stream landet am <video>              (504g: Ton haengt an genau diesem Element)
 *   - jeder Knopf traegt ein aria-label und >= 44 px Touch-Ziel (EAA)
 *
 * Ohne Browser-Anmeldung und ohne WebRTC → schnell und deterministisch.
 *
 * Was hier NICHT geprueft ist: die Verdrahtung ChatScreen → CallOverlay (der
 * CallOrchestrator liegt in einem useRef und ist von aussen nur ueber einen
 * React-Fiber-Griff erreichbar, der bei jedem Umbau braeche). Geprueft ist der
 * Vertrag der Komponente: Zustand rein, Oberflaeche raus.
 */

/** Leere Seite auf dem Vite-Origin: die App bootet nicht (ihr DOM wuerde die
 *  Messung stoeren), aber die Modul-Importe gehen an den echten Dev-Server.
 *  Gleiches Muster wie call-2ctx-e2e.spec.ts. */
const BLANK = '/e2e-call-overlay-blank';

/**
 * React-Refresh-Vorspann, den @vitejs/plugin-react sonst in die index.html
 * einhaengt. Ohne ihn bricht der erste JSX-Import mit „can't detect preamble" —
 * die leere Seite bekommt ihn nicht von allein. Wortlaut aus der Vite-Doku.
 */
const REACT_PREAMBLE = `
  <script type="module">
    import RefreshRuntime from "/@react-refresh"
    RefreshRuntime.injectIntoGlobalHook(window)
    window.$RefreshReg$ = () => {}
    window.$RefreshSig$ = () => (type) => type
    window.__vite_plugin_react_preamble_installed__ = true
  </script>
`;

/** EAA-Minimum fuer Touch-Ziele (WCAG 2.5.5). Die Leiste liegt mit `icon-lg`
 *  (56 px, Button 0.1.7) deutlich darueber; gemessen wird trotzdem gegen das
 *  Minimum — der Test soll halten, egal welche Groesse die Leiste traegt. */
const MIN_TOUCH_PX = 44;

async function openHarness(page: Page): Promise<void> {
  await page.route(`**${BLANK}`, (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html><head>${REACT_PREAMBLE}</head><body></body></html>`,
    }),
  );
  await page.goto(BLANK);
  await page.evaluate(() => import('/tests/harness/call-overlay-harness.ts'));
}

type MountProps = {
  callState: string;
  callType: string;
  contactName?: string;
  cameraUnavailable?: boolean;
  withLocalStream?: boolean;
  withRemoteStream?: boolean;
  withAddParticipant?: boolean;
  language?: string;
};

async function mount(page: Page, props: MountProps): Promise<void> {
  await page.evaluate((p) => window.__overlayProbe!.mount(p as any), props);
}

/** Rueckrufe, die das echte Overlay ausgeloest hat. */
function events(page: Page): Promise<string[]> {
  return page.evaluate(() => window.__overlayProbe!.events());
}

const overlay = (page: Page) => page.locator('#call-overlay-host');

test.describe('CallOverlay — echte Komponente', () => {
  test.beforeEach(async ({ page }) => {
    await openHarness(page);
  });

  test('idle rendert nichts', async ({ page }) => {
    // Kontrolle zuerst: ein Zustand, der sichtbar rendert. Ohne sie waere
    // „idle zeigt nichts" auch dann gruen, wenn der Harness gar nichts mountet —
    // der Test koennte nicht mehr durchfallen.
    await mount(page, { callState: 'incoming', callType: 'audio' });
    await expect(overlay(page).getByRole('button')).not.toHaveCount(0);

    await mount(page, { callState: 'idle', callType: 'audio' });
    await expect(overlay(page)).toBeEmpty();
  });

  test('idle-Zustand des CallManager ist der Ausgangspunkt', async ({ page }) => {
    // Die Gegenprobe auf der Logik-Seite: der echte CallManager startet in 'idle',
    // und genau dafuer rendert das Overlay oben nichts.
    const state = await page.evaluate(async () => {
      const { CallManager } = await import('/src/app/lib/call-manager.ts');
      const cm = new CallManager();
      const s = cm.getState();
      cm.destroy();
      return s;
    });

    expect(state).toBe('idle');
  });

  test('Beschriftungen kommen aus i18n, nicht aus der Komponente', async ({ page }) => {
    // Kontroll-Test gegen genau den Fehler, an dem die alte Fassung starb: sie
    // hatte „Annehmen"/„Auflegen" fest eingebaut und war deshalb blind dafuer,
    // woher die Texte kommen. Ein umbenannter i18n-Schluessel braeche die App —
    // hier faellt er auf.
    await mount(page, { callState: 'incoming', callType: 'audio', language: 'de' });
    await expect(overlay(page).getByLabel('Annehmen')).toBeVisible();

    await mount(page, { callState: 'incoming', callType: 'audio', language: 'en' });
    await expect(overlay(page).getByLabel('Accept')).toBeVisible();
    // Und der deutsche Text ist WEG — sonst waere die Zeile darueber auch dann
    // gruen, wenn die Komponente einfach beide Sprachen zeigte.
    await expect(overlay(page).getByLabel('Annehmen')).toHaveCount(0);
    // Kein Zuruecksetzen noetig: jeder Test bekommt einen frischen Seiten-Kontext,
    // die Sprache lebt nur in dessen Modul-Instanz.
  });

  test('Eingehender Audio-Anruf zeigt Annehmen und Ablehnen', async ({ page }) => {
    await mount(page, { callState: 'incoming', callType: 'audio', contactName: 'Max Mustermann' });

    await expect(overlay(page).getByLabel('Annehmen')).toBeVisible();
    await expect(overlay(page).getByLabel('Ablehnen')).toBeVisible();
    await expect(overlay(page).getByText('Max Mustermann')).toBeVisible();
    await expect(overlay(page).getByText('Eingehender Anruf')).toBeVisible();
  });

  test('Eingehender Video-Anruf beschriftet Annehmen als Videoanruf', async ({ page }) => {
    await mount(page, { callState: 'incoming', callType: 'video' });

    // callType steuert das Label (CallOverlay.tsx: acceptVideo vs. accept).
    await expect(overlay(page).getByLabel('Videoanruf annehmen')).toBeVisible();
    await expect(overlay(page).getByLabel('Ablehnen')).toBeVisible();
    await expect(overlay(page).getByText('Eingehender Videoanruf')).toBeVisible();
  });

  test('Klick auf Annehmen meldet zurueck', async ({ page }) => {
    await mount(page, { callState: 'incoming', callType: 'audio' });

    expect(await events(page)).toEqual([]);
    await overlay(page).getByLabel('Annehmen').click();
    expect(await events(page)).toEqual(['accept']);
  });

  test('Klick auf Ablehnen meldet zurueck', async ({ page }) => {
    await mount(page, { callState: 'incoming', callType: 'audio' });

    await overlay(page).getByLabel('Ablehnen').click();
    expect(await events(page)).toEqual(['reject']);
  });

  test('Ausgehender Anruf im Aufbau zeigt NUR Abbrechen', async ({ page }) => {
    await mount(page, { callState: 'dialing', callType: 'audio' });

    await expect(overlay(page).getByLabel('Abbrechen')).toBeVisible();
    await expect(overlay(page).getByText('Sichere Verbindung wird erstellt …')).toBeVisible();
    // Der Quelltext begruendet das ausdruecklich: „Stummschalten/Kamera ergeben
    // ohne eigenen Stream noch keinen Sinn." Genau ein Knopf, sonst nichts.
    await expect(overlay(page).getByRole('button')).toHaveCount(1);

    await overlay(page).getByLabel('Abbrechen').click();
    expect(await events(page)).toEqual(['hangup']);
  });

  test('Aktiver Audio-Anruf zeigt Mikrofon und Auflegen, Timer laeuft', async ({ page }) => {
    await mount(page, { callState: 'active', callType: 'audio', withLocalStream: true });

    await expect(overlay(page).getByLabel('Mikrofon aus')).toBeVisible();
    await expect(overlay(page).getByLabel('Auflegen')).toBeVisible();
    // Audio-Anruf: kein Kamera-Knopf (CallOverlay zeigt ihn nur bei callType video).
    await expect(overlay(page).getByLabel('Kamera aus')).toHaveCount(0);

    // Der Timer startet bei 00:00 und zaehlt jede Sekunde hoch. Die alte Fassung
    // schrieb '05:32' selbst hin und sicherte '05:32' zu; hier zaehlt die echte
    // Komponente.
    await expect(overlay(page).getByText('00:00')).toBeVisible();
    await expect(overlay(page).getByText('00:02')).toBeVisible({ timeout: 5000 });
  });

  test('Stummschalten schaltet die Mikrofon-Spur ab und beschriftet um', async ({ page }) => {
    await mount(page, { callState: 'active', callType: 'audio', withLocalStream: true });

    const micEnabled = () => page.evaluate(() => window.__overlayProbe!.localAudioEnabled());

    // Ausgangslage — belegt zugleich, dass ueberhaupt eine Mikrofon-Spur da ist.
    // Ohne diese Zeile waere „aus" nach dem Klick auch bei fehlendem Stream gruen.
    expect(await micEnabled()).toBe(true);

    await overlay(page).getByLabel('Mikrofon aus').click();

    // Nicht nur die Aufschrift: die ECHTE Audio-Spur muss aus sein (toggleMute
    // setzt `audio.enabled`). Daran haengt, ob die Gegenseite wirklich nichts
    // mehr hoert — ein reiner Label-Wechsel waere der Bug, nicht der Beleg.
    await expect(overlay(page).getByLabel('Mikrofon an')).toBeVisible();
    expect(await micEnabled()).toBe(false);

    // Und wieder an.
    await overlay(page).getByLabel('Mikrofon an').click();
    await expect(overlay(page).getByLabel('Mikrofon aus')).toBeVisible();
    expect(await micEnabled()).toBe(true);
  });

  test('Klick auf Auflegen meldet zurueck', async ({ page }) => {
    await mount(page, { callState: 'active', callType: 'audio', withLocalStream: true });

    await overlay(page).getByLabel('Auflegen').click();
    expect(await events(page)).toEqual(['hangup']);
  });

  test('Aktiver Video-Anruf bindet den Remote-Stream ans <video>', async ({ page }) => {
    await mount(page, {
      callState: 'active',
      callType: 'video',
      withLocalStream: true,
      withRemoteStream: true,
    });

    // 504g: Bild UND Ton haengen an genau diesem einen <video>. Die Bindung ist
    // der Kern — bricht sie, sieht und hoert der Nutzer die Gegenseite nicht.
    // Identitaets-Vergleich gegen den uebergebenen Stream, nicht „irgendein Stream".
    await expect
      .poll(() => page.evaluate(() => window.__overlayProbe!.remoteStreamBound()), {
        timeout: 5000,
      })
      .toBe(true);

    // 504m: erst wenn wirklich ein Bild dekodiert wird (videoWidth > 0), schaltet
    // die Anzeige auf Vollbild.
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              document.querySelector<HTMLVideoElement>('#call-overlay-host video')?.videoWidth ?? 0,
          ),
        { timeout: 10_000 },
      )
      .toBeGreaterThan(0);
  });

  test('Ohne Kamera zeigt der Video-Anruf den Hinweis statt des PiP-Bildes', async ({ page }) => {
    await mount(page, {
      callState: 'active',
      callType: 'video',
      withLocalStream: true,
      cameraUnavailable: true,
    });

    await expect(overlay(page).getByText('Keine Kamera')).toBeVisible();
    // Ohne Kamera gibt es nichts umzuschalten — der Kamera-Knopf faellt weg.
    await expect(overlay(page).getByLabel('Kamera aus')).toHaveCount(0);
    await expect(overlay(page).getByLabel('Auflegen')).toBeVisible();
  });

  /**
   * Zustaende mit STABILER Steuerleiste, je mit der Zahl der Knoepfe, die dort
   * stehen muessen. Bewusst NICHT active+video: dort blendet die Leiste nach 3 s
   * aus (`setControlsVisible(false)`), und ein Messen im Rennen gegen diese Frist
   * waere unter Last falsch rot — das Gate blockiert dann einen gesunden Deploy.
   * Der Ausblend-Weg hat seinen eigenen Test unten.
   *
   * Die Auswahl deckt beide Knopf-Bauteile ab: den `CallControlButton` der
   * Leiste und den Annehmen-Knopf — beide sind `Button` (0.1.7) in der Groesse
   * `icon-lg` (56 px), keiner malt sich seine Groesse mehr selbst.
   */
  const STABLE_STATES: { name: string; props: MountProps; minButtons: number }[] = [
    { name: 'eingehender Video-Anruf', props: { callState: 'incoming', callType: 'video' }, minButtons: 2 },
    { name: 'Aufbau', props: { callState: 'dialing', callType: 'audio' }, minButtons: 1 },
    {
      name: 'aktiver Audio-Anruf',
      props: { callState: 'active', callType: 'audio', withLocalStream: true, withAddParticipant: true },
      minButtons: 3,
    },
  ];

  for (const { name, props, minButtons } of STABLE_STATES) {
    test(`Knoepfe im Zustand „${name}": aria-label und Touch-Ziel ab 44 px`, async ({ page }) => {
      await mount(page, props);

      const buttons = await page.evaluate((min) => {
        const found = Array.from(
          document.querySelectorAll<HTMLElement>('#call-overlay-host button'),
        ).map((b) => {
          const r = b.getBoundingClientRect();
          return {
            label: b.getAttribute('aria-label') || (b.textContent || '').trim(),
            w: Math.round(r.width),
            h: Math.round(r.height),
          };
        });
        return {
          count: found.length,
          unlabelled: found.filter((b) => !b.label).map((b) => `${b.w}x${b.h}`),
          tooSmall: found
            .filter((b) => b.w < min || b.h < min)
            .map((b) => `${b.label} ${b.w}x${b.h}`),
        };
      }, MIN_TOUCH_PX);

      // Kontrolle: ohne Untergrenze waeren „alle beschriftet" und „alle gross
      // genug" auf einem leeren Container trivial erfuellt — der Test koennte
      // nicht mehr durchfallen.
      expect(buttons.count, 'Overlay kam nicht hoch — zu wenige Knoepfe').toBeGreaterThanOrEqual(
        minButtons,
      );
      expect(buttons.unlabelled, 'Knoepfe ohne aria-label').toEqual([]);
      expect(buttons.tooSmall, `Touch-Ziele unter ${MIN_TOUCH_PX} px`).toEqual([]);
    });
  }

  test('Im aktiven Video-Anruf blendet die Steuerleiste aus und kommt per Tipp zurueck', async ({
    page,
  }) => {
    await mount(page, {
      callState: 'active',
      callType: 'video',
      withLocalStream: true,
      withRemoteStream: true,
    });

    // Erst da (Kontrolle: sonst waere „ausgeblendet" von Anfang an erfuellt und
    // der Test belegte nichts).
    await expect(overlay(page).getByLabel('Auflegen')).toBeVisible();

    // Nach 3 s ohne Zutun weg. Die Richtung ist last-fest: laenger warten macht
    // sie nur sicherer weg, nie faelschlich da.
    await expect(overlay(page).getByLabel('Auflegen')).toBeHidden({ timeout: 10_000 });

    // Tipp auf die Flaeche holt sie zurueck (handleScreenTap → resetHideTimer).
    // Per Maus-Koordinate statt per Locator: der Host-`div` selbst hat keine
    // Ausdehnung (sein einziges Kind ist `fixed inset-0`, also aus dem Fluss) —
    // Playwright haelt ihn deshalb fuer unsichtbar und klickt ihn nie an. Das
    // Overlay liegt fix ueber dem ganzen Fenster; oben links trifft es sicher,
    // ohne die untere Steuerleiste (stoppt die Weitergabe) oder das PiP.
    await page.mouse.click(200, 120);
    await expect(overlay(page).getByLabel('Auflegen')).toBeVisible({ timeout: 5000 });
  });

  test('Die ausblendende Steuerleiste zeigt die Gesprächs-Knöpfe, nicht die Klingel-Knöpfe', async ({
    page,
  }) => {
    // 2958im (4:P43): B accepts an incoming video call. ~3 s later the bar
    // auto-hides — and during its fade-out it showed „Ablehnen" / „Videoanruf
    // annehmen" and the top line „00:00 · Kein Bild …" from the moment the
    // overlay (or the top bar) first appeared.
    await mount(page, {
      callState: 'incoming',
      callType: 'video',
      withLocalStream: true,
      withRemoteStream: true,
    });
    await expect(overlay(page).getByLabel('Videoanruf annehmen')).toBeVisible();
    await page.evaluate(() => window.__overlayProbe!.setCallState('active'));
    await expect(overlay(page).getByLabel('Auflegen')).toBeVisible();

    // Sample every frame until the bar is gone (auto-hide after 3 s + 200 ms fade).
    const samples = await page.evaluate(
      () =>
        new Promise<{ ringing: number; hangup: number; topLines: string[] }>((resolve) => {
          const host = document.getElementById('call-overlay-host')!;
          let ringing = 0;
          let hangup = 0;
          const topLines = new Set<string>();
          const start = performance.now();
          const tick = () => {
            if (host.querySelector('[aria-label="Ablehnen"], [aria-label="Videoanruf annehmen"]')) ringing += 1;
            if (host.querySelector('[aria-label="Auflegen"]')) hangup += 1;
            const top = host.querySelector('.absolute.top-0.inset-x-0');
            // Only after the clock passed 00:01 — then „00:00" is stale.
            if (top && performance.now() - start > 1500) topLines.add((top.textContent ?? '').trim());
            const gone = performance.now() - start > 2500 && !host.querySelector('[aria-label="Auflegen"]');
            if (gone || performance.now() - start > 8000) resolve({ ringing, hangup, topLines: [...topLines] });
            else requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        }),
    );
    expect(samples.hangup, 'bar never seen in the call').toBeGreaterThan(0);
    expect(samples.ringing, 'ringing buttons rendered while the bar hid').toBe(0);
    // The fading top line carries the running time, not the 00:00 from when it appeared.
    expect(samples.topLines.length, 'top line never sampled').toBeGreaterThan(0);
    expect(samples.topLines.filter((line) => line.startsWith('00:00'))).toEqual([]);
  });
});
