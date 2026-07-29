import { test, expect } from "@playwright/test";

// Der Anfragen-Sturm auf /support/replies — die Hälfte, die man nur im echten
// Browser sieht (924, aufgefallen bei 923).
//
// Der Hintergrund-Abruf in App.tsx fragte beim Start und dann jede Minute ALLE
// lokal gemerkten Anliegen GLEICHZEITIG ab (`Promise.all`). Auf Aras' Handy mit
// ~90 Anliegen waren das ~90 parallele Anfragen pro Takt, die sich gegenseitig
// stauten — und der Diagnose-Ring (240 Einträge) war nach drei Minuten voll
// damit, sodass die Ferndiagnose des eigentlichen Fehlers ins Leere lief.
//
// `tests/support-poll.smoke.mjs` nagelt den Planer fest; dieser Test nagelt fest,
// dass die App ihn auch BENUTZT: 90 gemerkte Anliegen → genau EIN Abruf beim
// Start. Fällt er, ist der Sturm in App.tsx zurück.
//
// Gegenprobe vor dem Eintragen: in App.tsx zurück auf
// `Promise.all(loadSupportTickets().map(refreshSupportTicket))` → rot (90 statt 1).

test("Hintergrund-Abruf: 90 gemerkte Anliegen ergeben EINEN Abruf, keinen Sturm", async ({ page }) => {
  const tickets = Array.from({ length: 90 }, (_, i) => ({
    issueNumber: i + 1,
    token: `token-${i + 1}`,
    state: "open",
    messages: [{ id: "m1", from: "me", text: "Hallo", ts: new Date().toISOString() }],
    lastTeamId: 0,
    updatedAt: new Date().toISOString(),
  }));
  await page.addInitScript((list) => {
    localStorage.setItem("aregoland_support_tickets", JSON.stringify(list));
  }, tickets);

  const asked: number[] = [];
  await page.route("**/support/replies*", async (route) => {
    asked.push(Number(new URL(route.request().url()).searchParams.get("issue_number")));
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, state: "open", replies: [] }),
    });
  });

  await page.goto("/");
  // Der Abruf läuft direkt beim Aufbau los; großzügig warten, damit ein Sturm
  // auch wirklich Zeit hätte, sich zu zeigen.
  await page.waitForTimeout(6000);

  expect(asked.length, `Abrufe beim Start: ${asked.length} (vor 924: ~90)`).toBeLessThanOrEqual(1);
});
