import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';

// Die Empfangsseite des Benachrichtigungs-Ziels im ECHTEN Browser.
//
// Die Unit-Tests (tests/notification-target.smoke.mjs) decken die reinen
// Funktionen ab (Format, ID-Schemata, Prüfung). Was sie NICHT zeigen können:
// ob die Kette im laufenden Browser wirklich zusammenhängt — Event → prüfen →
// ausliefern → Handler. Genau die ist hier dran, samt Kaltstart-Puffer.

test('Ziel-Kette: natives Klick-Event kommt bei der Empfangsseite an', async ({ page }) => {
  await page.goto('/');

  const received = await page.evaluate(async () => {
    const mod: any = await import('/src/app/lib/notification-target.ts');
    // Der dynamische Import liefert eine EIGENE Modul-Instanz, getrennt von der
    // der laufenden App (die importiert über den `@/`-Alias). Die Eingänge
    // müssen darum HIER angehängt werden — sonst hört auf dieser Instanz niemand
    // auf das window-Event, und der Test prüfte nur sich selbst.
    const offInbox = mod.initNotificationTargetInbox();
    const seen: any[] = [];
    const off = mod.onNotificationTarget((t: any) => seen.push(t));

    // Die Hülle reicht das Ziel als JSON-String durch (Intent-Extras sind flach).
    window.dispatchEvent(new CustomEvent('aregolandnative:notification-clicked', {
      detail: { target: '{"screen":"chat","chatId":"abc123"}' },
    }));
    await new Promise((r) => setTimeout(r, 50));
    off();
    offInbox();
    return seen;
  });

  expect(received).toEqual([{ screen: 'chat', chatId: 'abc123' }]);
});

test('Ziel-Kette: Service-Worker-Klick kommt an, Anruf-Meldung stört nicht', async ({ page }) => {
  await page.goto('/');

  const result = await page.evaluate(async () => {
    const mod: any = await import('/src/app/lib/notification-target.ts');
    // Eigene Modul-Instanz → eigene Eingänge anhängen (siehe oben).
    const offInbox = mod.initNotificationTargetInbox();
    const seen: any[] = [];
    const off = mod.onNotificationTarget((t: any) => seen.push(t));

    // Der SW postet den Klick an den fokussierten Client. Wir spielen beides
    // ein: eine Meldung MIT Ziel und die Anruf-Meldung (die kein Ziel meint,
    // sondern die Verbindung hochzieht) — letztere darf nicht mitgerissen werden.
    const post = (data: any) => {
      const ev: any = new MessageEvent('message', { data });
      (navigator.serviceWorker as any).dispatchEvent(ev);
    };
    post({ type: 'notification-click', payload: { target: { screen: 'calendar', date: '2026-07-14' } } });
    post({ type: 'notification-click', payload: { type: 'call', room: 'r1' } });
    await new Promise((r) => setTimeout(r, 50));
    off();
    offInbox();
    return seen;
  });

  expect(result).toEqual([{ screen: 'calendar', date: '2026-07-14' }]);
});

test('Kaltstart-Puffer: ein Ziel vor der Empfangsseite geht nicht verloren', async ({ page }) => {
  await page.goto('/');

  const result = await page.evaluate(async () => {
    // Der dynamische Import hier liefert eine EIGENE Modul-Instanz, getrennt von
    // der, die die laufende App benutzt (die importiert über den `@/`-Alias).
    // Das ist für diesen Test ein Glücksfall: Wir bekommen den Zustand, den die
    // App beim Kaltstart wirklich hat — Inbox hängt, Empfangsseite noch nicht da
    // — ohne der laufenden App dazwischenzufunken.
    const mod: any = await import('/src/app/lib/notification-target.ts');
    const offInbox = mod.initNotificationTargetInbox();

    // Genau der Fall „App war ganz zu": das Ziel trifft ein, während die App
    // noch hochkommt. Es darf nicht ins Leere laufen, sondern muss warten.
    window.dispatchEvent(new CustomEvent('aregolandnative:notification-clicked', {
      detail: { target: '{"screen":"calendar","eventId":"ev-42","date":"2026-07-14"}' },
    }));

    // Jetzt kommt die App hoch und meldet sich — das Gepufferte muss nachkommen.
    const seen: any[] = [];
    const off = mod.onNotificationTarget((t: any) => seen.push(t));
    await new Promise((r) => setTimeout(r, 150));
    off();
    offInbox();
    return seen;
  });

  expect(result).toEqual([{ screen: 'calendar', eventId: 'ev-42', date: '2026-07-14' }]);
});

