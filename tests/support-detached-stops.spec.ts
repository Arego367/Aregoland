import { test, expect, type Page } from "@playwright/test";

/**
 * 2043 — Ein verschollenes Anliegen hört im Support-Chat auf zu fragen, und der
 * Chat erreicht den Zustand „Ruht" aus eigener Kraft (2 Account Module.md 2.3.1.3).
 *
 * Warum es diesen Test gibt: Der Chat pollt sein Anliegen SELBST (25 s), und sein
 * Fehlschlag-Zweig war ein blankes `if (!res.ok) return` — weder Versuch noch
 * Fehlgriff wurden vermerkt. Ein Anliegen, dessen Antwort-Schlüssel abgelaufen ist
 * (30-Tage-Frist), lief damit alle 25 s in denselben 404, der nie ein anderer wird,
 * und der Hinweis „Ruht" erschien im offenen Chat nie aus eigener Kraft — nur der
 * Hintergrund-Abruf konnte den Zähler hochbringen. Genau so ein Dauer-404 stand in
 * der Ferndiagnose zu Support #129 (15× in zwölf Minuten, kein einziger 200 dazwischen).
 *
 * Beide Fälle beginnen im KAPUTTEN Zustand, nicht im geheilten: Fall 1 bei bereits
 * verschollen, Fall 2 einen Fehlgriff davor. Wer erst wartet, bis der Zähler von
 * selbst oben steht, hat den Fehler aus dem Test herausgeschrieben.
 *
 * NICHT OFFENSICHTLICH — warum `checkedAt` frisch ist, obwohl das Anliegen alt ist:
 * Auf derselben Seite läuft die echte App mit ihrem Hintergrund-Abruf (2.3.1.2), und
 * der fragt dasselbe Anliegen auf demselben Pfad. Mit altem `checkedAt` wäre es laut
 * Takt-Planer fällig, und in der Abruf-Zahl stünde ein Abruf, den gar nicht der Chat
 * gemacht hat — die erste Fassung dieses Tests ist genau darüber gefallen. Ein
 * frischer Vermerk (Takt 6 h) hält den Hintergrund-Abruf still; der Chat pollt
 * unabhängig davon, gemessen wird also allein er.
 *
 * Gegenproben, gemessen (jede einzeln, Datei danach gegen die gesunde Fassung
 * verglichen — ein gestapelter Mutant misst nichts):
 *   • Riegel VOR dem Abruf entfernt → Fall 1 rot (ein Abruf statt keinem), Fall 2 grün.
 *   • Fehlschlag-Zweig zurück auf `if (!res.ok || cancelled) return;` → Fall 2 rot
 *     (kein Hinweis), Fall 1 grün — der Riegel trägt ihn allein.
 *   • Beides zurückgebaut (die Fassung vor 2043) → beide Fälle rot.
 * Was KEIN Mutant zeigt und deshalb hier steht statt als Behauptung im Test: Lässt
 * man nur `stop()` nach dem dritten Fehlgriff weg, bleibt alles grün — der Riegel vor
 * dem Abruf fängt den nächsten Takt ab. Die beiden sind Gürtel und Hosenträger, und
 * gemessen wird hier der Gürtel.
 */

const HOST = "#support-attach-host";
const TICKETS_KEY = "aregoland_support_tickets";
const ISSUE = 5151;
const RUHT = /Dieses Anliegen ruht\./;
/** Der Zeitpunkt, auf den die Uhr der Seite gestellt wird. */
const JETZT = "2026-09-17T20:00:00.000Z";

/** Ein offen dastehendes Anliegen mit so vielen Fehlgriffen wie angegeben. */
const ticketStorage = (misses: number): Record<string, string> => ({
  [TICKETS_KEY]: JSON.stringify([
    {
      issueNumber: ISSUE,
      token: "t-2043",
      state: "open",
      lastTeamId: 0,
      // Alt genug für den 6-h-Takt, frisch gefragt genug, dass der
      // Hintergrund-Abruf es nicht für fällig hält (siehe Kopf).
      updatedAt: "2026-08-01T10:00:00.000Z",
      misses,
      checkedAt: Date.parse(JETZT) - 60_000,
      messages: [{ id: "me-1", from: "me", text: "Der Kalender zeigt den falschen Tag.", ts: "2026-08-01T09:00:00.000Z" }],
    },
  ]),
});

/**
 * Der Server kennt den Schlüssel nicht mehr. Zählt mit, WIE OFT gefragt wurde —
 * das ist die eigentliche Messung: eine Frage, auf die nie eine andere Antwort
 * kommt, darf nicht im Takt wiederholt werden.
 */
async function stub404(page: Page, counter: { n: number }): Promise<void> {
  await page.route("**/support/replies**", (route) => {
    counter.n += 1;
    return route.fulfill({
      status: 404,
      contentType: "application/json",
      body: JSON.stringify({ error: "not_found" }),
    });
  });
}

/** Seite mit fester Uhr, gemerktem Anliegen und totem Antwort-Schlüssel aufbauen. */
async function aufbauen(page: Page, misses: number, counter: { n: number }): Promise<void> {
  await page.clock.install({ time: new Date(JETZT) });
  await stub404(page, counter);
  await page.addInitScript(
    (s) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v as string); },
    ticketStorage(misses),
  );
  await page.goto("/");
  await page.evaluate(
    async (o) => {
      const m = await import("/tests/support-attach-settings.mount.ts");
      await m.mount(o);
    },
    { language: "de", initialIssueNumber: ISSUE } as never,
  );
  await page.waitForSelector(`${HOST} button`, { state: "visible" });
}

test.describe("2043 — verschollenes Anliegen hört auf zu fragen", () => {
  test("bereits verschollen: der Chat fragt gar nicht erst", async ({ page }) => {
    const zaehler = { n: 0 };
    await aufbauen(page, 3, zaehler);

    // Der Hinweis steht sofort — der Zähler stand schon oben, als der Chat aufging.
    await expect(page.locator(HOST).getByText(RUHT)).toBeVisible();

    // Und es ging KEINE Frage raus. Großzügig warten, damit ein Abruf Zeit hätte.
    await page.waitForTimeout(3000);
    expect(zaehler.n, `Abrufe auf einem verschollenen Anliegen: ${zaehler.n} (erwartet 0)`).toBe(0);
  });

  test("der dritte Fehlgriff legt den Faden im offenen Chat still", async ({ page }) => {
    const zaehler = { n: 0 };
    await aufbauen(page, 2, zaehler);

    // Ein Abruf, ein 404 — und damit der dritte Fehlgriff: der Chat zeigt „Ruht",
    // ohne dass der Hintergrund-Abruf ihm dabei helfen musste.
    await expect(page.locator(HOST).getByText(RUHT)).toBeVisible();
    expect(zaehler.n, `Abrufe bis zum dritten Fehlgriff: ${zaehler.n} (erwartet 1)`).toBe(1);

    // Drei 25-s-Takte weiter: es darf keine einzige Frage mehr rausgegangen sein.
    await page.clock.fastForward(80_000);
    await page.waitForTimeout(500);
    expect(zaehler.n, `Abrufe nach drei weiteren Takten: ${zaehler.n} (erwartet weiter 1)`).toBe(1);
  });
});
