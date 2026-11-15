/**
 * Rückzüge erreichen den Empfänger — Sendeseite des Weck-Rufs.
 *
 * Die Rückzugs-Handler in `use-calendar-sync-outbox.ts` müssen bei
 * fehlgeschlagenem Versand (Leitung steht nicht) das Paket in die Pending-
 * Queue legen UND den Empfänger wecken — sonst bleibt eine gelöschte geteilte
 * Aufgabe bzw. ein abgesagter Termin beim Empfänger unbegrenzt lange stehen:
 *
 *   - aregoland-send-task-invite-revoke     (Sender löscht geteilte Aufgabe)
 *   - aregoland-send-task-invite-decline    (Mitglied tritt aus)
 *   - aregoland-send-calendar-invite-cancel (Organizer sagt Termin ab)
 *   - aregoland-send-moment-revoke          (Autor zieht Kreis-Moment zurück;
 *     weckte vorher mit 'task' → „Neue Aufgabe" für eine Rücknahme)
 *
 * Der Weck-Typ MUSS `revoke` (STILL) sein: `task`/`calendar` zeigte dem
 * Empfänger „Neue Aufgabe"/„Neuer Termin" für eine gerade gelöschte Sache
 * (sw.ts `wakeupKindBody`, nativ `WakeupNotifier`).
 *
 * Läuft gegen die ECHTE App: der Hook ist in App.tsx gemountet, der P2P-Manager
 * hat zu den Test-Zielen keine Leitung → Versand schlägt real fehl, und der
 * abgefangene POST /push/wakeup ist der echte Weck-Ruf inkl. Signatur.
 */
import { test, expect, type Page } from '@playwright/test';

const TARGETS = ['WAKE-PEER-A', 'WAKE-PEER-B', 'WAKE-PEER-C', 'WAKE-PEER-D'] as const;

async function bootWithIdentity(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');
  // Die App erzeugt ihre Identität asynchron beim ersten Boot — auf sie WARTEN,
  // nicht schlafen (Muster wie room-delete-confirm.spec).
  await page.waitForFunction(() => !!localStorage.getItem('aregoland_identity'), undefined, { timeout: 20_000 });
  // While the welcome/consent page stands (privacy consent and an age level),
  // the app hands no identity to its background piece — the outbox does not
  // listen, and no revoke is ever sent. Agree the way the other specs do: with
  // the app's own functions (alltag-heute.spec.ts), then start again.
  await page.evaluate(async () => {
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'self' });
  });
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-menschen"]', { state: 'visible', timeout: 30_000 });
  await page.waitForTimeout(1500);
  const verstanden = page.locator('text=Verstanden').first();
  if (await verstanden.isVisible({ timeout: 3000 }).catch(() => false)) await verstanden.click();
}

