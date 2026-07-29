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

test('Nativer Tap: der Dedup überlebt einen Neuladen der Seite', async ({ page }) => {
  // Der native Puffer hält das Ziel bis zu zwei Minuten und liefert erneut aus.
  // Verwirft Android in der Zeit die WebView, darf die frisch geladene Seite
  // NICHT ein zweites Mal springen.
  await page.goto('/');
  await page.evaluate(async () => {
    const mod: any = await import('/src/app/lib/notification-target.ts');
    const offInbox = mod.initNotificationTargetInbox();
    window.dispatchEvent(new CustomEvent('aregolandnative:notification-clicked', {
      detail: { target: '{"screen":"chat","chatId":"anna"}', tid: 2001 },
    }));
    await new Promise((r) => setTimeout(r, 50));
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
