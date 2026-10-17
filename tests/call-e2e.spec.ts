import { test, expect, type Route } from '@playwright/test';

/**
 * End-to-End Anruf-Test (Aufgabe 440 — "Schritt 1": Sicherheitsnetz)
 *
 * Spielt einen GANZEN Anruf zwischen zwei echten CallManager-Instanzen durch.
 * Beide laufen in derselben Seite, sind aber NICHT gemockt: jeder hat einen echten
 * RTCPeerConnection, echte Media (Fake-Geräte) und tauscht Offer/Answer/ICE/Hangup
 * über genau den Signal-Pfad aus, den auch die App nutzt (CallSignal über die
 * send-Funktion → handleSignal der Gegenseite). Die WebRTC-Verbindung kommt per
 * Loopback wirklich zustande (connectionState → connected).
 *
 * Deckt die Fehlerfälle ab, an denen das Telefonieren wiederholt gebrochen ist:
 *   - voller Lebenszyklus (anrufen → klingeln → annehmen → aktiv → auflegen)
 *   - Anrufer legt auf, BEVOR der Angerufene rangeht  → Angerufener muss zurück auf idle
 *   - Angerufener lehnt ab                            → Anrufer muss zurück auf idle
 *   - Signal fällt in eine Lücke (send liefert kurz false) → Warteschlange holt es nach
 *   - Annehmen dauert länger als das Offer-Wiederhol-Intervall (2 s) → die beim
 *     Angerufenen eintreffenden Offer-Doppelgänger (dieser Transport hat, wie die
 *     App direkt nach einem Kaltstart, KEINE Nonce-Dedup) dürfen den eigenen Anruf
 *     nicht per Busy-Hangup abschießen
 *
 * Was dieser Test NICHT prüfen kann (braucht ein echtes Handy → Tester/Aras):
 *   - wie der Klingelton KLINGT (Alarm vs. normaler Telefon-Klang)
 *   - der echte Sperrbildschirm
 */

type Scenario = 'full' | 'slow-accept' | 'hangup-before-answer' | 'hangup-during-setup' | 'double-offer-during-setup' | 'reject' | 'flaky-send';

type Result = {
  callerStates: string[];
  calleeStates: string[];
  callerFinal: string;
  calleeFinal: string;
  callerGotRemote: boolean;
  calleeGotRemote: boolean;
  // Nur 'hangup-during-setup': Zustand des Angerufenen NACH dem Abbruch, gemessen
  // bevor destroy() im finally ohnehin alles abräumt (calleeFinal wäre danach
  // nichtssagend). `HasPc` = hängt noch eine Verbindung am Manager?
  // `WindowWasOpen` = stand das Aufbau-Fenster beim Auflegen überhaupt offen (sonst
  // prüft der Test nichts).
  calleeHasPcAfterAbort: boolean;
  calleeStateAfterAbort: string;
  calleeWindowWasOpen: boolean;
  // Verwaiste Verbindungen: erzeugt, nie geschlossen, von keinem Manager mehr
  // gehalten — genau die halten draußen eine TURN-Allokation offen. Muss 0 sein.
  orphanPcs: number;
  // Nur 'double-offer-during-setup': hält der Angerufene am Ende noch die Verbindung
  // des ZWEITEN Offers (true) — oder hat ein toter Aufbau sie überschrieben (false)?
  calleeKeptSecondOfferPc: boolean;
};

