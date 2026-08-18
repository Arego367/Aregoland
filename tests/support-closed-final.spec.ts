import { test, expect, type Page } from "@playwright/test";
import { stableBoundingBox } from "./stable-box";

/**
 * 990 — Ein ENDGÜLTIG abgeschlossenes Anliegen ist schreibgeschützt
 * (2 Mein Konto Modul.md 2.3.1) am echt gerenderten `SupportChatTab`.
 *
 * Warum es diesen Test gibt: Hier stehen sich ZWEI Anforderungen gegenüber, und
 * beide sind still brechbar — die Seite sieht in jedem Fall normal aus:
 *
 *   • Ein Anliegen, das nach der Team-Antwort geschlossen wurde, muss WEITER
 *     beschreibbar sein (618). Wer daraus versehentlich eine Sperre macht, nimmt
 *     dem Nutzer die Nachfrage auf eine frische Antwort — er müsste jedes Mal ein
 *     neues Anliegen ohne Bezug aufmachen.
 *   • Ein nach langer Stille endgültig verabschiedetes Anliegen darf NICHT mehr
 *     beschreibbar sein. Sonst schreibt jemand in ein Anliegen, das niemand mehr
 *     liest, und wartet auf eine Antwort, die nie kommt.
 *
 * Unterscheiden kann die beiden nur der Server (er sieht den Abschluss-Kommentar);
 * er sagt es der App im Feld `final` von `/support/replies`. Der Test fängt genau
 * diesen Abruf ab und prüft beide Richtungen plus die Rückkehr (Regel 6).
 *
 * Gegenproben vor dem Eintragen: Sperre in `SupportChatTab` an `state === "closed"`
 * statt an `finalClosed` gehängt → „618: … bleibt beschreibbar" rot; die Bedingung
 * um den Eingabe-Block entfernt → „keine Eingabe" rot; `finalClosed: nextFinal` im
 * Poll weggelassen → „Wiedereröffnung" rot.
 */

const HOST = "#support-attach-host";
const TICKETS_KEY = "aregoland_support_tickets";
const ISSUE = 4242;

/** Was der Nutzer geschrieben hat und was das Team geantwortet hat — bleibt lesbar. */
const EIGENER_TEXT = "Der Anruf klingelt bei mir nicht.";
const TEAM_TEXT = "Danke fuer die Meldung! Wir schauen uns das an.";
/**
 * Der Abschluss-Kommentar der Kommandozentrale, wie er im lokalen Speicher eines
 * Anliegens liegt, das VOR dem Server-Filter abgerufen wurde: mit dem unsichtbaren
 * Marker in der ersten Zeile. Der darf beim Anzeigen nicht durchschlagen.
 */
const ABSCHIED_TEXT = "Dieses Anliegen wurde automatisch geschlossen.";
const ABSCHIED_MIT_MARKER = `<!-- al-closed-final -->\n${ABSCHIED_TEXT}`;

type MountOptions = Parameters<typeof import("./support-attach-settings.mount")["mount"]>[0];

/**
 * Ein Anliegen im lokalen Speicher, wie es nach einem Gespräch aussieht.
 * `finalClosed` ist der Zustand, den die App zuletzt vom Server übernommen hat.
 */
const ticketStorage = (finalClosed: boolean): Record<string, string> => ({
  [TICKETS_KEY]: JSON.stringify([
    {
      issueNumber: ISSUE,
      token: "t-990",
      state: "closed",
      ...(finalClosed ? { finalClosed: true } : {}),
      lastTeamId: 7,
      updatedAt: "2026-08-01T10:00:00.000Z",
      messages: [
        { id: "me-1", from: "me", text: EIGENER_TEXT, ts: "2026-08-01T09:00:00.000Z" },
        { id: "7", from: "team", text: TEAM_TEXT, ts: "2026-08-01T10:00:00.000Z" },
        ...(finalClosed
          ? [{ id: "8", from: "team", text: ABSCHIED_MIT_MARKER, ts: "2026-08-01T11:00:00.000Z" }]
          : []),
      ],
    },
  ]),
});

/**
 * Die Server-Antwort festlegen, BEVOR die Seite lädt. Ohne das entscheidet der echte
 * Abruf mit — der Test hinge dann an einem laufenden Signaling-Server und an echten
 * Forgejo-Daten.
 */
async function stubReplies(page: Page, state: "open" | "closed", final: boolean): Promise<void> {
  await page.route("**/support/replies**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        state,
        final,
        replies: [{ id: 7, body: TEAM_TEXT, created_at: "2026-08-01T10:00:00.000Z" }],
      }),
    }),
  );
}

/**
 * 1189: Der Chat öffnet das Anliegen NUR noch über seine Nummer — aus dem Menü
 * beginnt er seit Support #112 immer neu. Jeder Aufruf hier gibt die Nummer darum
 * mit, wie beim Antippen in „Meine Anliegen"; ohne sie stünde eine leere Meldung da
 * und der Test prüfte nichts.
 */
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
const sendenKnopf = (page: Page) => page.getByRole("button", { name: "Senden" });
const neuesAnliegen = (page: Page) => page.getByRole("button", { name: "Neues Anliegen" });