test('Nativer Tap: dasselbe Ziel springt nur einmal, ein neues aber sehr wohl', async ({ page }) => {
  await page.goto('/');

  const result = await page.evaluate(async () => {
    const mod: any = await import('/src/app/lib/notification-target.ts');
    const offInbox = mod.initNotificationTargetInbox();
    const seen: any[] = [];
    const off = mod.onNotificationTarget((t: any) => seen.push(t));
    const tap = (target: string, tid: number) =>
      window.dispatchEvent(new CustomEvent('aregolandnative:notification-clicked', { detail: { target, tid } }));

    // Die Hülle stellt denselben Tap bewusst mehrfach zu (live + „Frontend
    // bereit"), weil sie nicht weiß, ob die WebView beim Tap noch lebte.
    tap('{"screen":"chat","chatId":"anna"}', 1001);
    tap('{"screen":"chat","chatId":"anna"}', 1001);
    // Ein ECHTER zweiter Tap muss durchkommen — sonst wäre das Ziel verloren.
    tap('{"screen":"calendar","date":"2026-07-14"}', 1002);
    await new Promise((r) => setTimeout(r, 80));
    off();
    offInbox();
    return seen;
  });

  expect(result).toEqual([
    { screen: 'chat', chatId: 'anna' },
    { screen: 'calendar', date: '2026-07-14' },
  ]);
});

test('Probe line: every delivery says whether it moved the app', async ({ page }) => {
  // 2037c: the probe used to hang on the RAW `notification-clicked` and carried
  // nothing but the screen. In Support #129 it therefore stood 38 times for two
  // real taps, and the dump did not say whether the app jumped 38 times or
  // twice. The line now comes out of the inbox's DECISION.
  await page.goto('/');

  const probes = await page.evaluate(async () => {
    const mod: any = await import('/src/app/lib/notification-target.ts');
    const offInbox = mod.initNotificationTargetInbox();
    const seen: any[] = [];
    const sprung: any[] = [];
    const onProbe = (e: any) => seen.push(e.detail);
    window.addEventListener(mod.NOTIFICATION_TAP_PROBE_EVENT, onProbe);
    const off = mod.onNotificationTarget((t: any) => sprung.push(t));

    const tap = (target: string, tid: number, replayed?: boolean) =>
      window.dispatchEvent(new CustomEvent('aregolandnative:notification-clicked', {
        detail: { target, tid, ...(replayed === undefined ? {} : { replayed }) },
      }));

    // The tap itself, then two replays out of the shell's buffer.
    tap('{"screen":"chat","chatId":"anna"}', 3001, false);
    tap('{"screen":"chat","chatId":"anna"}', 3001, true);
    tap('{"screen":"chat","chatId":"anna"}', 3001, true);
    // A genuine second tap.
    tap('{"screen":"family"}', 3002, false);
    await new Promise((r) => setTimeout(r, 80));
    window.removeEventListener(mod.NOTIFICATION_TAP_PROBE_EVENT, onProbe);
    off();
    offInbox();
    return { seen, sprung };
  });

  // Four deliveries — and the probe writes a line for EVERY one, the discarded
  // ones included. Without them the dump would read like "something arrived
  // twice", and the repetition would be invisible again.
  expect(probes.seen).toEqual([
    { screen: 'chat', tid: 3001, outcome: 'delivered', replayed: false },
    { screen: 'chat', tid: 3001, outcome: 'duplicate', replayed: true },
    { screen: 'chat', tid: 3001, outcome: 'duplicate', replayed: true },
    { screen: 'family', tid: 3002, outcome: 'delivered', replayed: false },
  ]);
  // And the app jumped exactly twice — once per genuine tap.
  expect(probes.sprung).toEqual([{ screen: 'chat', chatId: 'anna' }, { screen: 'family' }]);
});

