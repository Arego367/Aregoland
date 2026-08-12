import { test, expect } from '@playwright/test';

// Der Erinnerungs-Plan muss OHNE Service Worker auf dem Gerät landen.
//
// Warum das ein eigener Test ist: Genau hier war die Erinnerung in unseren
// eigenen Apps still tot. Den Plan schrieb ausschließlich der Service Worker
// (per `postMessage` an ihn). In der Android-Hülle gibt es die Schnittstelle
// gar nicht, im eingebetteten Bundle wird bewusst keiner registriert — also
// wurde nie etwas geplant, nichts in die Hülle gespiegelt, nichts an den Server
// gemeldet. Es stürzte nichts ab; es kam nur nie eine Erinnerung.
//
// Der Test macht genau diesen Zustand nach (kein Service Worker) und prüft die
// Wirkung dort, wo sie zählt: im lokalen Speicher, den Hülle und Wecker lesen.

/** Liest den Plan direkt aus dem geteilten IndexedDB (wie Hülle und SW es tun). */
const READ_PLAN = `
  new Promise((resolve) => {
    const req = indexedDB.open('aregoland_reminders', 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('reminders')) db.createObjectStore('reminders', { keyPath: 'eventId' });
    };
    req.onerror = () => resolve([]);
    req.onsuccess = () => {
      const all = req.result.transaction('reminders', 'readonly').objectStore('reminders').getAll();
      all.onsuccess = () => resolve(all.result ?? []);
      all.onerror = () => resolve([]);
    };
  })
`;

test('Ohne Service Worker landet der Plan trotzdem auf dem Gerät', async ({ page }) => {
  await page.goto('/');

  // Den Zustand unserer eigenen Apps herstellen: kein Service Worker.
  await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return;
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map((r) => r.unregister()));
  });

  const inZweiStunden = new Date(Date.now() + 2 * 60 * 60_000);
  const datum = `${inZweiStunden.getFullYear()}-${String(inZweiStunden.getMonth() + 1).padStart(2, '0')}-${String(inZweiStunden.getDate()).padStart(2, '0')}`;
  const uhrzeit = `${String(inZweiStunden.getHours()).padStart(2, '0')}:${String(inZweiStunden.getMinutes()).padStart(2, '0')}`;

  const geplant = await page.evaluate(async ({ datum, uhrzeit, readPlan }) => {
    const mod: any = await import('/src/app/lib/reminder-scheduler.ts');
    await mod.scheduleReminder({
      id: 'ev-907',
      title: 'Zahnarzt',
      date: datum,
      startTime: uhrzeit,
      duration: '30min',
      reminders: [{ preset: '1h' }],
    });
    return await eval(readPlan);
  }, { datum, uhrzeit, readPlan: READ_PLAN });

  expect(geplant).toHaveLength(1);
  expect(geplant[0].eventId).toBe('ev-907');
  expect(geplant[0].title).toBe('Termin: Zahnarzt');
  // Eine Stunde vor dem Termin, also in ungefähr einer Stunde.
  const inEinerStunde = Date.now() + 60 * 60_000;
  expect(Math.abs(geplant[0].fireAt - inEinerStunde)).toBeLessThan(5 * 60_000);

  // Und wieder weg, wenn der Termin gelöscht wird — sonst klingelte eine
  // Erinnerung zu einem Termin, den es nicht mehr gibt.
  const nachAbsage = await page.evaluate(async ({ readPlan }) => {
    const mod: any = await import('/src/app/lib/reminder-scheduler.ts');
    await mod.cancelReminder('ev-907');
    return await eval(readPlan);
  }, { readPlan: READ_PLAN });

  expect(nachAbsage).toEqual([]);
});

