import { test, expect, type Page } from "@playwright/test";

/**
 * 1189 — Der Support-Chat beginnt aus dem Menü IMMER neu (2 Mein Konto Modul.md
 * 2.3.1), am echt gerenderten `SupportChatTab`.
 *
 * Warum es diesen Test gibt: Hier hängen ZWEI Wege an derselben Komponente, und
 * beide brechen still — die Seite sieht in jedem Fall normal aus:
 *
 *   • Hilfe → Support-Chat (und jeder Deep-Link, der eine Meldung vorbereitet)
 *     öffnet einen LEEREN Faden. Bis 1189 wurde hier das jüngste Anliegen
 *     fortgeführt; Aras in Support #112: „sehr selten brauche ich den gleichen".
 *     Fällt das zurück, landet jede neue Meldung wieder im alten Anliegen.
 *   • „Meine Anliegen" → Antippen führt den Faden fort (`initialIssueNumber`).
 *     Fällt DAS weg, ist ein einmal verlassenes Anliegen von der Oberfläche aus
 *     überhaupt nicht mehr erreichbar — dann steht die Antwort des Teams da, wo
 *     niemand mehr hinkommt.
 *
 * Dazu die Zusage, die den getippten Text schützt: Der Entwurf hängt am
 * Speicher-Schlüssel (`SUPPORT_DRAFT_KEY`), nicht am Faden — der neue, leere
 * Faden darf ihn nicht mitnehmen.
 *
 * Gegenprobe vor dem Eintragen: in `SupportChatTab` den alten Rückfall
 * (`latestSupportTicket()`) wieder eingesetzt → „Menü-Weg" und „Entwurf" rot; die
 * Nummer im Mount-Helfer nicht durchgereicht → „Übersicht-Weg" rot.
 */

const HOST = "#support-attach-host";
const TICKETS_KEY = "aregoland_support_tickets";
/** So legt `drafts.ts` einen Entwurf ab: Präfix + `SUPPORT_DRAFT_KEY`. */
const DRAFT_KEY = "aregoland_draft:support-message";
const ISSUE = 5150;

const EIGENER_TEXT = "Der Kalender zeigt den falschen Tag.";
const TEAM_TEXT = "Danke, wir schauen uns das an.";

type MountOptions = Parameters<typeof import("./support-attach-settings.mount")["mount"]>[0];

/** Ein Anliegen im lokalen Speicher, wie es nach einem Gespräch dasteht. */
const ticketStorage = (extra: Record<string, string> = {}): Record<string, string> => ({
  [TICKETS_KEY]: JSON.stringify([
    {
      issueNumber: ISSUE,
      token: "t-1189",
      state: "open",
      lastTeamId: 7,
      updatedAt: "2026-08-01T10:00:00.000Z",
      messages: [
        { id: "me-1", from: "me", text: EIGENER_TEXT, ts: "2026-08-01T09:00:00.000Z" },
        { id: "7", from: "team", text: TEAM_TEXT, ts: "2026-08-01T10:00:00.000Z" },
      ],
    },
  ]),
  ...extra,
});

/** Die Server-Antwort festlegen, bevor die Seite lädt — sonst hinge der Test am echten Abruf. */
async function stubReplies(page: Page): Promise<void> {
  await page.route("**/support/replies**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        state: "open",
        final: false,
        replies: [{ id: 7, body: TEAM_TEXT, created_at: "2026-08-01T10:00:00.000Z" }],
      }),
    }),
  );
}

async function mount(page: Page, opts: MountOptions): Promise<void> {
  await page.goto("/");
  await page.evaluate(async (o) => {
    let m: typeof import("./support-attach-settings.mount");
    try {
      m = await import("/tests/support-attach-settings.mount.ts");
    } catch (e) {
      throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
    }
    await m.mount(o);
  }, opts);
  await page.waitForSelector(`${HOST} button`, { state: "visible" });
}

const eingabe = (page: Page) => page.locator("#support-message-input");

test.describe("1189 — Support-Chat beginnt neu", () => {
  test("Menü-Weg: leerer Faden, obwohl ein Anliegen im Speicher liegt", async ({ page }) => {
    await stubReplies(page);
    await mount(page, { language: "de", storage: ticketStorage() });

    // Kein fremder Verlauf: weder die eigene alte Nachricht noch die Team-Antwort.
    await expect(page.getByText(EIGENER_TEXT)).toHaveCount(0);
    await expect(page.getByText(TEAM_TEXT)).toHaveCount(0);
    await expect(page.getByText(`Anliegen Nr. ${ISSUE}`)).toHaveCount(0);

    // Die Eingabe lädt zu einer neuen Meldung ein, nicht zu einer Antwort.
    await expect(eingabe(page)).toBeVisible();
    await expect(eingabe(page)).toHaveAttribute("placeholder", "Nachricht schreiben…");

    // Und der alte Faden ist nicht gelöscht, nur nicht offen — er liegt weiter
    // im Speicher, aus dem „Meine Anliegen" seine Liste baut.
    const gemerkt = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || "[]").length, TICKETS_KEY);
    expect(gemerkt).toBe(1);
  });

  test("Übersicht-Weg: mit Anliegen-Nummer wird der Faden fortgeführt", async ({ page }) => {
    await stubReplies(page);
    await mount(page, { language: "de", storage: ticketStorage(), initialIssueNumber: ISSUE });

    await expect(page.getByText(EIGENER_TEXT)).toBeVisible();
    await expect(page.getByText(TEAM_TEXT).first()).toBeVisible();
    await expect(page.getByText(`Anliegen Nr. ${ISSUE}`)).toBeVisible();
    await expect(eingabe(page)).toHaveAttribute("placeholder", "Antwort schreiben…");
  });

  test("Der Entwurf überlebt den neuen Faden", async ({ page }) => {
    // Genau die Lage der Deep-Links (AL-ID melden, FSK-Mauer): ein fertiger Text
    // liegt als Entwurf bereit, und der Chat öffnet dazu ein neues Anliegen.
    const entwurf = "Meine AL-ID klingt auf Türkisch unschön.";
    await stubReplies(page);
    await mount(page, {
      language: "de",
      storage: ticketStorage({ [DRAFT_KEY]: JSON.stringify({ v: entwurf, at: Date.now() }) }),
    });

    await expect(eingabe(page)).toHaveValue(entwurf);
    await expect(page.getByText(`Anliegen Nr. ${ISSUE}`)).toHaveCount(0);
  });
});