test('Nativer Tap: der Dedup überlebt einen Neuladen der Seite', async ({ page }) => {
  // Der native Puffer hält das Ziel bis zu zwei Minuten und liefert erneut aus.
  // Verwirft Android in der Zeit die WebView, darf die frisch geladene Seite
  // NICHT ein zweites Mal springen — WENN der Tap vorher wirklich angekommen
  // ist. Genau dafür hängt hier ein Empfänger: Ohne ihn maß dieser Test den
  // Fall, in dem der Tap noch im Puffer stand, und verlangte trotzdem, dass er
  // verworfen wird — er hielt den Fehler aus 2037p fest, statt ihn zu finden.
  // Der Fall ohne Empfänger steht jetzt als eigener Test darunter.
  await page.goto('/');
  await page.evaluate(async () => {
    const mod: any = await import('/src/app/lib/notification-target.ts');
    const offInbox = mod.initNotificationTargetInbox();
    const off = mod.onNotificationTarget(() => {});
    window.dispatchEvent(new CustomEvent('aregolandnative:notification-clicked', {
      detail: { target: '{"screen":"chat","chatId":"anna"}', tid: 2001 },
    }));
    await new Promise((r) => setTimeout(r, 50));
    off();
    offInbox();
  });

  await page.reload(); // Android verwirft die WebView, sie lädt neu.

  const afterReload = await page.evaluate(async () => {
    const mod: any = await import('/src/app/lib/notification-target.ts');
    const offInbox = mod.initNotificationTargetInbox();
    const seen: any[] = [];
    const off = mod.onNotificationTarget((t: any) => seen.push(t));
    // Der native Drain liefert dasselbe (target, tid) noch einmal.
    window.dispatchEvent(new CustomEvent('aregolandnative:notification-clicked', {
      detail: { target: '{"screen":"chat","chatId":"anna"}', tid: 2001 },
    }));
    // Ein Ziel aus einem NEUEN Prozess trägt eine andere Nummer (die Hülle sät
    // sie aus der Uhrzeit) — das muss ankommen.
    window.dispatchEvent(new CustomEvent('aregolandnative:notification-clicked', {
      detail: { target: '{"screen":"family"}', tid: 2002 },
    }));
    await new Promise((r) => setTimeout(r, 80));
    off();
    offInbox();
    return seen;
  });

  expect(afterReload).toEqual([{ screen: 'family' }]);
});