// Läuft IM Browser (page.evaluate serialisiert die Funktion). Baut zwei CallManager,
// verdrahtet sie über den echten Signal-Pfad und spielt das Szenario durch.
async function runScenario(
  { scenario, callType }: { scenario: Scenario; callType: 'audio' | 'video' },
): Promise<Result> {
  const { CallManager } = await import('/src/app/lib/call-manager.ts');

  // Jede erzeugte RTCPeerConnection mitschreiben. Damit lässt sich am Ende die
  // VERWAISTE erkennen: erzeugt, nie geschlossen, von keinem Manager mehr gehalten.
  // Genau so eine hält draußen eine TURN-Allokation auf dem coturn offen (der Relay-
  // Bereich fasst nur ~100 gleichzeitige Sitzungen). Proxy statt Unterklasse, damit
  // Prototyp und instanceof unangetastet bleiben.
  const createdPcs: RTCPeerConnection[] = [];
  const OrigPC = window.RTCPeerConnection;
  window.RTCPeerConnection = new Proxy(OrigPC, {
    construct(target, args) {
      const pc = new (target as typeof RTCPeerConnection)(...(args as [RTCConfiguration?]));
      createdPcs.push(pc);
      return pc;
    },
  });

  // Niedrigere Arego-ID gewinnt die Glare-Auflösung → AAA ist Anrufer, BBB Angerufener.
  const cmA = new CallManager();
  const cmB = new CallManager();
  cmA.setDeviceIds('AC-AAA', 'AC-BBB');
  cmB.setDeviceIds('AC-BBB', 'AC-AAA');

  const callerStates: string[] = [];
  const calleeStates: string[] = [];
  let callerGotRemote = false;
  let calleeGotRemote = false;
  let calleeHasPcAfterAbort = false;
  let calleeStateAfterAbort = '';
  let calleeWindowWasOpen = false;
  let orphanPcs = 0;
  let calleeKeptSecondOfferPc = false;
  cmA.onStateChange((s) => callerStates.push(s));
  cmB.onStateChange((s) => calleeStates.push(s));
  cmA.onStreamsChange((_l, r) => { if (r && r.getTracks().length) callerGotRemote = true; });
  cmB.onStreamsChange((_l, r) => { if (r && r.getTracks().length) calleeGotRemote = true; });

  // Signal-Transport: asynchron (setTimeout 0) wie ein echter Kanal, keine
  // synchrone Re-Entrancy. "flaky": die ersten paar Sendeversuche scheitern,
  // die Outgoing-Warteschlange des CallManagers muss nachreichen.
  let flakyLeft = scenario === 'flaky-send' ? 3 : 0;
  const sendA = async (sig: any): Promise<boolean> => {
    if (flakyLeft > 0) { flakyLeft--; return false; }
    setTimeout(() => { void cmB.handleSignal(sig, sendB); }, 0);
    return true;
  };
  const sendB = async (sig: any): Promise<boolean> => {
    setTimeout(() => { void cmA.handleSignal(sig, sendA); }, 0);
    return true;
  };

  const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));
  const waitFor = async (fn: () => boolean, ms: number): Promise<boolean> => {
    const end = performance.now() + ms;
    while (performance.now() < end) {
      if (fn()) return true;
      await sleep(50);
    }
    return fn();
  };

  try {
    await cmA.startCall(callType, sendA);
    await waitFor(() => cmB.getState() === 'incoming', 5000);

    if (scenario === 'hangup-before-answer') {
      // Anrufer legt auf, während der Angerufene noch klingelt.
      cmA.hangup();
      await waitFor(() => cmB.getState() === 'idle' && cmA.getState() === 'idle', 4000);
    } else if (scenario === 'hangup-during-setup') {
      // Der Angerufene steht bereits auf 'incoming', seine RTCPeerConnection
      // entsteht aber erst nach dem TURN-Abruf — der ist hier per Route gebremst,
      // das Fenster steht also sicher offen. Genau da hinein legt der Anrufer auf.
      // Belegen, dass das Fenster beim Auflegen WIRKLICH offen stand (noch keine
      // Verbindung gebaut). Ohne diesen Beleg hinge die ganze Aussagekraft still
      // an der 800-ms-Bremse: greift die eines Tages ins Leere (Route-Muster passt
      // nicht mehr, anderer Origin, Cache greift doch), wäre der Aufbau beim
      // Auflegen längst durch — der Test liefe weiter grün und prüfte nichts mehr.
      calleeWindowWasOpen = (cmB as any).pc === null;
      cmA.hangup();
      await waitFor(() => cmB.getState() === 'idle' && cmA.getState() === 'idle', 4000);
      // Erst wenn der gebremste TURN-Abruf durch ist, zeigt sich, ob der Aufbau
      // stur weitergelaufen ist und eine Verbindung an den längst aufgeräumten
      // Manager gehängt hat. Bricht sofort ab, sobald eine auftaucht (= Fehler
      // wieder da); bleibt es bei null, läuft die Frist aus.
      await waitFor(() => (cmB as any).pc !== null, 3000);
      calleeHasPcAfterAbort = (cmB as any).pc !== null;
      calleeStateAfterAbort = cmB.getState();
    } else if (scenario === 'double-offer-during-setup') {
      // Der Angerufene hängt im Aufbau-Fenster (sein TURN-Abruf bummelt, s. Route).
      // 1) Gegenseite legt auf → er räumt auf (idle, keine Verbindung). Der Manager
      //    selbst bleibt bestehen — real ist das der Fall, in dem der Orchestrator
      //    ihn NICHT wegwirft (er räumt nur ab, wenn der aufräumende Manager der
      //    Primär-Raum ist; läuft nebenher ein Anruf in einem anderen Raum, überlebt
      //    dieser hier). Hier hält der Test ihn ohnehin direkt.
      calleeWindowWasOpen = (cmB as any).pc === null;
      cmA.hangup();
      await waitFor(() => cmB.getState() === 'idle', 4000);

      // 2) Noch WÄHREND der erste TURN-Abruf hängt: ein ZWEITES Offer auf denselben
      //    Manager. Er geht wieder auf 'incoming' und baut eine neue Verbindung —
      //    der Zustand allein unterscheidet den toten vom neuen Aufbau also nicht mehr.
      await cmA.startCall(callType, sendA);
      await waitFor(() => cmB.getState() === 'incoming' && (cmB as any).pc !== null, 6000);
      const pcOfSecondOffer = (cmB as any).pc;

      // 3) Jetzt den gebremsten ERSTEN Abruf zurückkommen lassen. Er gehört zu einem
      //    längst toten Offer und darf nichts mehr anfassen. Bricht früh ab, sobald
      //    er die Verbindung des zweiten Offers überschreibt (= Fehler wieder da).
      await waitFor(() => (cmB as any).pc !== pcOfSecondOffer, 6000);
      calleeKeptSecondOfferPc = (cmB as any).pc === pcOfSecondOffer;
      calleeStateAfterAbort = cmB.getState();
    } else if (scenario === 'reject') {
      cmB.reject();
      await waitFor(() => cmA.getState() === 'idle' && cmB.getState() === 'idle', 4000);
    } else {
      // full + flaky-send: normal annehmen, verbinden, dann auflegen.
      // slow-accept: erst NACH mehr als einem Offer-Wiederhol-Intervall (2 s)
      // annehmen — so treffen Offer-Doppelgänger des Anrufers den Angerufenen
      // im 'incoming'. Genau daran brach der Anruf real: der Angerufene
      // beantwortete sein eigenes Offer-Doppel mit einem Busy-Hangup.
      if (scenario === 'slow-accept') await sleep(2600);
      await cmB.acceptCall();
      // Grosszuegiges Fenster fuer den ECHTEN WebRTC-Verbindungsaufbau: der
      // Video-Fall (zwei Tracks) braucht schon isoliert ~20 s, und im Gate laufen
      // mehrere WebRTC-Specs parallel (workers: 2) → CPU-Stau drueckt den Aufbau
      // vereinzelt ueber ein zu enges Fenster. 45 s geben genug Luft; ein echter
      // Bruch erreicht 'active' NIE und faellt weiterhin sicher durch.
      await waitFor(() => cmA.getState() === 'active' && cmB.getState() === 'active', 45000);
      cmA.hangup();
      await waitFor(() => cmA.getState() === 'idle' && cmB.getState() === 'idle', 4000);
    }
  } finally {
    // VOR destroy() zählen — das schließt sonst alles und die Spur wäre weg.
    // Verwaist = erzeugt, nicht geschlossen, von keinem Manager mehr gehalten.
    const held = [(cmA as any).pc, (cmB as any).pc];
    orphanPcs = createdPcs.filter((pc) => pc.connectionState !== 'closed' && !held.includes(pc)).length;
    cmA.destroy();
    cmB.destroy();
    window.RTCPeerConnection = OrigPC;
  }

  return {
    callerStates,
    calleeStates,
    callerFinal: cmA.getState(),
    calleeFinal: cmB.getState(),
    callerGotRemote,
    calleeGotRemote,
    calleeHasPcAfterAbort,
    calleeStateAfterAbort,
    calleeWindowWasOpen,
    orphanPcs,
    calleeKeptSecondOfferPc,
  };
}

