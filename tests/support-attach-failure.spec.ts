import { test, expect, type Page } from "@playwright/test";

/**
 * Was passiert, wenn ein Support-ANHANG nicht rausgeht — am echt gerenderten
 * `SupportChatTab` (2 Mein Konto Modul.md 2.3.1).
 *
 * Warum es diesen Test gibt: Genau hier log die App ihren Nutzer an. Auf einem
 * Gerät ließ sich der ausgewählte Screenshot beim Senden nicht mehr lesen — der
 * Browser wirft dann `NotReadableError`, statt einen HTTP-Status zu liefern. Der
 * Wurf verließ den ganzen Sende-Weg über den äußeren `catch` und kam als „Server
 * nicht erreichbar. Bitte versuche es später." unten am Bildschirm an. Auf dem
 * Server standen die Anliegen aber längst: `/support/open` legt ein NEUES Anliegen
 * mit der Nachricht als Rumpf an, bevor die erste Datei überhaupt gestreamt wird.
 * Drei Anliegen entstanden so, während das Gerät sagte, es sei nichts rausgegangen
 * (1595). Das ist P16 in Reinform — was angekommen ist, gilt als angekommen — und
 * P14 dazu: der genannte Grund war nicht der echte, und er nannte niemandem, was er
 * tun kann.
 *
 * Vier Zusicherungen, jede für sich brechbar, keine davon sichtbar kaputt:
 *
 *   1. Ein unlesbarer Anhang beendet den Sende-Weg NICHT. Die Nachricht geht bis
 *      `/support/finalize` durch, landet als eigene Sprechblase im Verlauf, der
 *      Entwurf wird geleert — und die Meldung nennt den echten Grund samt dem, was
 *      der Mensch tun kann. „Server nicht erreichbar" darf dabei NIE erscheinen.
 *   2. Die Gegenrichtung: an einem BESTEHENDEN Anliegen entsteht die Nachricht erst
 *      durch `finalize`. Scheitert das, ist wirklich nichts angekommen — dann muss
 *      es ein Fehler bleiben und der getippte Text stehen bleiben. Ohne diesen Fall
 *      wäre die Reparatur aus 1 ein Freibrief, jeden Fehlschlag als Erfolg zu
 *      melden.
 *   3. Der Riegel davor: beim AUSWÄHLEN werden die Bytes sofort gelesen. Danach
 *      hängt der Anhang an keiner Datei-Referenz mehr, die verfallen kann.
 *   4. Und die Gegenprobe zur Wahrheit der Warnung: geht alles durch, steht KEINE
 *      Warnung da und die Sprechblase zählt den Anhang mit.
 *
 * Aufbau wie `support-attach.spec.ts` (gemeinsamer Mount-Helfer, alle `/support`-
 * Pfade abgefangen — so entsteht nie ein echtes Anliegen). Der `NotReadableError`
 * wird im Browser nachgestellt: `window.fetch` wirft für `/support/attachment`
 * dieselbe `DOMException`, die der Android-WebView wirft. Nachgestellt wird der
 * WURF, nicht seine Ursache — die Ursache liegt im Dateisystem des Telefons und ist
 * hier nicht herstellbar; brechbar ist der Umgang damit, und der steht in unserem
 * Code.
 *
 * Gegenproben vor dem Eintragen ins Deploy-Gate (jeder Mutant mit dem Halt, an dem
 * er stirbt):
 *   * Anhang-Schleife wieder mit `return` bei Fehler → Fall 1 rot an
 *     „/support/finalize nie gerufen" (die Nachricht bleibt liegen).
 *   * äußeren `catch` wieder greifen lassen (Wurf nicht abgefangen) → Fall 1 rot an
 *     „Server nicht erreichbar" (der alte, falsche Text steht wieder da).
 *   * `!finalizeOk && !isNew`-Rückgabe entfernt → Fall 2 rot an „Fehler-Box fehlt".
 *   * Vorlesen in `handlePickSupportFiles` entfernt → Fall 3 rot an „beim Auswählen
 *     nicht gelesen".
 *   * Warnung immer setzen → Fall 4 rot an „Warnung ohne Verlust".
 *   * Und einer, der GRÜN bleiben MUSS: `lostUnreadable`/`lostTooLarge`/`lostFailed`
 *     und `uploadSupportAttachment` durchgängig umbenannt → alle vier grün. Der Test
 *     hängt an der Zusicherung, nicht an unseren Namen.
 */