test('Nativer Tap: stirbt die WebView vor dem Empfänger, geht der Tap NICHT verloren', async ({ page }) => {
  // 2037p, gemessen vom Tester: Der Tap kommt vor dem ersten Render an, landet
  // im Puffer der Inbox (einer gewöhnlichen Modul-Variable) — und WENN dort
  // schon quittiert würde, hätte die Hülle ihre Kopie weggeworfen und die
  // dauerhaft gemerkte Nummer jede Wiederholung verworfen. Reißt Android die
  // WebView in diesem Fenster ab, wäre der Tap auf beiden Seiten weg.
  //
  // Dieser Test startet in genau diesem Zustand: kein Empfänger, Abriss mitten
  // im Fenster.
  await page.goto('/');
  const phase1 = await page.evaluate(async () => {
    const mod: any = await import('/src/app/lib/notification-target.ts');
    const offInbox = mod.initNotificationTargetInbox();
    const settled: any[] = [];
    const onSettled = (e: any) => settled.push(e.detail);
    window.addEventListener(mod.NOTIFICATION_TAP_SETTLED_EVENT, onSettled);
    // KEIN onNotificationTarget — die App ist noch nicht so weit.
    window.dispatchEvent(new CustomEvent('aregolandnative:notification-clicked', {
      detail: { target: '{"screen":"chat","chatId":"anna"}', tid: 4001 },
    }));
    await new Promise((r) => setTimeout(r, 80));
    window.removeEventListener(mod.NOTIFICATION_TAP_SETTLED_EVENT, onSettled);
    offInbox();
    return settled;
  });

  // Nichts ist angekommen, also darf nichts quittiert worden sein — die Hülle
  // MUSS ihre Kopie behalten haben.
  expect(phase1).toEqual([]);

  await page.reload(); // Android verwirft die WebView.

  const afterReload = await page.evaluate(async () => {
    const mod: any = await import('/src/app/lib/notification-target.ts');
    const offInbox = mod.initNotificationTargetInbox();
    const seen: any[] = [];
    const settled: any[] = [];
    const onSettled = (e: any) => settled.push(e.detail);
    window.addEventListener(mod.NOTIFICATION_TAP_SETTLED_EVENT, onSettled);
    const off = mod.onNotificationTarget((t: any) => seen.push(t));
    // Die Hülle reicht denselben Tap nach — er MUSS jetzt ankommen.
    window.dispatchEvent(new CustomEvent('aregolandnative:notification-clicked', {
      detail: { target: '{"screen":"chat","chatId":"anna"}', tid: 4001, replayed: true },
    }));
    await new Promise((r) => setTimeout(r, 80));
    window.removeEventListener(mod.NOTIFICATION_TAP_SETTLED_EVENT, onSettled);
    off();
    offInbox();
    return { seen, settled };
  });

  expect(afterReload.seen).toEqual([{ screen: 'chat', chatId: 'anna' }]);
  // Und JETZT darf quittiert werden — genau einmal, für genau diesen Tap.
  expect(afterReload.settled).toEqual([{ tid: 4001 }]);
});

test('Unlesbares Ziel wird nicht quittiert — kein Ja für etwas, das wir wegwerfen', async ({ page }) => {
  // 2037p, zweiter Fall derselben Linie: Ein Ziel, dessen `screen` dieses
  // Bündel nicht kennt (ältere Web-Fassung neben neuerer Hülle, P18), wurde
  // trotzdem quittiert — die Hülle warf ihre Kopie weg, obwohl nie etwas
  // genommen wurde (P16).
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const mod: any = await import('/src/app/lib/notification-target.ts');
    const offInbox = mod.initNotificationTargetInbox();
    const settled: any[] = [];
    const probes: any[] = [];
    const onSettled = (e: any) => settled.push(e.detail);
    const onProbe = (e: any) => probes.push(e.detail);
    window.addEventListener(mod.NOTIFICATION_TAP_SETTLED_EVENT, onSettled);
    window.addEventListener(mod.NOTIFICATION_TAP_PROBE_EVENT, onProbe);
    const off = mod.onNotificationTarget(() => {});
    window.dispatchEvent(new CustomEvent('aregolandnative:notification-clicked', {
      detail: { target: '{"screen":"etwas-das-es-hier-noch-nicht-gibt"}', tid: 5001 },
    }));
    await new Promise((r) => setTimeout(r, 80));
    window.removeEventListener(mod.NOTIFICATION_TAP_SETTLED_EVENT, onSettled);
    window.removeEventListener(mod.NOTIFICATION_TAP_PROBE_EVENT, onProbe);
    off();
    offInbox();
    return { settled, probes };
  });

  expect(result.settled).toEqual([]);
  expect(result.probes).toEqual([{ screen: null, tid: 5001, outcome: 'undecodable', replayed: null }]);
});

