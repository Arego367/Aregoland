import { test, expect, type Page } from "@playwright/test";

/**
 * Anhänge im Support-Chat mit LEEREM `File.type` (2 Mein Konto Modul.md 2.3.1)
 * am echt gerenderten `SupportChatTab`.
 *
 * Warum es diesen Test gibt: Der Android-System-Picker liefert `content://`-URIs,
 * deren MIME der WebView oft nicht auflöst — `File.type` ist dann `""`. Genau
 * dieser Fall brach schon einmal (Aufgabe 34: das Foto verschwand beim Anhängen
 * still, ohne Fehler), und er bricht wieder still: die Oberfläche sieht in beiden
 * Richtungen normal aus. Zwei Stellen müssen zusammen halten, und beide sind je
 * für sich brechbar:
 *
 *   1. Beim Auswählen darf NICHT erneut nach MIME gefiltert werden. Ein
 *      `startsWith("image/")` im Auswahl-Handler verwirft die leere Angabe —
 *      der Anhang landet nie im Feld, es gibt keine Meldung.
 *   2. Beim Senden muss der fehlende MIME ersetzt werden (651a): Foto →
 *      `image/png`, Video an der Endung erkannt → `video/mp4`. Ohne den Ersatz
 *      geht der Anhang mit leerem `Content-Type` raus; er kommt am Anliegen
 *      nicht als Bild an.
 *
 * Der Weg zum Support führt heute über Hilfe → Support-Chat (der Support ist aus
 * dem Aregoland-Official-Raum herausgelöst, die alte Kachel gibt es nicht mehr).
 * Gerendert wird darum direkt der echte `SupportChatTab` über den gemeinsamen
 * Mount-Helfer — dieselbe Bauart wie `support-attach-settings.spec.ts` und
 * unabhängig davon, wo der Chat morgen verlinkt ist.
 *
 * Der Sende-Weg mit Anhang ist dreistufig (651c): `/support/open` stellt das
 * Anliegen sicher, jede Datei geht EINZELN als roher Körper an
 * `/support/attachment` (MIME im `Content-Type`, Name im `x-filename`),
 * `/support/finalize` postet die Nachricht mit den Anhang-Links. Der Test fängt
 * alle drei ab — auch damit nie ein echtes Anliegen entsteht.
 *
 * Gegenproben vor dem Eintragen ins Deploy-Gate: MIME-Filter im Auswahl-Handler
 * wieder eingebaut → rot (Vorschau fehlt); `f.type ||`-Ersatz im Sende-Weg
 * entfernt → rot (leerer Content-Type); Endungs-Erkennung in `isVideoFile`
 * entfernt → rot (Video käme als `image/png`); je zurückgedreht → grün.
 */

const HOST = "#support-attach-host";

type MountOptions = Parameters<typeof import("./support-attach-settings.mount")["mount"]>[0];

/** Gemeinsamer Mount-Helfer mit `support-attach-settings.spec.ts`. */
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

/** 1×1-PNG — winziger, aber echter Datei-Inhalt. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

interface Uploaded {
  contentType: string;
  filename: string;
  bytes: number;
}

interface Captured {
  open: Record<string, unknown> | null;
  uploads: Uploaded[];
  finalize: Record<string, unknown> | null;
  /** Alles unter /support, was der Test nicht erwartet — muss leer bleiben. */
  unexpected: string[];
}

const ISSUE = 4242;

/**
 * Jeden /support-Aufruf abfangen. Absichtlich als Sperre über den GANZEN Pfad —
 * so kann kein Zweig versehentlich am echten Support-Server landen und dort ein
 * Anliegen anlegen.
 */
async function routeSupport(page: Page): Promise<Captured> {
  const cap: Captured = { open: null, uploads: [], finalize: null, unexpected: [] };
  const json = (body: unknown) => ({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
  await page.route(
    (url) => url.pathname === "/support" || url.pathname.startsWith("/support/"),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path === "/support/open") {
        cap.open = JSON.parse(req.postData() || "{}");
        await route.fulfill(json({ issue_number: ISSUE, is_new: true, reply_token: "tok-993" }));
        return;
      }
      if (path === "/support/attachment") {
        const h = req.headers();
        cap.uploads.push({
          contentType: h["content-type"] || "",
          filename: decodeURIComponent(h["x-filename"] || ""),
          bytes: req.postDataBuffer()?.length ?? 0,
        });
        await route.fulfill(json({ markdown: `![${cap.uploads.length}](https://forgejo.example/a)` }));
        return;
      }
      if (path === "/support/finalize") {
        cap.finalize = JSON.parse(req.postData() || "{}");
        await route.fulfill(json({ ok: true }));
        return;
      }
      if (path === "/support/replies") {
        // Der Chat fragt nach dem Anlegen sofort einmal nach Team-Antworten.
        await route.fulfill(json({ ok: true, replies: [], state: "open" }));
        return;
      }
      cap.unexpected.push(path);
      await route.abort();
    },
  );
  return cap;
}