/**
 * Route-Antwort für die Aufbau-Fenster-Tests: bummelt `ms` und antwortet dann
 * genau wie unser Server OHNE konfiguriertes TURN — 200 mit leerer `urls`-Liste
 * und `ttl: 0`. `buildIceServers()` liefert daraus wie bei einem 404 keine
 * ICE-Server; am Ergebnis ändert sich also nichts. Der Unterschied liegt im
 * Cache-Verhalten von `p2p-manager.ts` — und daran hängt, ob diese Tests
 * überhaupt noch etwas prüfen:
 *
 *   - `ttl: 0` ist NICHT cachebar (expiresAt liegt sofort in der Vergangenheit)
 *     → jeder Aufbau fetcht wirklich neu → das Aufbau-Fenster steht bei JEDEM
 *     Abruf deterministisch offen. Genau das trug vorher der 404 (Fehler wurden
 *     nie gecacht).
 *   - Ein 404 ist ein Fehlschlag und landet seit 769 im 30-s-Fehler-Gedächtnis.
 *     Der Abruf des Anrufers stellt es scharf, der des Angerufenen entfiele dann
 *     komplett — sein Fenster wäre zu, `calleeWindowWasOpen` rot bzw. das Fenster
 *     still weg. Die 200-Antwort umgeht das Gedächtnis, ohne etwas zu verstellen.
 *
 * Wichtig: dass der Anrufer das Gedächtnis des Angerufenen überhaupt scharf
 * stellen kann, ist ein ARTEFAKT dieses Tests — beide „Geräte" teilen sich hier
 * eine Seite und damit EINE Modul-Instanz (s. Kopf der Datei), das Gedächtnis ist
 * ein Modul-Global. Auf echten Geräten passiert das nie; kein Produkt-Verhalten.
 */