test('Unlesbares Ziel: der Mensch erfährt davon, statt ins Leere zu tippen', async ({ page }) => {
  // 2037s, die zweite Hälfte von P18: Nicht zu quittieren ist ehrlich, lässt
  // den Menschen aber mit einem Tipp zurück, der nirgendwohin führte, und ohne
  // ein Wort dazu (P14). Hier läuft die ECHTE App — `main-app.tsx` hängt den
  // Hinweis an, die Inbox feuert das Sonden-Ereignis, der Toast-Kanal zeigt es.
  //
  // Der Text kommt aus der Sprachdatei, nicht aus einem Schritt: ein zitierter
  // Oberflächen-Text ist selten der echte (`Work/CC Contents.md`).
  const erwartet = JSON.parse(
    readFileSync(new URL('../src/i18n/locales/de.json', import.meta.url), 'utf-8'),
  ).version.tapTargetUnknown as string;
  // Nur der Anfang: die Fassung mit bereitliegender Aktualisierung sagt danach
  // etwas anderes, und welche von beiden greift, hängt am Server.
  const anfang = erwartet.split('.')[0];

  await page.goto('/');
  await page.waitForFunction(
    () => (document.getElementById('root')?.childElementCount ?? 0) > 0,
    { timeout: 20_000 },
  );

  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('aregolandnative:notification-clicked', {
      // Ein `screen`, den dieses Bündel nicht kennt — genau das erzeugt eine
      // neuere Hülle neben einer älteren Web-Fassung.
      detail: { target: '{"screen":"etwas-aus-einer-neueren-huelle"}', tid: 7001 },
    }));
  });

  await expect(page.getByText(anfang, { exact: false })).toBeVisible({ timeout: 15_000 });
});

/**
 * Vier Zustellungen EINES unlesbaren Taps — so wiederholt die Hülle bis zur Frist.
 *
 * ALLE VIER MÜSSEN IN EINEM `page.evaluate` LIEGEN, und die Schleife muss darin
 * synchron laufen. Nicht Bequemlichkeit — sonst misst der Test den falschen
 * Zustand (2037ah, vom Tester an seinem eigenen Gerüst gemessen): Zwischen zwei
 * `page.evaluate`-Aufrufen liegt Playwrights IPC, und die ist BREITER als das
 * Fenster zwischen Fassungs-Frage und Hinweis, das der `speaking`-Riegel
 * schließt. Vier Einzel-Aufrufe erreichen dieses Fenster nie — auch nicht mit
 * Abstand 0 — und der Test wird grün, obwohl nur der halbe Riegel steht.
 * Gemessen: 700 ms Abstand → 1 (grün), 0 ms Abstand → 1 (grün), alle vier in
 * EINEM Aufruf → 3 (rot). „Ich mache den Test schneller" hilft hier also nicht;
 * nur der gemeinsame JS-Task tut es.
 *
 * Wer das hier trotzdem aufräumt, fällt nicht ins Leere: „Zweiter Tap WÄHREND
 * der Fassungs-Frage“ weiter unten misst denselben Riegel ohne jede Annahme
 * über die Form und wird dabei rot. Diese Form hier bleibt trotzdem stehen —
 * sie ist die ECHTE der Hülle (vier Zustellungen, gleiche `tid`), und nur an ihr
 * sind die drei Kopien gemessen worden, um die es ging.
 */
async function vierMalUnlesbar(page: any) {
  await page.evaluate(() => {
    for (let i = 0; i < 4; i++) {
      window.dispatchEvent(new CustomEvent('aregolandnative:notification-clicked', {
        // Derselbe Tap, vier Mal — `tid` bleibt gleich, wie bei der Hülle.
        detail: { target: '{"screen":"etwas-aus-einer-neueren-huelle"}', tid: 8001, replayed: i > 0 },
      }));
    }
  });
  await page.waitForTimeout(3000);
}

