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