test('Eine Aufgaben-Erinnerung räumt sich über die Vorsilbe ab', async ({ page }) => {
  await page.goto('/');

  await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return;
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map((r) => r.unregister()));
  });

  // Wiederkehrende Aufgabe: mehrere Vorkommen, jedes mit eigener Kennung
  // (`task-rem:<id>:<datum>`). Das Abräumen lief früher Tag für Tag über ein
  // festes Fenster — was außerhalb lag, blieb liegen. Jetzt trägt die Vorsilbe.
  const morgen = new Date(Date.now() + 24 * 60 * 60_000);
  const datum = `${morgen.getFullYear()}-${String(morgen.getMonth() + 1).padStart(2, '0')}-${String(morgen.getDate()).padStart(2, '0')}`;

  const result = await page.evaluate(async ({ datum, readPlan }) => {
    const mod: any = await import('/src/app/lib/reminder-scheduler.ts');
    const task = {
      id: 't-907',
      title: 'Müll rausbringen',
      status: 'open',
      dueDate: datum,
      reminder: { atMinutes: 9 * 60 },
      recurrence: 'FREQ=DAILY',
      createdAt: new Date().toISOString(),
    };
    await mod.scheduleTaskReminder(task);
    const nachPlanen: any[] = await eval(readPlan);
    await mod.cancelTaskReminder('t-907');
    const nachAbraeumen: any[] = await eval(readPlan);
    return { geplant: nachPlanen.length, uebrig: nachAbraeumen.length, kennungen: nachPlanen.map((r) => r.eventId) };
  }, { datum, readPlan: READ_PLAN });

  expect(result.geplant).toBeGreaterThan(1); // mehrere Vorkommen
  expect(result.kennungen.every((k: string) => k.startsWith('task-rem:t-907:'))).toBe(true);
  expect(result.uebrig).toBe(0);
});

// ── Support #101: nichts planen, was der Nutzer nie eingeschaltet hat ─────────

test('Ein Termin ohne eingeschaltete Erinnerung wird nicht geplant', async ({ page }) => {
  await page.goto('/');

  await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return;
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map((r) => r.unregister()));
  });

  // Der Kern des Fehlers: Ein Termin, dem das Erinnerungs-Feld ganz fehlt (aus
  // einem Import, von einem älteren Stand, vom Zweitgerät). Die Prüfung lautete
  // `preset !== 'none'` — und `undefined !== 'none'` ist wahr. Der Termin galt
  // damit als „Erinnerung an", bekam mangels Vorlaufzeit 0 ms und hätte exakt
  // zur Startzeit geklingelt, obwohl nie jemand etwas eingeschaltet hat.
  const inZweiStunden = new Date(Date.now() + 2 * 60 * 60_000);
  const datum = `${inZweiStunden.getFullYear()}-${String(inZweiStunden.getMonth() + 1).padStart(2, '0')}-${String(inZweiStunden.getDate()).padStart(2, '0')}`;
  const uhrzeit = `${String(inZweiStunden.getHours()).padStart(2, '0')}:${String(inZweiStunden.getMinutes()).padStart(2, '0')}`;

  const plan = await page.evaluate(async ({ datum, uhrzeit, readPlan }) => {
    const mod: any = await import('/src/app/lib/reminder-scheduler.ts');
    const basis = { date: datum, startTime: uhrzeit, duration: '30min' };
    await mod.scheduleReminder({ ...basis, id: 'ev-1040-ohne-feld', title: 'Ohne Feld' });
    await mod.scheduleReminder({ ...basis, id: 'ev-1040-none', title: 'Ausgeschaltet', reminder: 'none' });
    await mod.scheduleReminder({ ...basis, id: 'ev-1040-leer', title: 'Leere Liste', reminder: 'none', reminders: [] });
    await mod.scheduleReminder({ ...basis, id: 'ev-1040-nur-none', title: 'Liste nur aus', reminders: [{ preset: 'none' }] });
    return await eval(readPlan);
  }, { datum, uhrzeit, readPlan: READ_PLAN });

  expect(plan).toEqual([]);
});

