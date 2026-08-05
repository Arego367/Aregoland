import { test, expect, type Page } from "@playwright/test";

/**
 * Der Schalter „Meine Einstellungen beilegen" im Beilegen-Bereich des Support-Chats
 * (2 Mein Konto Modul.md 2.3.1) am echt gerenderten `SupportChatTab`.
 *
 * Warum es diesen Test gibt: Die Zusage an den Nutzer ist „du siehst vorher im
 * Klartext, was mitgeht". Die trägt nur, wenn DREI Dinge zusammen stimmen — und
 * alle drei sind still brechbar, weil die Seite auch dann normal aussieht, wenn
 * eines fehlt:
 *
 *   1. Die Werte-Liste unter dem Schalter zeigt WIRKLICH dieselben Zeilen, die
 *      der gesendete Block enthält. Wanderte die Liste später auf eigene i18n-
 *      Labels ab, zeigte die Vorschau etwas anderes als das Gesendete — ohne
 *      dass irgendetwas kaputt aussieht.
 *   2. Ohne den Schalter geht NICHTS mit. Der Block darf erst in der Vorschau
 *      auftauchen, wenn der Nutzer ihn selbst eingeschaltet hat.
 *   3. Der Schalter ist der dritte gleichberechtigte neben Technik und Diagnose:
 *      er zählt in die Kopfzeilen-Zahl mit und bleibt über einen Neuaufbau
 *      erhalten (einmal an, bleibt an).
 *
 * Dazu die EAA-Pflichten am echten DOM, nicht am Quelltext geschätzt:
 * Screenreader-Name für den Schalter, Tap-Ziel ≥ 44×44 px, Tastatur-Bedienung.
 *
 * Gegenproben vor dem Eintragen: `supportAttachSettings` aus `attachmentPreview`
 * entfernt → rot (Punkt 2 misst dann nichts mehr); aus `attachCount` entfernt →
 * rot; `aria-label` am Toggle entfernt → rot.
 */

const HOST = "#support-attach-host";
/** Kopfzeile des Blocks — muss zu SETTINGS_INFO_MARKER in diagnostics.ts passen. */
const MARKER = "════ Meine Einstellungen (ohne persönliche Kennungen) ════";

type MountOptions = Parameters<typeof import("./support-attach-settings.mount")["mount"]>[0];

async function mount(page: Page, opts: MountOptions): Promise<void> {
  await page.goto("/");
  await page.evaluate(async (o) => {
    let m: typeof import("./support-attach-settings.mount");
    try {
      m = await import("/tests/support-attach-settings.mount.ts");
    } catch (e) {
      // Gegen einen Dev-Server aus einem FREMDEN Arbeitsordner schützt
      // tests/assert-own-dev-server.ts (globalSetup). Dieser Zweig bleibt als
      // lokales Netz: fehlt der Mount-Helfer, liefert der SPA-Fallback
      // index.html mit HTTP 200, und der Import platzt erst beim Auswerten.
      throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
    }
    await m.mount(o);
  }, opts);
  await page.waitForSelector(`${HOST} button`, { state: "visible" });
}

/** Beilegen-Bereich aufklappen (zugeklappt rendert er seinen Inhalt gar nicht). */
async function openAttachSection(page: Page): Promise<void> {
  await page.getByRole("button", { name: /Technische Infos & Diagnose beilegen/ }).click();
  await expect(page.getByText("Meine Einstellungen beilegen")).toBeVisible();
}

const settingsToggle = (page: Page) => page.getByRole("switch", { name: "Meine Einstellungen beilegen" });
// Die Vorschau ist ein Ablesefeld (0.1.46) — ein `<pre role="group">`, kein
// Textfeld; ihr Inhalt steht also im Text, nicht in einem `value`.
const preview = (page: Page) => page.getByRole("group", { name: /Vorschau/ });
const previewText = async (page: Page) => (await preview(page).innerText()).trim();

// Ein Gerät mit bewusst umgestellten Schaltern: Nachrichten AUS ist genau der
// Fall, für den es den Sammler gibt — und daneben liegen im selben gespeicherten
// Objekt Haus-Name und Kontakt, die NICHT mitgehen dürfen.
const STORAGE: Record<string, string> = {
  aregoland_notifications: JSON.stringify({ messages: false, sounds: false }),
  aregoland_spaces: JSON.stringify([{ id: "s-1", name: "Familie Geheimhaus" }]),
  aregoland_room_floating: JSON.stringify({ "s-1": { notifications: "muted", modeChosen: true } }),
  aregoland_fsk: JSON.stringify({ level: 16 }),
};