test('Rückzugs-Handler wecken still (kind revoke) und puffern das Paket', async ({ page }) => {
  test.setTimeout(90_000);

  // Infrastruktur-Attrappe (im Dev fehlender Endpunkt): bedient NUR POST —
  // die einzige Frage-Art, die der echte /push/wakeup kennt (Gate-Regel).
  const wakeups: Array<{ kind?: string; target_device_id?: string }> = [];
  await page.route('**/push/wakeup', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const body = route.request().postDataJSON() as { kind?: string; target_device_id?: string };
    wakeups.push(body);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, pushed: 1, reveal: 'none' }),
    });
  });

  await bootWithIdentity(page);

  // Der Outbox-Hook hängt seine Listener erst beim App-Mount an — den ersten
  // Rückzug wiederholt feuern, bis sein Weck-Ruf ankommt (die Weck-Drossel
  // greift erst NACH dem ersten durchgelaufenen Aufruf; addTaskPending
  // dedupliziert, es entsteht also kein Doppel-Paket).
  await expect
    .poll(
      async () => {
        await page.evaluate((target) => {
          const me = JSON.parse(localStorage.getItem('aregoland_identity') || '{}').deviceId;
          window.dispatchEvent(new CustomEvent('aregoland-send-task-invite-revoke', {
            detail: {
              msg: { _t: 'task_invite_revoke', taskId: 'T-REVOKE', senderDeviceId: me, deletedAt: new Date().toISOString() },
              recipientDeviceIds: [target],
            },
          }));
        }, TARGETS[0]);
        return wakeups.some((w) => w.target_device_id === TARGETS[0]);
      },
      { timeout: 30_000, intervals: [500] },
    )
    .toBe(true);

  // Listener stehen — Austritt, Termin-Absage und Moment-Rückzug an je ein
  // eigenes Ziel (die Weck-Drossel arbeitet pro Ziel, die Ziele stören sich nicht).
  await page.evaluate((targets) => {
    const now = new Date().toISOString();
    const me = JSON.parse(localStorage.getItem('aregoland_identity') || '{}').deviceId;
    window.dispatchEvent(new CustomEvent('aregoland-send-task-invite-decline', {
      detail: {
        msg: { _t: 'task_invite_decline', taskId: 'T-DECLINE', deviceId: 'X-MEMBER', name: 'Test', updatedAt: now },
        recipientDeviceIds: [targets[1]],
      },
    }));
    window.dispatchEvent(new CustomEvent('aregoland-send-calendar-invite-cancel', {
      detail: { eventId: 'EV-CANCEL', inviteeDeviceIds: [targets[2]] },
    }));
    window.dispatchEvent(new CustomEvent('aregoland-send-moment-revoke', {
      detail: {
        msg: { _t: 'moment_revoke', momentId: 'M-REVOKE', authorDeviceId: me, deletedAt: now },
        recipientDeviceIds: [targets[3]],
      },
    }));
  }, TARGETS as unknown as string[]);

  await expect
    .poll(() => TARGETS.every((t) => wakeups.some((w) => w.target_device_id === t)), { timeout: 15_000 })
    .toBe(true);

  // Jeder der drei Rückzüge weckt STILL — nie 'task'/'calendar' („Neue Aufgabe"
  // für eine Löschung wäre eine falsche Meldung beim Empfänger).
  for (const target of TARGETS) {
    const mine = wakeups.filter((w) => w.target_device_id === target);
    expect(mine.length, `Weck-Ruf an ${target}`).toBeGreaterThanOrEqual(1);
    for (const w of mine) expect(w.kind, `Weck-Typ an ${target}`).toBe('revoke');
  }

  // Die Rücknahme selbst reist NICHT im Push (eiserne Regel) — sie wartet in
  // der Pending-Queue auf die P2P-Zustellung. Aufgaben und Termine liegen im
  // gemeinsamen Topf `delivery_order` (`aregoland_delivery_queue`, getrennt über
  // `family`), die Momente seit 4348c ebenso (Familie „circle") — gelesen über
  // `loadMomentPending`.
  const pending = await page.evaluate(async () => {
    const orders = JSON.parse(localStorage.getItem('aregoland_delivery_queue') || '[]') as Array<{
      family: string;
      order: { kind?: string };
    }>;
    const ofFamily = (family: string): string[] =>
      orders.filter((o) => o.family === family).map((o) => String(o.order?.kind));
    return {
      auftraege: orders.length,
      tasks: ofFamily('task'),
      calendar: ofFamily('calendar'),
      // 4348c: the moments' line queues moved into the shared pot too (family
      // „circle") — read through the app's own reader, not a storage key.
      moments: await (async () => {
        const m = await import('/src/app/lib/moments.ts');
        return m.listMomentPendingRooms().flatMap((room) => m.loadMomentPending(room).map((i) => i.kind));
      })(),
    };
  });
  // Erst die Gegenprobe, dann die Behauptung. Ein Schlüssel, den es nicht (mehr)
  // gibt, antwortet mit einer LEEREN Liste — und die liest sich Zeile für Zeile
  // wie „nichts gepuffert", also wie genau der Fehler, den dieser Lauf finden
  // soll. Beim Umzug der Warteschlangen in den Topf ist dieser Lauf schon einmal
  // darauf hereingefallen und hat den Deploy für alle angehalten (Fehler #128/#129).
  // Ohne diese Zeile stünde dort wieder nur „Received array: []" und niemand
  // sähe, dass gar nicht am richtigen Ort gemessen wurde.
  expect(pending.auftraege, 'der Zustell-Topf ist leer — dann misst unten nichts').toBeGreaterThan(0);
  expect(pending.tasks).toContain('task_invite_revoke');
  expect(pending.tasks).toContain('task_invite_decline');
  expect(pending.calendar).toContain('invite_cancel');
  expect(pending.moments).toContain('revoke');
});