test('Der tägliche Anstupser wird nur bei eingeschaltetem Schalter geplant', async ({ page }) => {
  await page.goto('/');

  await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return;
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map((r) => r.unregister()));
  });

  const result = await page.evaluate(async ({ readPlan }) => {
    const mod: any = await import('/src/app/lib/reminder-scheduler.ts');
    const notif: any = await import('/src/app/lib/notif-settings.ts');
    const task = {
      id: 't-1040',
      title: 'Steuererklärung',
      status: 'open',
      createdAt: new Date().toISOString(),
    };

    // 1) Frisches Konto: der Schalter ist aus, also darf nichts geplant werden.
    localStorage.removeItem('aregoland_notifications');
    await mod.scheduleTaskNudge(task);
    const ausgeschaltet: any[] = await eval(readPlan);

    // 2) Bewusst eingeschaltet → der Anstupser kommt.
    notif.saveNotifSettings({ ...notif.loadNotifSettings(), taskNudges: true });
    await mod.scheduleTaskNudge(task);
    const eingeschaltet: any[] = await eval(readPlan);

    // 3) Wieder aus: `rescheduleAllTaskNudges` muss auch das räumen, was schon
    //    im Plan liegt — sonst klingelt der Android-Wecker weiter, obwohl der
    //    Nutzer abgeschaltet hat (genau der Fall aus Support #101, wo der Plan
    //    gefüllt war, bevor es den Schalter überhaupt gab).
    notif.saveNotifSettings({ ...notif.loadNotifSettings(), taskNudges: false });
    await mod.rescheduleAllTaskNudges([task]);
    const wiederAus: any[] = await eval(readPlan);

    return {
      ausgeschaltet: ausgeschaltet.length,
      eingeschaltet: eingeschaltet.length,
      kennungen: eingeschaltet.map((r) => r.eventId),
      wiederAus: wiederAus.length,
    };
  }, { readPlan: READ_PLAN });

  expect(result.ausgeschaltet).toBe(0);
  expect(result.eingeschaltet).toBeGreaterThan(0);
  expect(result.kennungen.every((k: string) => k.startsWith('task:t-1040:'))).toBe(true);
  expect(result.wiederAus).toBe(0);
});

// Ein Termin, den ich nur FÜR ANDERE gestellt habe (5.66, `organizerAttending:
// false`), ist keiner von mir — er darf mich nicht erinnern. Und wenn ich mich
// an einem bestehenden Termin nachträglich austrage, muss der schon geplante
// Satz mit weggehen; sonst klingelt er weiter, obwohl ich nicht mehr dabei bin.
test('Nur für andere gestellt: keine eigene Erinnerung', async ({ page }) => {
  await page.goto('/');

  await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return;
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map((r) => r.unregister()));
  });

  const gleich = new Date(Date.now() + 2 * 60 * 60_000);
  const datum = `${gleich.getFullYear()}-${String(gleich.getMonth() + 1).padStart(2, '0')}-${String(gleich.getDate()).padStart(2, '0')}`;
  const uhrzeit = `${String(gleich.getHours()).padStart(2, '0')}:${String(gleich.getMinutes()).padStart(2, '0')}`;

  const result = await page.evaluate(async ({ datum, uhrzeit, readPlan }) => {
    const mod: any = await import('/src/app/lib/reminder-scheduler.ts');
    const basis = {
      id: 'ev-1044',
      title: 'Zähne putzen',
      date: datum,
      startTime: uhrzeit,
      duration: '30min',
      reminders: [{ preset: '1h' }],
    };

    // 1) Von vornherein ohne mich → gar nichts im Plan.
    await mod.scheduleReminder({ ...basis, organizerAttending: false });
    const nieGeplant: any[] = await eval(readPlan);

    // 2) Mit mir → normal geplant.
    await mod.scheduleReminder(basis);
    const mitMir: any[] = await eval(readPlan);

    // 3) Nachträglich ausgetragen → der geplante Satz muss weg sein.
    await mod.scheduleReminder({ ...basis, organizerAttending: false });
    const nachAustragen: any[] = await eval(readPlan);

    return {
      nieGeplant: nieGeplant.length,
      mitMir: mitMir.length,
      nachAustragen: nachAustragen.length,
    };
  }, { datum, uhrzeit, readPlan: READ_PLAN });

  expect(result.nieGeplant).toBe(0);
  expect(result.mitMir).toBe(1);
  expect(result.nachAustragen).toBe(0);
});

// ── Mehrtägige Termine (5.4.4): jeden Tag erinnern ───────────────────────────

