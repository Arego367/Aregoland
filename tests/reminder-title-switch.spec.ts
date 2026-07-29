import { test, expect } from '@playwright/test';

// Der Schalter „Termin-Namen in der Erinnerung zeigen".
//
// Aras' Vorgabe: „Beide Varianten müssen sauber funktionieren. Standard immer
// ausgeschaltet." Genau das ist hier abgesichert — der Standard, weil ein
// unbemerkt auf „an" stehender Schalter Termin-Namen auf fremde Sperrbildschirme
// brächte, und beide Stellungen, weil der Schalter sonst wirkungslos wäre.

test('Standard ist AUS — auch für Bestandskonten und Kinder', async ({ page }) => {
  await page.goto('/');

  const result = await page.evaluate(async () => {
    const mod: any = await import('/src/app/lib/notif-settings.ts');
    const safe: any = await import('/src/app/lib/child-safe-defaults.ts');
    const out: any = {};

    // Frisches Konto — nichts gespeichert.
    localStorage.removeItem('aregoland_notifications');
    out.frisch = mod.loadNotifSettings().reminderTitle;

    // Bestandskonto: Der Schalter gab es noch nicht, als es gespeichert wurde.
    // Er darf nicht plötzlich „an" sein, nur weil das Feld fehlt.
    localStorage.setItem('aregoland_notifications', JSON.stringify({ push: true, messages: true, sounds: true }));
    out.bestand = mod.loadNotifSettings().reminderTitle;

    // Kind-Konto: alles aus.
    out.kind = safe.SAFE_CHILD_NOTIF.reminderTitle;

    out.default = mod.NOTIF_SETTINGS_DEFAULTS.reminderTitle;
    localStorage.removeItem('aregoland_notifications');
    return out;
  });

  expect(result).toEqual({ frisch: false, bestand: false, kind: false, default: false });
});

test('Beide Stellungen: der Schalter wird gespeichert und wieder gelesen', async ({ page }) => {
  await page.goto('/');

  const result = await page.evaluate(async () => {
    const mod: any = await import('/src/app/lib/notif-settings.ts');
    const out: any = {};

    const base = mod.loadNotifSettings();
    mod.saveNotifSettings({ ...base, reminderTitle: true });
    out.nachEin = mod.loadNotifSettings().reminderTitle;

    mod.saveNotifSettings({ ...base, reminderTitle: false });
    out.nachAus = mod.loadNotifSettings().reminderTitle;

    localStorage.removeItem('aregoland_notifications');
    return out;
  });

  expect(result).toEqual({ nachEin: true, nachAus: false });
});

// Der Kern: Was WIRKT der Schalter? Ein Speichern-und-Lesen-Test allein wäre
// wertlos — kippte jemand die Bedingung im Spiegel, bliebe er grün, während der
// Termin-Name bei AUSgeschaltetem Schalter auf dem Sperrbildschirm stünde.
// Darum hier die Entscheidung selbst, an der echten Funktion.
test('Schalter AUS spiegelt keine Namen — aber die Zeitpunkte, sonst klingelt nichts', async ({ page }) => {
  await page.goto('/');

  const result = await page.evaluate(async () => {
    const mod: any = await import('/src/app/lib/reminder-sync.ts');
    const upcoming = [
      { eventId: 'ev-42:2026-07-14:r0', title: 'Termin: Zahnarzt', body: '10:00 Uhr', fireAt: 2_000_000 },
      { eventId: 'ev-7', title: 'Termin: Oma anrufen', body: '11:00 Uhr', fireAt: 1_000_000 },
    ];
    return {
      aus: mod.buildNativeReminderPayload(upcoming, false),
      an: mod.buildNativeReminderPayload(upcoming, true),
    };
  });

  // AUS: kein Titel, kein Text — nichts Lesbares verlässt den lokalen Speicher.
  // Die Einträge selbst müssen aber ankommen: Aus ihnen stellt die Hülle ihre
  // Wecker (Erinnerung ohne Netz). Eine leere Liste hieße hier: keine
  // Erinnerung mehr, sobald der Schalter aus ist.
  expect(result.aus).toHaveLength(2);
  expect(result.aus.map((e: any) => e.title)).toEqual(['', '']);
  expect(result.aus.map((e: any) => e.body)).toEqual(['', '']);
  expect(result.aus.map((e: any) => e.fireAt)).toEqual([1_000_000, 2_000_000]);

  // AN: beide Termine, die nächste zuerst, je mit aufgelöstem Sprung-Ziel.
  expect(result.an).toHaveLength(2);
  expect(result.an[0].title).toBe('Termin: Oma anrufen'); // fireAt 1_000_000 < 2_000_000
  expect(result.an[1].title).toBe('Termin: Zahnarzt');
  expect(JSON.parse(result.an[1].target)).toEqual({ screen: 'calendar', eventId: 'ev-42', date: '2026-07-14' });
});

test('Der Schalter hängt NICHT an der Chat-Vorschau', async ({ page }) => {
  await page.goto('/');

  // Die Kopplung, die hier entfernt wurde, saß im Spiegel — nicht im Speichern.
  // Darum an der echten Funktion prüfen: Bei „nichts zeigen" (der Zustand fast
  // aller Konten, weil die Chat-Vorschau an FSK-18 hängt) muss der Schalter
  // trotzdem greifen. Sonst wäre die ganze Änderung für die meisten wirkungslos.
  const result = await page.evaluate(async () => {
    const sync: any = await import('/src/app/lib/reminder-sync.ts');
    const content: any = await import('/src/app/lib/notif-content.ts');

    content.saveNotifContentSettings({ ...content.loadNotifContentSettings(), chat_preview: 'none' });
    const chatPreview = content.effectiveChatPreviewLevel();
    const upcoming = [{ eventId: 'ev-1', title: 'Termin: Zahnarzt', body: '10:00', fireAt: 1_000 }];
    const gespiegelt = sync.buildNativeReminderPayload(upcoming, true).length;

    localStorage.removeItem('aregoland_notif_content');
    return { chatPreview, gespiegelt };
  });

  expect(result.chatPreview).toBe('none'); // die Vorbedingung steht wirklich
  expect(result.gespiegelt).toBe(1); // … und der Schalter greift trotzdem
});