test.describe("Support-Chat: „Meine Einstellungen beilegen“", () => {
  test("Werte-Liste, Vorschau-Gate und Zähler hängen zusammen", async ({ page }) => {
    await mount(page, { language: "de", storage: STORAGE });
    await openAttachSection(page);

    // ── Die Liste steht sichtbar unter dem Schalter, AUCH solange er aus ist:
    // erst lesen, dann entscheiden.
    await expect(settingsToggle(page)).toHaveAttribute("aria-checked", "false");
    const list = page.locator(HOST).getByRole("heading", { name: "Benachrichtigungen", level: 4 });
    await expect(list).toBeVisible();
    await expect(page.getByText("Nachrichten", { exact: true })).toBeVisible();

    // ── Punkt 2: ohne Schalter NICHTS in der Vorschau.
    expect(await previewText(page), "Block geht ohne Schalter mit").not.toContain(MARKER);

    // ── Einschalten → Block erscheint in der Vorschau.
    await settingsToggle(page).click();
    await expect(settingsToggle(page)).toHaveAttribute("aria-checked", "true");
    const attached = await previewText(page);
    expect(attached, "Einstellungs-Block fehlt in der Vorschau").toContain(MARKER);

    // ── Punkt 1: die sichtbare Liste ist WORTGLEICH mit dem gesendeten Block.
    // Jede Zeile des Blocks muss so auch auf dem Schirm stehen; sonst zeigt die
    // Vorschau etwas anderes als das, was rausgeht.
    const blockLines = attached
      .slice(attached.indexOf(MARKER))
      .split("\n")
      .filter((l) => l.includes(": ") && !l.startsWith("—"));
    expect(blockLines.length, "Block ohne Werte-Zeilen").toBeGreaterThan(10);
    const shown = (await page.locator(HOST).innerText()).replace(/\s+/g, " ");
    for (const line of blockLines) {
      const [label, ...rest] = line.split(": ");
      const value = rest.join(": ");
      expect(shown, `Zeile steht im Anhang, aber nicht sichtbar: ${line}`).toContain(
        `${label} ${value}`.replace(/\s+/g, " "),
      );
    }

    // ── Der belegte Fall aus dem Anlass: „Nachrichten: aus" geht wirklich mit.
    expect(attached).toContain("Nachrichten: aus");

    // ── Häuser nur als Anzahl: der Haus-Name darf nirgends auftauchen.
    expect(attached, "Haus-Name im Anhang").not.toContain("Familie Geheimhaus");
    expect(shown, "Haus-Name auf dem Schirm").not.toContain("Familie Geheimhaus");
    expect(attached).toContain("Häuser stummgeschaltet: 1 von 1");

    // ── Nur Label + Wert, kein Wer/Warum (959g), und kein Konto-Merkmal (959d).
    // Die FSK-Stufe liegt im Speicher, darf aber weder im Anhang noch auf dem
    // Schirm auftauchen. „Verwalter" wird bewusst nur als Wendung „vom Verwalter"
    // geprüft — „Familie/Verwalter" ist eine legitime Weck-Meldungs-Art. Den
    // vollständigen Beweis (gleicher Zeilen-Aufbau bei Kind und Erwachsenem)
    // führt tests/settings-info.smoke.mjs; hier zählt, dass es am echt
    // gerenderten Bildschirm hält.
    for (const trace of ["FSK", "Kind-Konto", "vom Verwalter", "gesperrt", "(Standard)"]) {
      expect(attached, `Wer/Warum im Anhang: ${trace}`).not.toContain(trace);
      expect(shown, `Wer/Warum auf dem Schirm: ${trace}`).not.toContain(trace);
    }

    // ── Punkt 3: zählt in der Kopfzeile mit.
    // Die Zahl steht zweimal da (Kurz-Stand in der Titelzeile + Satz darunter);
    // hier die aufgeklappte Fassung, damit der Treffer eindeutig ist.
    await expect(page.getByText("1 eingeschaltet — geht beim Senden mit")).toBeVisible();
  });

  test("bleibt an über einen Neuaufbau (einmal an, bleibt an)", async ({ page }) => {
    await mount(page, { language: "de", storage: STORAGE });
    await openAttachSection(page);
    await settingsToggle(page).click();
    await expect(settingsToggle(page)).toHaveAttribute("aria-checked", "true");

    // Neu mounten = wie die Seite neu betreten. Der Schalter liest seinen Stand
    // aus dem localStorage-Schlüssel, nicht aus dem React-Zustand.
    await page.evaluate(() => {
      const host = document.getElementById("support-attach-host");
      if (host) host.remove();
    });
    await mount(page, { language: "de" });
    await openAttachSection(page);
    await expect(settingsToggle(page)).toHaveAttribute("aria-checked", "true");
  });

  test("EAA: Screenreader-Name, Tap-Ziel und Tastatur", async ({ page }) => {
    await mount(page, { language: "de", storage: STORAGE });
    await openAttachSection(page);

    // Screenreader-Name — der Schalter wird über die Rolle GEFUNDEN, das ist
    // schon der halbe Nachweis; hier zusätzlich, dass der Name nicht leer ist.
    const toggle = settingsToggle(page);
    await expect(toggle).toBeVisible();

    // Tap-Ziel ≥ 44×44 px. Nach dem Aufklappen läuft die Höhen-Animation des
    // Bereichs; ohne stabile Messung fiele der Wert mitten in die Bewegung
    // (bekannter Fehlmess-Fall) — darum warten, bis sich der Kasten nicht mehr
    // ändert.
    const box = await stableBox(page, toggle);
    expect(box.width, `Tap-Ziel zu schmal: ${box.width}px`).toBeGreaterThanOrEqual(44);
    expect(box.height, `Tap-Ziel zu flach: ${box.height}px`).toBeGreaterThanOrEqual(44);

    // Tastatur: fokussierbar und mit Leertaste schaltbar.
    await toggle.focus();
    await expect(toggle).toBeFocused();
    await page.keyboard.press("Space");
    await expect(toggle).toHaveAttribute("aria-checked", "true");
  });
});

/** Kasten erst messen, wenn er sich zwei Runden lang nicht mehr bewegt hat. */
async function stableBox(
  page: Page,
  locator: ReturnType<Page["getByRole"]>,
): Promise<{ width: number; height: number }> {
  let last = { width: -1, height: -1 };
  for (let i = 0; i < 20; i++) {
    const box = await locator.boundingBox();
    if (box && box.width === last.width && box.height === last.height) return last;
    if (box) last = { width: box.width, height: box.height };
    await page.waitForTimeout(100);
  }
  return last;
}