const sendButton = (page: Page) => page.locator(HOST).getByRole("button", { name: "Senden", exact: true });

/**
 * Datei anhängen, wie sie der Android-WebView liefert: OHNE MIME-Angabe.
 *
 * Bewusst nicht `setInputFiles`: Playwright leitet den MIME aus dem Dateinamen
 * ab (ein übergebenes `mimeType: ""` wird durch `image/png` bzw. `video/mp4`
 * ersetzt) — der Test prüfte dann genau den Fall NICHT, den es zu sichern gilt.
 * Ein im Browser gebautes `new File([bytes], name)` hat `type === ""`, exakt wie
 * der content://-Fall; die Vorbedingung wird unten mitgeprüft, damit der Test
 * nicht still an der Wirklichkeit vorbeiläuft.
 */
async function attachTypelessFile(page: Page, name: string, bytes: Buffer): Promise<void> {
  await page.evaluate(
    ({ name, b64 }) => {
      const bin = atob(b64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const file = new File([arr], name);
      if (file.type !== "") throw new Error(`Vorbedingung verfehlt: File.type ist "${file.type}", nicht leer`);
      const input = document.querySelector<HTMLInputElement>("#support-attach-host input[type=file]");
      if (!input) throw new Error("Datei-Feld nicht gefunden");
      const dt = new DataTransfer();
      dt.items.add(file);
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    },
    { name, b64: bytes.toString("base64") },
  );
}

test.describe("Support-Chat: Anhang ohne MIME-Typ", () => {
  test("Foto mit leerem File.type kommt ins Feld und geht als image/png raus", async ({ page }) => {
    const cap = await routeSupport(page);
    await mount(page, { language: "de" });

    await attachTypelessFile(page, "screenshot.png", PNG);

    // Punkt 1: Die Vorschau-Kachel beweist, dass der Auswahl-Handler die Datei
    // NICHT verworfen hat (alt = Dateiname).
    await expect(
      page.locator(`${HOST} img[alt="screenshot.png"]`),
      "Anhang mit leerem MIME still verworfen",
    ).toBeVisible();

    await page.locator(HOST).getByRole("textbox", { name: "Nachricht an die Entwickler" }).fill("Bild geht nicht");
    await sendButton(page).click();

    // Fertig ist der Weg, wenn `finalize` durch ist — dann leert der Chat die
    // Anhang-Liste, die Vorschau-Kachel verschwindet.
    await expect(page.locator(`${HOST} img[alt="screenshot.png"]`)).toHaveCount(0, { timeout: 10_000 });

    // Punkt 2: genau EIN Upload, mit ersetztem MIME und vollem Datei-Inhalt.
    expect(cap.uploads.length, "Upload fehlt oder doppelt").toBe(1);
    expect(cap.uploads[0].contentType, "leerer MIME nicht ersetzt").toBe("image/png");
    expect(cap.uploads[0].filename).toBe("screenshot.png");
    expect(cap.uploads[0].bytes, "Datei-Inhalt kam nicht mit").toBe(PNG.length);

    // Der Anhang-Link landet auch wirklich in der Nachricht am Anliegen.
    expect(cap.open, "/support/open nicht gerufen").toBeTruthy();
    expect(String(cap.open?.message)).toContain("Bild geht nicht");
    expect(Array.isArray(cap.finalize?.attachments)).toBe(true);
    expect((cap.finalize?.attachments as string[]).length).toBe(1);
    expect(cap.unexpected, "unerwarteter /support-Aufruf").toEqual([]);
  });

  test("Video mit leerem File.type wird an der Endung erkannt (video/mp4)", async ({ page }) => {
    const cap = await routeSupport(page);
    await mount(page, { language: "de" });

    // Dieselbe Lage bei Videos (651a): kein MIME, nur die Endung sagt, was es ist.
    // Der Inhalt darf ein Platzhalter sein — geprüft wird die MIME-Ersetzung, nicht
    // die Abspielbarkeit.
    await attachTypelessFile(page, "clip.mp4", Buffer.from("nicht-echt-aber-egal"));

    // Ohne MIME fällt die Vorschau auf die Video-Kachel (aria-label = Dateiname).
    await expect(page.locator(`${HOST} video[aria-label="clip.mp4"]`), "Video-Anhang verworfen").toBeVisible();

    await sendButton(page).click();
    await expect(page.locator(`${HOST} video[aria-label="clip.mp4"]`)).toHaveCount(0, { timeout: 10_000 });

    expect(cap.uploads.length).toBe(1);
    expect(cap.uploads[0].contentType, "Video ohne MIME nicht an der Endung erkannt").toBe("video/mp4");
    expect(cap.uploads[0].filename).toBe("clip.mp4");
    expect(cap.unexpected, "unerwarteter /support-Aufruf").toEqual([]);
  });
});
