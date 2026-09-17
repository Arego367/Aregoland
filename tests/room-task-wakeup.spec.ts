/**
 * Räume-Aufgaben wecken offline-Mitglieder — Sendeseite des Weck-Rufs (858).
 *
 * Die Räume-Aufgaben-Sender in `use-calendar-sync-outbox.ts` müssen bei
 * fehlgeschlagenem Direkt-Versand (Leitung steht nicht) das Paket in die
 * Räume-Aufgaben-Outbox legen UND den Empfänger wecken — sonst erreicht eine
 * neue/geänderte/gelöschte Raum-Aufgabe ein offline-Mitglied erst beim nächsten
 * zufälligen P2P-Treffen (beim Löschen bleibt der Eintrag unbegrenzt stehen,
 * gleiche Folge wie bei den Alltag-Rückzügen, 820):
 *
 *   - aregoland-send-room-task-upsert   (neue/geänderte Raum-Aufgabe)  → 'task'
 *   - aregoland-send-room-task-comment  (Kommentar an einer Aufgabe)   → 'task'
 *   - aregoland-send-room-task-remove   (Aufgabe gelöscht)             → 'revoke'
 *
 * Der Rückzug (`room_task_remove`) MUSS STILL wecken (`revoke`): 'task' zeigte
 * dem Empfänger „Neue Aufgabe" für eine gerade gelöschte — falsche Meldung
 * (gleiche Regel wie Termin-Absage/Aufgaben-Rückzug/Moment-Rücknahme). Der
 * Weck-Ruf selbst ist inhaltsfrei; ob der Empfänger eine SICHTBARE Meldung baut,
 * entscheidet dort die Haus-/Raum-Stumm-Einstellung (Synchronisieren ≠ Ping).
 *
 * Läuft gegen die ECHTE App: der Hook ist in App.tsx gemountet, der P2P-Manager
 * hat zu den Test-Zielen keine Leitung → Versand schlägt real fehl, und der
 * abgefangene POST /push/wakeup ist der echte Weck-Ruf inkl. Signatur.
 */
import { test, expect, type Page } from '@playwright/test';

const TARGETS = ['ROOMTASK-PEER-A', 'ROOMTASK-PEER-B', 'ROOMTASK-PEER-C'] as const;

async function bootWithIdentity(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');
  // Die App erzeugt ihre Identität asynchron beim ersten Boot — auf sie WARTEN,
  // nicht schlafen (Muster wie revoke-wakeup.spec).
  await page.waitForFunction(() => !!localStorage.getItem('aregoland_identity'), undefined, { timeout: 20_000 });
  await page.waitForTimeout(1500);
  const verstanden = page.locator('text=Verstanden').first();
  if (await verstanden.isVisible({ timeout: 3000 }).catch(() => false)) await verstanden.click();
}

test('Räume-Aufgaben-Sender wecken den offline-Empfänger und puffern das Paket', async ({ page }) => {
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
  // Upsert wiederholt feuern, bis sein Weck-Ruf ankommt (die Weck-Drossel greift
  // erst NACH dem ersten durchgelaufenen Aufruf; addRoomTaskPending dedupliziert
  // per spaceId:taskId, es entsteht also kein Doppel-Paket).
  await expect
    .poll(
      async () => {
        await page.evaluate((target) => {
          window.dispatchEvent(new CustomEvent('aregoland-send-room-task-upsert', {
            detail: {
              msg: {
                _t: 'room_task_upsert',
                spaceId: 'SP-WAKE',
                task: { id: 'RT-UPSERT', title: 'Test', spaceId: 'SP-WAKE', updatedAt: new Date().toISOString() },
              },
              recipientDeviceIds: [target],
            },
          }));
        }, TARGETS[0]);
        return wakeups.some((w) => w.target_device_id === TARGETS[0]);
      },
      { timeout: 30_000, intervals: [500] },
    )
    .toBe(true);

  // Listener stehen — Kommentar und Rückzug an je ein eigenes Ziel (die
  // Weck-Drossel arbeitet pro Ziel, die Ziele stören sich nicht).
  await page.evaluate((targets) => {
    const now = new Date().toISOString();
    window.dispatchEvent(new CustomEvent('aregoland-send-room-task-comment', {
      detail: {
        msg: {
          _t: 'room_task_comment',
          spaceId: 'SP-WAKE',
          comment: { id: 'C-WAKE', roomTaskId: 'RT-COMMENT', text: 'Test', createdAt: now },
        },
        recipientDeviceIds: [targets[1]],
      },
    }));
    window.dispatchEvent(new CustomEvent('aregoland-send-room-task-remove', {
      detail: {
        msg: { _t: 'room_task_remove', spaceId: 'SP-WAKE', taskId: 'RT-REMOVE', removedAt: now },
        recipientDeviceIds: [targets[2]],
      },
    }));
  }, TARGETS as unknown as string[]);

  await expect
    .poll(() => TARGETS.every((t) => wakeups.some((w) => w.target_device_id === t)), { timeout: 15_000 })
    .toBe(true);

  // upsert + comment wecken mit 'task' (generische „Neue Aufgabe"-Meldung
  // erlaubt); der Rückzug weckt STILL mit 'revoke'.
  const kindFor = (target: string): string[] =>
    wakeups.filter((w) => w.target_device_id === target).map((w) => w.kind ?? '');
  expect(kindFor(TARGETS[0]), 'Weck-Typ Upsert').toContain('task');
  expect(kindFor(TARGETS[1]), 'Weck-Typ Kommentar').toContain('task');
  const removeKinds = kindFor(TARGETS[2]);
  expect(removeKinds.length, 'Weck-Ruf für Rückzug').toBeGreaterThanOrEqual(1);
  for (const k of removeKinds) expect(k, 'Rückzug weckt STILL').toBe('revoke');

  // Die Aufgabe/Löschung/der Kommentar selbst reist NICHT im Push (eiserne
  // Regel) — sie warten in der Räume-Aufgaben-Outbox auf die P2P-Zustellung.
  const pending = await page.evaluate(() =>
    Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) as string) /* not Object.keys: behind the device vault (0.88) that lists sealed names */
      .filter((k) => k.startsWith('aregoland_room_tasks_pending_'))
      .flatMap((k) => (JSON.parse(localStorage.getItem(k) || '[]') as Array<{ kind: string }>).map((i) => i.kind)),
  );
  expect(pending).toContain('room_task_upsert');
  expect(pending).toContain('room_task_comment');
  expect(pending).toContain('room_task_remove');
});