const HOST = "#support-attach-host";

type MountOptions = Parameters<typeof import("./support-attach-settings.mount")["mount"]>[0];

/** Gemeinsamer Mount-Helfer mit `support-attach.spec.ts`. */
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

/** 1×1-PNG — winziger, aber echter Datei-Inhalt. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

const ISSUE = 4243;
const TICKETS_KEY = "aregoland_support_tickets";

interface Captured {
  open: Record<string, unknown> | null;
  uploadBytes: number[];
  finalize: Record<string, unknown> | null;
  unexpected: string[];
}

interface RouteOptions {
  /** Antwort von `/support/open`: neues Anliegen oder Fortsetzung? */
  isNew: boolean;
  /** HTTP-Status für `/support/finalize` (Standard 200). */
  finalizeStatus?: number;
}

/**
 * Jeden `/support`-Aufruf abfangen. Absichtlich als Sperre über den GANZEN Pfad —
 * so kann kein Zweig versehentlich am echten Support-Server landen.
 */
async function routeSupport(page: Page, opts: RouteOptions): Promise<Captured> {
  const cap: Captured = { open: null, uploadBytes: [], finalize: null, unexpected: [] };
  const json = (body: unknown, status = 200) => ({
    status,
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
        await route.fulfill(
          json({ issue_number: ISSUE, is_new: opts.isNew, ...(opts.isNew ? { reply_token: "tok-1595" } : {}) }),
        );
        return;
      }
      if (path === "/support/attachment") {
        cap.uploadBytes.push(req.postDataBuffer()?.length ?? 0);
        await route.fulfill(json({ markdown: `![${cap.uploadBytes.length}](https://forgejo.example/a)` }));
        return;
      }
      if (path === "/support/finalize") {
        cap.finalize = JSON.parse(req.postData() || "{}");
        const st = opts.finalizeStatus ?? 200;
        await route.fulfill(st === 200 ? json({ ok: true }) : json({ error: "forgejo_comment_failed" }, st));
        return;
      }
      if (path === "/support/replies") {
        await route.fulfill(json({ ok: true, replies: [], state: "open", final: false }));
        return;
      }
      cap.unexpected.push(path);
      await route.abort();
    },
  );
  return cap;
}

/**
 * Den Wurf des Android-WebViews nachstellen: `/support/attachment` lehnt nicht mit
 * einem Status ab, sondern `fetch` wirft. Genau diese Form fiel im Vorfall an —
 * ein Status hätte den passenden Text erreicht, der Wurf nicht.
 *
 * Läuft als `addInitScript`, also VOR jedem Skript der Seite; `__attachTries` zählt
 * mit, damit der Test nicht still grün wird, weil gar kein Upload versucht wurde.
 */
async function throwOnAttachment(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const orig = window.fetch.bind(window);
    (window as unknown as { __attachTries: number }).__attachTries = 0;
    window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/support/attachment")) {
        (window as unknown as { __attachTries: number }).__attachTries += 1;
        return Promise.reject(new DOMException("The requested file could not be read.", "NotReadableError"));
      }
      return orig(input as RequestInfo, init);
    }) as typeof window.fetch;
  });
}

/** Zählt, wie oft `Blob.prototype.arrayBuffer` gerufen wird (Datei-Lesen). */
async function countFileReads(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const orig = Blob.prototype.arrayBuffer;
    (window as unknown as { __fileReads: number }).__fileReads = 0;
    Blob.prototype.arrayBuffer = function patched(this: Blob) {
      (window as unknown as { __fileReads: number }).__fileReads += 1;
      return orig.call(this);
    };
  });
}