test.describe("990 — endgültig abgeschlossenes Anliegen", () => {
  test("gesperrt: keine Eingabe, Verlauf bleibt, Hinweis + Weg zum neuen Anliegen", async ({ page }) => {
    await stubReplies(page, "closed", true);
    await mount(page, { language: "de", storage: ticketStorage(true), initialIssueNumber: ISSUE });

    // Regel 1 — die Eingabe ist WEG, nicht bloß ausgegraut. Auch Anhang und Senden.
    await expect(eingabe(page)).toHaveCount(0);
    await expect(sendenKnopf(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Anhang|Datei/ })).toHaveCount(0);
    // Auch der Beilegen-Bereich ist weg: er stellt nur zusammen, was beim SENDEN
    // mitgeht — ohne Eingabe wäre er Vorbereitung für etwas, das nicht stattfinden kann.
    await expect(page.getByText("Technische Infos & Diagnose beilegen")).toHaveCount(0);

    // Regel 3 — der bisherige Verlauf steht vollständig da.
    await expect(page.getByText(EIGENER_TEXT)).toBeVisible();
    await expect(page.getByText(TEAM_TEXT)).toBeVisible();

    // Der unsichtbare Marker aus dem Abschluss-Kommentar darf NIRGENDS auf dem Schirm
    // stehen — die Sprechblase zeigt reinen Text, ein HTML-Kommentar verschwindet dort
    // nicht von selbst. Der lesbare Satz daneben bleibt.
    await expect(page.getByText(ABSCHIED_TEXT)).toBeVisible();
    await expect(page.locator(`${HOST}`)).not.toContainText("al-closed-final");
    await expect(page.locator(`${HOST}`)).not.toContainText("<!--");

    // Regel 2 — der Grund steht im Klartext da, ohne Fachwörter.
    const hinweis = page.getByText(/endgültig abgeschlossen/);
    await expect(hinweis.first()).toBeVisible();
    const hinweisText = await hinweis.first().innerText();
    expect(hinweisText).toContain("liest hier niemand mehr mit");
    expect(hinweisText).toContain("neues Anliegen");
    // Kein Fachjargon in dem, was der Nutzer liest.
    expect(hinweisText).not.toMatch(/Ticket|Issue|closed|final|API|Status/i);

    // Regel 4 — der Weg zum neuen Anliegen ist von hier aus direkt erreichbar und
    // führt wirklich in eine leere Eingabe (nicht nur ein Knopf, der nichts tut).
    await expect(neuesAnliegen(page).first()).toBeVisible();
    await neuesAnliegen(page).last().click();
    await expect(eingabe(page)).toBeVisible();
    await expect(eingabe(page)).toHaveValue("");
  });

  test("618: nach der Team-Antwort geschlossen → bleibt beschreibbar", async ({ page }) => {
    await stubReplies(page, "closed", false);
    await mount(page, { language: "de", storage: ticketStorage(false), initialIssueNumber: ISSUE });

    // Genau derselbe Zustand `closed` — aber ohne Abschied. Hier muss die Nachfrage
    // weiter möglich sein, sonst ist 618 zurückgedreht.
    await expect(eingabe(page)).toBeVisible();
    await expect(eingabe(page)).toBeEnabled();
    await expect(page.getByText(/Schreib einfach weiter/)).toBeVisible();
    await expect(page.getByText(/endgültig abgeschlossen/)).toHaveCount(0);
  });

  test("Regel 6: wieder geöffnet → wieder beschreibbar", async ({ page }) => {
    // Lokal noch gesperrt gemerkt, der Server meldet beim Abruf die Wiedereröffnung.
    // Die Sperre darf nicht eingebrannt sein.
    await stubReplies(page, "open", false);
    await mount(page, { language: "de", storage: ticketStorage(true), initialIssueNumber: ISSUE });

    await expect(eingabe(page)).toBeVisible();
    await expect(eingabe(page)).toBeEnabled();
    await expect(page.getByText(/endgültig abgeschlossen/)).toHaveCount(0);
  });

  test("EAA: Hinweis ist angesagt, Knopf hat Namen, Tastatur und Tap-Ziel stimmen", async ({ page }) => {
    await stubReplies(page, "closed", true);
    await mount(page, { language: "de", storage: ticketStorage(true), initialIssueNumber: ISSUE });

    // Der Hinweis ersetzt die Eingabe — die Sprachausgabe muss ihn ansagen.
    const status = page.getByRole("status").filter({ hasText: /endgültig abgeschlossen/ });
    await expect(status).toHaveCount(1);

    // Der Weg nach vorn ist per Tastatur erreichbar und groß genug zum Antippen.
    const knopf = neuesAnliegen(page).last();
    const box = await stableBoundingBox(knopf);
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    await knopf.focus();
    await expect(knopf).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(eingabe(page)).toBeVisible();
  });
});