/** Der gemeinsame erste Satz beider Zweige — zählt Hinweise, egal welcher greift. */
function ersterSatz(): string {
  const de = JSON.parse(readFileSync(new URL('../src/i18n/locales/de.json', import.meta.url), 'utf-8'));
  return (de.version.tapTargetUnknown as string).split('.')[0];
}

test('Unlesbares Ziel: vier Zustellungen, EIN Hinweis — ohne neuere Fassung', async ({ page }) => {
  // 2037ad, Zweig A. Hier hielt es schon, weil der Toast-Kanal einen
  // text-gleichen Hinweis OHNE Knöpfe selbst verwirft.
  await page.goto('/');
  await page.waitForFunction(
    () => (document.getElementById('root')?.childElementCount ?? 0) > 0, { timeout: 20_000 });
  await vierMalUnlesbar(page);
  await expect(page.getByText(ersterSatz(), { exact: false })).toHaveCount(1);
});

test('Unlesbares Ziel: vier Zustellungen, EIN Hinweis — auch mit neuerer Fassung', async ({ page }) => {
  // 2037ad, Zweig B, der gemessene Fehler: Der Hinweis trägt hier einen Knopf,
  // und der Dupe-Schutz des Kanals überspringt Aktions-Toasts ABSICHTLICH — eine
  // Kind-Anfrage braucht jede ihre Antwort. Gemessen waren es drei Kopien
  // (MAX_TOASTS), und weil der Überlauf knopflose Hinweise zuerst verdrängt,
  // hätte ein einziger wiederholter Tap den Kanal übernommen.
  //
  // Zweig B wird über den ECHTEN Weg erzwungen: Der Server meldet einen anderen
  // Bundle-Commit, das ist genau die Drift, an der `state !== 'ok'` hängt.
  await page.route('**/version', (route: any) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ buildCommit: 'f'.repeat(40), channel: 'live', buildTime: null }),
  }));

  await page.goto('/');
  await page.waitForFunction(
    () => (document.getElementById('root')?.childElementCount ?? 0) > 0, { timeout: 20_000 });
  await vierMalUnlesbar(page);

  const satz = ersterSatz();
  await expect(page.getByText(satz, { exact: false })).toHaveCount(1);
  // Und es ist wirklich Zweig B — sonst misst der Test den Zweig, der ohnehin hielt.
  const de = JSON.parse(readFileSync(new URL('../src/i18n/locales/de.json', import.meta.url), 'utf-8'));
  await expect(page.getByText(de.version.tapTargetUnknownReady as string, { exact: false })).toHaveCount(1);
});

/**
 * Derselbe Riegel, ohne jede Annahme über die Form des Ansturms.
 *
 * Der Test darüber braucht den gemeinsamen JS-Task, weil das Fenster zwischen
 * Fassungs-Frage und Hinweis von Natur aus schmal ist. Hier wird das Fenster
 * stattdessen AUFGEHALTEN: Der Test beantwortet `/version` erst, wenn er es
 * selbst will. Damit landen zwei Zustellungen in GETRENNTEN
 * `page.evaluate`-Aufrufen sicher darin — genau die Form, in die ein Aufräumen
 * den Ansturm oben verwandeln würde (2037al). Was dort ein Kommentar schützt,
 * hält hier die Mechanik.
 *
 * Aufgehalten wird die Frage vom START an, nicht erst ab dem ersten Tap. Das ist
 * kein Geschmack: Wird erst danach gehalten, hängt sich der erste Tap per
 * `inFlight` (version-sync.ts) an die noch laufende Start-Frage, es entsteht gar
 * keine zweite Anfrage, und der Test misst nichts. Einmal so gemessen.
 *
 * Und es ist kein künstlicher Zustand: ein langsamer Server ist genau der Fall,
 * in dem der Riegel gebraucht wird.
 */