/**
 * Datei anhängen, wie sie der Android-WebView liefert: OHNE MIME-Angabe (derselbe
 * Weg wie in `support-attach.spec.ts`; `setInputFiles` würde den MIME aus dem Namen
 * ableiten und am Prüfziel vorbeilaufen).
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

const sendButton = (page: Page) => page.locator(HOST).getByRole("button", { name: "Senden", exact: true });
const messageBox = (page: Page) => page.locator(HOST).getByRole("textbox", { name: "Nachricht an die Entwickler" });

/** Ein laufendes Anliegen im lokalen Speicher — Ausgangslage für Fall 2. */
const offenesTicket: Record<string, string> = {
  [TICKETS_KEY]: JSON.stringify([
    {
      issueNumber: ISSUE,
      token: "tok-1595",
      state: "open",
      lastTeamId: 0,
      updatedAt: "2026-09-01T10:00:00.000Z",
      messages: [{ id: "me-1", from: "me", text: "Erste Meldung", ts: "2026-09-01T09:00:00.000Z" }],
    },
  ]),
};

test.describe("Support-Chat: Anhang geht nicht raus", () => {
  test("unlesbarer Anhang — die Nachricht gilt trotzdem als angekommen", async ({ page }) => {
    await throwOnAttachment(page);
    const cap = await routeSupport(page, { isNew: true });
    await mount(page, { language: "de" });

    await attachTypelessFile(page, "screenshot.png", PNG);
    await expect(page.locator(`${HOST} img[alt="screenshot.png"]`), "Anhang nicht im Feld").toBeVisible();
    await messageBox(page).fill("Bild geht nicht");
    await sendButton(page).click();

    // Vorbedingung: Der Upload wurde WIRKLICH versucht. Ohne diesen Halt bliebe der
    // ganze Fall grün, wenn die Anhang-Schleife gar nicht mehr liefe.
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __attachTries: number }).__attachTries), {
        message: "kein Upload-Versuch — der Fall misst nichts",
      })
      .toBeGreaterThan(0);

    // HALT 1 — der Kern: die Nachricht ging bis zum Abschluss durch, statt am
    // Anhang hängenzubleiben.
    await expect
      .poll(() => cap.finalize, { message: "/support/finalize nie gerufen — die Nachricht blieb liegen" })
      .not.toBeNull();
    expect(String(cap.finalize?.message)).toContain("Bild geht nicht");
    // Kein Anhang-Link: was nicht hochkam, wird auch nicht behauptet.
    expect(cap.finalize?.attachments).toEqual([]);

    // HALT 2 — der alte, falsche Text darf NIE mehr erscheinen.
    await expect(page.locator(HOST).getByText("Server nicht erreichbar", { exact: false })).toHaveCount(0);

    // HALT 3 — gemeldet wird mit Grund und mit dem, was der Mensch tun kann (P14).
    const warnung = page.locator(HOST).getByText("Deine Nachricht ist angekommen", { exact: false });
    await expect(warnung, "keine Meldung über den zurückgebliebenen Anhang").toBeVisible();
    await expect(warnung).toContainText("nicht mehr lesen");
    await expect(warnung).toContainText("noch einmal an");
    // Kein Fehler-Ton: es ging etwas raus.
    await expect(page.locator(`${HOST} [role=alert]:not(:empty)`)).toHaveCount(0);

    // HALT 4 — der Verlauf zeigt die eigene Nachricht, der Entwurf ist leer, und die
    // Sprechblase behauptet KEINEN Anhang (P16: die Zahl muss wahr sein).
    const blase = page.locator(HOST).getByText("Bild geht nicht", { exact: false }).last();
    await expect(blase).toBeVisible();
    await expect(page.locator(HOST).getByText("📎", { exact: false })).toHaveCount(0);
    await expect(messageBox(page)).toHaveValue("");
    await expect(page.locator(`${HOST} img[alt="screenshot.png"]`)).toHaveCount(0);

    expect(cap.unexpected, "unerwarteter /support-Aufruf").toEqual([]);
  });

  test("bestehendes Anliegen, Abschluss scheitert — bleibt ein Fehler, Text bleibt stehen", async ({ page }) => {
    // Kein Wurf hier: der Anhang geht durch, NUR `finalize` scheitert. An einem
    // bestehenden Anliegen entsteht die Nachricht erst dort — also ist wirklich
    // nichts angekommen, und das muss auch so dastehen.
    const cap = await routeSupport(page, { isNew: false, finalizeStatus: 502 });
    await mount(page, { language: "de", storage: offenesTicket, initialIssueNumber: ISSUE });

    await attachTypelessFile(page, "zweiter.png", PNG);
    await messageBox(page).fill("Zweite Meldung");
    await sendButton(page).click();

    // Vorbedingung: der Abschluss wurde versucht — sonst misst der Fall nichts.
    await expect.poll(() => cap.finalize, { message: "/support/finalize nie gerufen" }).not.toBeNull();

    // HALT 1 — Fehler-Ton, nicht Warnung, nicht Erfolg.
    const fehler = page.locator(`${HOST} [role=alert]:not(:empty)`);
    await expect(fehler, "Fehler-Box fehlt — ein Fehlschlag wurde als Erfolg gemeldet").toBeVisible();
    await expect(fehler).toContainText("konnte nicht gesendet werden");
    await expect(page.locator(HOST).getByText("Deine Nachricht ist angekommen", { exact: false })).toHaveCount(0);

    // HALT 2 — getippter Text und Anhang bleiben stehen, erneutes Senden ist möglich.
    await expect(messageBox(page)).toHaveValue("Zweite Meldung");
    await expect(page.locator(`${HOST} img[alt="zweiter.png"]`)).toBeVisible();

    expect(cap.unexpected, "unerwarteter /support-Aufruf").toEqual([]);
  });

  test("die Datei wird beim Auswählen gelesen, nicht erst beim Senden", async ({ page }) => {
    await countFileReads(page);
    const cap = await routeSupport(page, { isNew: true });
    await mount(page, { language: "de" });

    // Erst hier auf null: was die App beim Starten sonst noch liest, zählt nicht mit.
    await page.evaluate(() => ((window as unknown as { __fileReads: number }).__fileReads = 0));
    await attachTypelessFile(page, "screenshot.png", PNG);
    await expect(page.locator(`${HOST} img[alt="screenshot.png"]`)).toBeVisible();

    // HALT 1 — gelesen wird beim AUSWÄHLEN. Das ist der Riegel: danach hängt der
    // Anhang an keiner Datei-Referenz mehr, die bis zum Senden verfallen kann.
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __fileReads: number }).__fileReads), {
        message: "beim Auswählen nicht gelesen — der Anhang hängt weiter an der Referenz",
      })
      .toBeGreaterThan(0);

    // HALT 2 — und die vorgelesene Datei ist vollständig: derselbe Inhalt geht raus.
    await sendButton(page).click();
    await expect.poll(() => cap.uploadBytes.length, { message: "kein Upload" }).toBe(1);
    expect(cap.uploadBytes[0], "Datei-Inhalt ging beim Vorlesen verloren").toBe(PNG.length);
  });

  test("geht alles durch, steht keine Warnung da", async ({ page }) => {
    const cap = await routeSupport(page, { isNew: true });
    await mount(page, { language: "de" });

    await attachTypelessFile(page, "screenshot.png", PNG);
    await messageBox(page).fill("Alles gut");
    await sendButton(page).click();

    await expect.poll(() => cap.finalize, { message: "/support/finalize nie gerufen" }).not.toBeNull();
    expect((cap.finalize?.attachments as string[]).length).toBe(1);

    // HALT 1 — keine Warnung ohne Verlust. Ohne diesen Halt wäre eine Warnung, die
    // IMMER erscheint, von einer richtigen nicht zu unterscheiden.
    await expect(
      page.locator(HOST).getByText("Deine Nachricht ist angekommen", { exact: false }),
      "Warnung ohne Verlust",
    ).toHaveCount(0);
    await expect(page.locator(`${HOST} [role=alert]:not(:empty)`)).toHaveCount(0);

    // HALT 2 — und die Sprechblase zählt den Anhang jetzt sehr wohl mit.
    await expect(page.locator(HOST).getByText("1 Anhang", { exact: false })).toBeVisible();
  });
});