test('Eine Spanne erinnert an JEDEM ihrer Tage', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return;
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map((r) => r.unregister()));
  });

  // Schulung über drei Tage, 9–17 Uhr, Erinnerung 30 Min vorher → drei Mal
  // 8:30. Nur am ersten Morgen erinnert zu werden wäre der halbe Nutzen: an Tag
  // zwei und drei fährt man genauso hin.
  const result = await page.evaluate(async ({ readPlan }) => {
    const mod: any = await import('/src/app/lib/reminder-scheduler.ts');
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const plus = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
    const schulung = {
      id: 'ev-1062-span',
      title: 'Schulung',
      date: plus(3),
      endDate: plus(5),
      startTime: '09:00',
      duration: 'custom',
      customDurationMinutes: 480,
      reminders: [{ preset: '30min' }],
    };
    await mod.scheduleReminder(schulung);
    const geplant: any[] = await eval(readPlan);

    // Fällt ein Tag aus (5.25), darf er auch nicht mehr wecken.
    await mod.cancelReminder('ev-1062-span');
    await mod.scheduleReminder({ ...schulung, exdates: [plus(4)] });
    const mitAusfall: any[] = await eval(readPlan);

    await mod.cancelReminder('ev-1062-span');
    const nachAbsage: any[] = await eval(readPlan);

    return {
      tage: geplant.map((r) => r.eventId).sort(),
      zeiten: geplant.map((r) => new Date(r.fireAt).getHours() * 60 + new Date(r.fireAt).getMinutes()),
      mitAusfall: mitAusfall.length,
      nachAbsage: nachAbsage.length,
      erwartet: [plus(3), plus(4), plus(5)].map((d) => `ev-1062-span:${d}:r0`).sort(),
    };
  }, { readPlan: READ_PLAN });

  expect(result.tage).toEqual(result.erwartet);
  // Jeweils 30 Minuten vor 9 Uhr.
  expect(result.zeiten).toEqual([8 * 60 + 30, 8 * 60 + 30, 8 * 60 + 30]);
  expect(result.mitAusfall, 'ausgefallener Tag weckt weiter').toBe(2);
  expect(result.nachAbsage).toBe(0);
});

test('Der Auslauf nach Mitternacht weckt nicht noch einmal', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return;
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map((r) => r.unregister()));
  });

  // Nachtschicht 20:00–06:00 über zwei Tage: geweckt wird zu den beiden
  // Anfängen (abends), nicht zu den Stücken, die nur auslaufen. Sonst klingelte
  // es um halb sechs morgens „gleich geht es los", während man mitten drin ist.
  const result = await page.evaluate(async ({ readPlan }) => {
    const mod: any = await import('/src/app/lib/reminder-scheduler.ts');
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const plus = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
    await mod.scheduleReminder({
      id: 'ev-1062-nacht',
      title: 'Nachtschicht',
      date: plus(3),
      endDate: plus(5),
      startTime: '20:00',
      duration: 'custom',
      customDurationMinutes: 600,
      reminders: [{ preset: '30min' }],
    });
    const geplant: any[] = await eval(readPlan);
    await mod.cancelReminder('ev-1062-nacht');
    return {
      anzahl: geplant.length,
      zeiten: geplant.map((r) => new Date(r.fireAt).getHours()).sort((a: number, b: number) => a - b),
    };
  }, { readPlan: READ_PLAN });

  // Zwei Nächte (3.→4. und 4.→5.), je einmal um 19:30.
  expect(result.anzahl).toBe(2);
  expect(result.zeiten).toEqual([19, 19]);
});

test('Ein einzelner Termin behält seine schlichte Kennung', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return;
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map((r) => r.unregister()));
  });

  // Ohne Spanne und ohne Wiederholung bleibt es beim Bestands-Schema (nackte
  // Kennung). Sonst fänden ältere Stände ihre eigenen Einträge nicht wieder.
  const result = await page.evaluate(async ({ readPlan }) => {
    const mod: any = await import('/src/app/lib/reminder-scheduler.ts');
    const inZwei = new Date(Date.now() + 2 * 60 * 60_000);
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    await mod.scheduleReminder({
      id: 'ev-1062-einzel',
      title: 'Zahnarzt',
      date: iso(inZwei),
      startTime: `${String(inZwei.getHours()).padStart(2, '0')}:${String(inZwei.getMinutes()).padStart(2, '0')}`,
      duration: '30min',
      reminders: [{ preset: '1h' }],
    });
    const geplant: any[] = await eval(readPlan);
    await mod.cancelReminder('ev-1062-einzel');
    return geplant.map((r) => r.eventId);
  }, { readPlan: READ_PLAN });

  expect(result).toEqual(['ev-1062-einzel']);
});