test('Unlesbares Ziel: zweiter Tap WÄHREND der Fassungs-Frage — EIN Hinweis', async ({ page }) => {
  const antwort = JSON.stringify({ buildCommit: 'f'.repeat(40), channel: 'live', buildTime: null });
  const gehaltene: Array<() => void> = [];

  // Jede Fassungs-Frage bleibt offen, bis dieser Test sie freigibt — ab der
  // allerersten, die der Start selbst stellt.
  await page.route('**/version', async (route: any) => {
    await new Promise<void>((auf) => { gehaltene.push(auf); });
    await route.fulfill({ status: 200, contentType: 'application/json', body: antwort });
  });

  await page.goto('/');
  await page.waitForFunction(
    () => (document.getElementById('root')?.childElementCount ?? 0) > 0, { timeout: 20_000 });
  // Die App steht, OHNE dass die Fassungs-Frage beantwortet ist — sie läuft
  // nebenher. Zweiter Wert neben der Zählung: die Oberfläche ist wirklich da.
  expect(gehaltene.length, 'die Fassungs-Frage läuft und wird aufgehalten').toBe(1);

  const tippen = (tid: number) => page.evaluate((t: number) => {
    window.dispatchEvent(new CustomEvent('aregolandnative:notification-clicked', {
      detail: { target: '{"screen":"etwas-aus-einer-neueren-huelle"}', tid: t, replayed: false },
    }));
  }, tid);

  // Beide Taps liegen beweisbar im offenen Fenster: getrennte Aufrufe, beliebig
  // viel Wanduhr-Zeit dazwischen — das ist hier gleichgültig, und darum geht es.
  await tippen(8101);
  await tippen(8101);

  gehaltene.forEach((auf) => auf());
  await page.waitForTimeout(3000);

  const satz = ersterSatz();
  await expect(page.getByText(satz, { exact: false })).toHaveCount(1);
  const de = JSON.parse(readFileSync(new URL('../src/i18n/locales/de.json', import.meta.url), 'utf-8'));
  await expect(page.getByText(de.version.tapTargetUnknownReady as string, { exact: false })).toHaveCount(1);
});

test('Web-Kaltstart: Ziel kommt aus dem Adress-Fragment und wird sofort gestrichen', async ({ page }) => {
  // So öffnet der Service Worker die App, wenn sie ganz zu war (sw.ts,
  // `notificationclick` → `openWindow`): das Ziel hängt am Fragment, weil
  // `openWindow` keinen Payload tragen kann.
  const target = encodeURIComponent(JSON.stringify({ screen: 'calendar', date: '2026-07-14' }));
  await page.goto(`/#nt=${target}`);
  await page.waitForFunction(() => (document.getElementById('root')?.childElementCount ?? 0) > 0, { timeout: 15_000 });

  // Das Fragment muss weg sein: Es ist verbraucht (ein Reload dürfte nicht
  // erneut dorthin springen) und hat in der Adresse nichts verloren.
  expect(await page.evaluate(() => window.location.hash)).toBe('');
  // Und es darf niemals als `?`-Parameter dastehen — der liefe zum Server.
  expect(await page.evaluate(() => window.location.search)).not.toContain('nt=');
});

test('Müll aus einer fremden Quelle wird verworfen, nicht durchgereicht', async ({ page }) => {
  await page.goto('/');

  const seen = await page.evaluate(async () => {
    const mod: any = await import('/src/app/lib/notification-target.ts');
    const got: any[] = [];
    const off = mod.onNotificationTarget((t: any) => got.push(t));
    for (const target of ['kein json', '{"screen":"raketenstart"}', null, 42, {}]) {
      window.dispatchEvent(new CustomEvent('aregolandnative:notification-clicked', { detail: { target } }));
    }
    await new Promise((r) => setTimeout(r, 50));
    off();
    return got;
  });

  expect(seen).toEqual([]);
});