function slowNoTurn(ms: number) {
  return async (route: Route) => {
    await new Promise((res) => setTimeout(res, ms));
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ urls: [], stunUrls: [], ttl: 0 }),
    });
  };
}

// Service-Worker blocken: die PWA lädt nach dem ersten Start einmal neu, was bei
// den länger laufenden Szenarien den Browser-Kontext mitten im Test zerstören würde.
test.use({ permissions: ['camera', 'microphone'], serviceWorkers: 'block' });

test.describe('Anruf End-to-End (zwei Geräte)', () => {
  // Diese Specs bauen ECHTE WebRTC-Verbindungen auf; im Gate laufen mehrere davon
  // parallel und der Aufbau kann unter CPU-Stau langsamer sein als das globale
  // 30-s-Test-Timeout. Grosszuegiger Rahmen (passt zum 45-s-Verbindungsfenster
  // oben), damit ein langsamer-aber-korrekter Aufbau nicht faelschlich als Bruch
  // zaehlt. Ein echter Bruch erreicht 'active' NIE und faellt weiterhin durch.
  test.describe.configure({ timeout: 90_000 });

  test.beforeEach(async ({ page }) => {
    // Minimale Blank-Seite auf dem Vite-Origin ausliefern, damit die App NICHT
    // bootet (sie würde sich während der längeren Szenarien neu laden und den
    // Browser-Kontext zerstören). Die dynamischen Modul-Importe (/src/...) gehen
    // weiter an den echten Dev-Server und sind hier nicht abgefangen.
    await page.route('**/e2e-call-blank', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }),
    );
    await page.goto('/e2e-call-blank');
    // 2961e: den TURN-Abruf macht der Client nur mit Sitzung — ohne Token fiele
    // das Aufbau-Fenster weg, das die bummelnden Abrufe unten herstellen.
    await page.evaluate(async () => (await import('/src/app/auth/session-token.ts')).setSessionToken('e2e-session'));
  });

  const run = (page: import('@playwright/test').Page, s: Scenario, t: 'audio' | 'video' = 'audio') =>
    page.evaluate(runScenario, { scenario: s, callType: t });

  test('Voller Anruf: anrufen → annehmen → aktiv → auflegen (Audio)', async ({ page }) => {
    const r = await run(page, 'full');
    expect(r.callerStates).toContain('ringing');
    expect(r.callerStates).toContain('active');
    expect(r.calleeStates).toContain('incoming');
    expect(r.calleeStates).toContain('active');
    expect(r.callerGotRemote).toBe(true);
    expect(r.calleeGotRemote).toBe(true);
    expect(r.callerFinal).toBe('idle');
    expect(r.calleeFinal).toBe('idle');
  });

  test('Voller Anruf erreicht aktiv (Video)', async ({ page }) => {
    const r = await run(page, 'full', 'video');
    expect(r.callerStates).toContain('active');
    expect(r.calleeStates).toContain('active');
    expect(r.callerFinal).toBe('idle');
    expect(r.calleeFinal).toBe('idle');
  });

  test('Annehmen erst nach Offer-Wiederholung → Doppel-Offer schießt den Anruf nicht ab (Video)', async ({ page }) => {
    const r = await run(page, 'slow-accept', 'video');
    expect(r.callerStates).toContain('active');
    expect(r.calleeStates).toContain('active');
    expect(r.callerFinal).toBe('idle');
    expect(r.calleeFinal).toBe('idle');
  });

  // Der Angerufene steht auf 'incoming' — und zeigt den Annehmen-Knopf —, bevor
  // seine Verbindung gebaut ist: handleOffer holt vorher noch die TURN-Zugangsdaten
  // übers Netz. Wer in dieses Fenster annimmt, verlor seinen Tastendruck still
  // (acceptCall stieg am PC-Guard aus), der Anruf verband nie, der Anrufer
  // klingelte weiter. Real trifft das Sperrbildschirm und Auto-Annehmen, die
  // sofort auf den Zustandswechsel reagieren.
  // Hier deterministisch provoziert, indem der TURN-Abruf gebremst wird — ohne
  // Bremse entscheidet die Tagesform der Maschine, ob das Fenster getroffen wird
  // (genau daran war das Gate sporadisch rot, ohne dass sich der Anruf-Code
  // geändert hatte).
  test('Annehmen im Aufbau-Fenster (TURN-Abruf bummelt) → Anruf verbindet trotzdem', async ({ page }) => {
    await page.route('**/turn-credentials', slowNoTurn(800));
    const r = await run(page, 'full', 'video');
    expect(r.callerStates).toContain('active');
    expect(r.calleeStates).toContain('active');
    expect(r.callerFinal).toBe('idle');
    expect(r.calleeFinal).toBe('idle');
  });

  // Dasselbe Aufbau-Fenster, andere Seite: hier nimmt niemand an, sondern die
  // Gegenseite legt auf, WÄHREND der TURN-Abruf des Angerufenen noch läuft. Sein
  // cleanup() ist damit durch, bevor es überhaupt eine Verbindung gibt — der noch
  // laufende Aufbau darf danach keine mehr bauen. Tat er es doch, hing sie an
  // einem idlen Manager: niemand schloss sie je (die TURN-Allokation auf unserem
  // coturn blieb offen — der Relay-Bereich fasst nur ~100 gleichzeitige Sitzungen),
  // und meldete sie später 'failed', flackerte ihr cleanup() ended→idle durch die
  // Oberfläche eines Managers, der längst nichts mehr zu tun hatte.
  test('Auflegen im Aufbau-Fenster (TURN-Abruf bummelt) → keine verwaiste Verbindung', async ({ page }) => {
    await page.route('**/turn-credentials', slowNoTurn(800));
    const r = await run(page, 'hangup-during-setup');
    expect(r.calleeStates).toContain('incoming');
    // Zuerst: stand das Fenster beim Auflegen offen? Sonst prüfen die Zeilen
    // darunter nichts mehr und der Test wäre still wertlos (s. Szenario).
    expect(r.calleeWindowWasOpen).toBe(true);
    expect(r.calleeHasPcAfterAbort).toBe(false);
    expect(r.calleeStateAfterAbort).toBe('idle');
    expect(r.callerFinal).toBe('idle');
  });

  // Härtefall desselben Fensters: der Angerufene wird im Fenster abgeräumt UND
  // bekommt danach gleich ein neues Offer — sein Zustand steht dann wieder auf
  // 'incoming', während der TURN-Abruf des TOTEN Offers noch läuft. Ein Wächter,
  // der nur den Zustand prüft, ließe diesen toten Aufbau durch: er würde dem neuen
  // Anruf seine Verbindung unterschieben (mit dem SDP des alten Offers) und dessen
  // eigene verwaisen lassen — nie geschlossen, TURN-Allokation bleibt offen.
  // Real erreichbar, wenn nebenher ein Anruf in einem anderen Raum läuft: dann wirft
  // der CallOrchestrator den aufgeräumten Manager nicht weg (er räumt nur ab, wenn
  // der aufräumende Manager der Primär-Raum ist), und ein zweites Offer trifft ihn.
  test('Zweites Offer im Aufbau-Fenster → toter Aufbau kapert den neuen Anruf nicht', async ({ page }) => {
    // Nur der ERSTE Abruf des Angerufenen bummelt (Abruf 1 gehört dem Anrufer):
    // so steht dessen Fenster noch offen, wenn das zweite Offer eintrifft.
    // Die Zählung stimmt nur, solange jeder Aufbau seinen EIGENEN Abruf macht —
    // würde p2p-manager.ts parallele Abrufe bündeln, hinge der zweite Anruf des
    // Anrufers am gebremsten Abruf des Angerufenen, und das zweite Offer käme erst
    // NACH dessen Ende: der tote Aufbau wäre längst am Wächter abgeprallt und
    // dieser Test liefe still grün, ohne noch etwas zu prüfen (769).
    // Die 4 s liegen bewusst UNTER dem Warte-Limit des Anruf-Aufbaus
    // (`TURN_WAIT_MS` = 5 s in `p2p-manager.ts`): so hält der gebremste Abruf das
    // Fenster wirklich bis zu seiner Antwort offen, statt dass der Aufbau vorher
    // aufgibt. Wer eine der beiden Zahlen ändert, muss die andere mitdenken —
    // sonst prüft der Test still eine andere Prämisse (der grobe Fall fällt an
    // `calleeWindowWasOpen` auf).
    let turnHits = 0;
    await page.route('**/turn-credentials', async (route) => {
      turnHits++;
      await slowNoTurn(turnHits === 2 ? 4000 : 0)(route);
    });
    const r = await run(page, 'double-offer-during-setup');
    expect(r.calleeWindowWasOpen).toBe(true);
    expect(r.calleeKeptSecondOfferPc).toBe(true);
    expect(r.orphanPcs).toBe(0);
    expect(r.calleeStateAfterAbort).toBe('incoming');
  });

  test('Anrufer legt auf BEVOR angenommen → Angerufener klingelt nicht weiter', async ({ page }) => {
    const r = await run(page, 'hangup-before-answer');
    expect(r.calleeStates).toContain('incoming');
    expect(r.calleeFinal).toBe('idle');
    expect(r.callerFinal).toBe('idle');
  });

  test('Angerufener lehnt ab → Anrufer hört auf zu klingeln', async ({ page }) => {
    const r = await run(page, 'reject');
    expect(r.calleeStates).toContain('incoming');
    expect(r.callerFinal).toBe('idle');
    expect(r.calleeFinal).toBe('idle');
  });

  test('Signal fällt in eine Lücke → Warteschlange holt es nach, Anruf verbindet doch', async ({ page }) => {
    const r = await run(page, 'flaky-send');
    expect(r.callerStates).toContain('active');
    expect(r.calleeStates).toContain('active');
    expect(r.callerFinal).toBe('idle');
    expect(r.calleeFinal).toBe('idle');
  });
});
