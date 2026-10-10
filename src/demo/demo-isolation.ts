/**
 * Die drei Türen, die der Demo-Modus zumacht (Deckblatt 1703).
 *
 * Der Demo-Modus startet die ECHTE App: dieselben Bausteine, derselbe
 * Start-Ablauf, dieselben Bildschirme. Erfunden sind allein die Inhalte —
 * Aras, 06.09.2026: „nie etwas ausdenken, nur alles was belegt ist zeigen."
 * Genau deshalb ist die Trennung hier so scharf: Es läuft der volle App-Code,
 * und der schreibt, sendet und spiegelt, sobald man ihn lässt.
 *
 *   Speicher   `localStorage` und `sessionStorage` werden durch Fassungen im
 *              Arbeitsspeicher ersetzt, `indexedDB` auf eigene Datenbanken
 *              umgelenkt (und die beim Start geleert), der Cache-Speicher
 *              stillgelegt.
 *   Netz       `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`,
 *              `sendBeacon` und der Service Worker antworten nicht mehr nach
 *              draußen; eine `RTCPeerConnection` bekommt keine STUN/TURN-Server
 *              mehr, sammelt also nur noch Kandidaten des eigenen Geräts.
 *   Hülle      die Tauri-Kennzeichen werden entfernt. Damit sind der
 *              localStorage-Spiegel, der IndexedDB-Abzug und jeder native
 *              Aufruf von selbst No-Ops — sonst trüge der Spiegel die
 *              erfundenen Daten in die native Ablage des ECHTEN Kontos.
 *   Tabs       Web Locks and `BroadcastChannel` get the demo's own name
 *              prefix (3193): they are shared by every tab of the origin, and
 *              the demo's signaling mux otherwise held the real app's line.
 *
 * WARUM AN DEN GLOBALEN NAMEN und nicht in den Dateien, die den Speicher
 * anfassen: Es sind 273 davon, und der Speicher wird über den globalen Namen
 * angesprochen (`localStorage.getItem`), nicht über einen Wrapper. Eine Bitte
 * an den nächsten Bauenden wäre ein Schalter und kein Schutz (**S12**); wer
 * morgen `localStorage.setItem` schreibt, ist hier schon abgefangen, ohne
 * davon zu wissen.
 *
 * WANN: vor dem ersten App-Modul. `src/main-app.tsx` liest den Speicher schon
 * beim Import, und `App.tsx` legt ohne `aregoland_identity` still ein NEUES
 * Konto an — steht die Fassung dann noch nicht, wäre das echte Konto genau in
 * diesem Moment betroffen. Der Einstieg (`src/main.tsx`) ruft darum erst hier
 * hinein und lädt den App-Rumpf danach.
 *
 * FEHLSCHLAG IST ABBRUCH, nicht Weitermachen: Was hier nicht zugeht, ist eine
 * offene Tür zum echten Konto. {@link installDemoIsolation} wirft dann, und der
 * Einstieg startet die App gar nicht erst — im Zweifel bleibt der sichere
 * Zustand stehen (**P16**).
 */

import { markDemoRun } from "@/app/lib/demo-run";

/** Eigener Namensraum der Demo in IndexedDB — nie der der echten App. */
const DEMO_DB_PREFIX = "aregoland-demo::";

/** The same namespace for Web Locks and `BroadcastChannel` names. */
const DEMO_TAB_PREFIX = DEMO_DB_PREFIX;

/**
 * Ein Speicher im Arbeitsspeicher mit der Schnittstelle von `Storage`.
 *
 * Gebraucht werden genau sechs Glieder — `getItem`, `setItem`, `removeItem`,
 * `length`, `key`, `clear`. Nachgezählt am 06.09.2026 über alle `.ts`/`.tsx`
 * unter `src/` (`grep -ahoE "(local|session)Storage\.[A-Za-z_$]+"`, mit `-a`,
 * weil `spaces-domain.ts` ein NUL-Byte trägt und sonst still fehlt): 441×
 * getItem, 115× removeItem, 23× length, 22× key, 14× clear, 10× setItem — und
 * sonst nichts. Kein Zugriff über den Punkt (`localStorage.foo`), darum reicht
 * ein einfaches Objekt und es braucht keinen Proxy.
 */
function createMemoryStorage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length() {
      return entries.size;
    },
    key(index: number): string | null {
      return [...entries.keys()][index] ?? null;
    },
    getItem(key: string): string | null {
      const value = entries.get(String(key));
      return value === undefined ? null : value;
    },
    setItem(key: string, value: string): void {
      entries.set(String(key), String(value));
    },
    removeItem(key: string): void {
      entries.delete(String(key));
    },
    clear(): void {
      entries.clear();
    },
  } as Storage;
}

/**
 * Einen globalen Namen ersetzen — und dabei nachlesen, ob es geglückt ist.
 *
 * `localStorage` ist eine eigene Zugriffs-Eigenschaft des Fensters; sie lässt
 * sich überschreiben, aber das ist Browser-Verhalten und keine Zusage. Ein
 * stiller Fehlschlag wäre der teuerste Fall überhaupt: die Demo liefe weiter
 * und schriebe in das echte Konto. Darum wird nach dem Setzen gelesen.
 */
function replaceGlobal(target: object, name: string, value: unknown): void {
  try {
    Object.defineProperty(target, name, { value, configurable: true, writable: true });
  } catch (error) {
    throw new Error(`demo_isolation_failed:${name}:${String(error)}`);
  }
  if ((target as Record<string, unknown>)[name] !== value) {
    throw new Error(`demo_isolation_failed:${name}:not_applied`);
  }
}

/** Der Speicher der echten App wird durch Fassungen im Arbeitsspeicher ersetzt. */
function isolateStorage(): void {
  replaceGlobal(window, "localStorage", createMemoryStorage());
  replaceGlobal(window, "sessionStorage", createMemoryStorage());
}

/**
 * IndexedDB auf eigene Datenbanken umlenken und diese beim Start leeren.
 *
 * Umlenken statt Nachbauen: Die App legt in IndexedDB Bilder, Schlüssel-Bestände
 * und das Nachhol-Brett ab — eine eigene Fassung davon wäre Handarbeit und
 * wiche vom echten Verhalten ab. Ein Namens-Vorsatz genügt: Die Demo liest und
 * schreibt dann nirgends, wo die echte App liest.
 *
 * Geleert wird beim Start, damit jede Demo frisch beginnt und nichts von ihr
 * auf dem Gerät liegen bleibt — „nichts wird gespeichert" gilt damit auch über
 * das Neuladen hinweg.
 */
async function isolateIndexedDb(): Promise<void> {
  const real = window.indexedDB;
  if (!real) return;

  // Erst die Reste des letzten Laufs wegräumen, dann umlenken: `databases()`
  // kennt nicht jeder Browser (Firefox), dort bleibt es beim Überschreiben.
  try {
    const existing = (await real.databases?.()) ?? [];
    await Promise.all(
      existing
        .map((entry) => entry.name)
        .filter((name): name is string => !!name && name.startsWith(DEMO_DB_PREFIX))
        .map(
          (name) =>
            new Promise<void>((resolve) => {
              const request = real.deleteDatabase(name);
              request.onsuccess = () => resolve();
              request.onerror = () => resolve();
              request.onblocked = () => resolve();
            }),
        ),
    );
  } catch {
    // Aufräumen ist Hygiene, keine Bedingung — die Trennung leistet der Vorsatz.
  }

  const redirected: IDBFactory = {
    open: (name: string, version?: number) => real.open(DEMO_DB_PREFIX + name, version),
    deleteDatabase: (name: string) => real.deleteDatabase(DEMO_DB_PREFIX + name),
    cmp: (first: unknown, second: unknown) => real.cmp(first, second),
    databases: async () => {
      const list = (await real.databases?.()) ?? [];
      return list
        .filter((entry) => entry.name?.startsWith(DEMO_DB_PREFIX))
        .map((entry) => ({ ...entry, name: entry.name!.slice(DEMO_DB_PREFIX.length) }));
    },
  } as unknown as IDBFactory;

  replaceGlobal(window, "indexedDB", redirected);
}

/**
 * Cache-Speicher stilllegen.
 *
 * Die App benutzt ihn nur zum LÖSCHEN (`caches.keys()` + `caches.delete()`,
 * beim Konto-Löschen und im Aufräumen-Knopf). In der Demo dürfte genau das
 * nicht durchgehen: dort läge der Vorrat des Service Workers der echten App,
 * und ein Klick in der Demo nähme ihr die Offline-Fähigkeit.
 */
function isolateCaches(): void {
  const inert = {
    keys: () => Promise.resolve([] as string[]),
    delete: () => Promise.resolve(false),
    has: () => Promise.resolve(false),
    match: () => Promise.resolve(undefined),
    open: () => Promise.reject(new Error("demo_mode_no_cache")),
  };
  replaceGlobal(window, "caches", inert);
}

/** Ein Netz-Fehler, wie ihn der Browser ohne Verbindung auch liefern würde. */
function offlineError(): TypeError {
  return new TypeError("Failed to fetch");
}

/**
 * Alles zumachen, was von selbst nach außen ginge.
 *
 * Abgewiesen wird wie bei fehlendem Netz, nicht mit einem eigenen Fehlerbild:
 * Die App ist auf „offline" ausgelegt und geht damit ordentlich um. Ein
 * erfundener Fehlerzustand wäre eine erfundene Oberfläche.
 *
 * Der Riegel liegt INNEN: `main-app.tsx` legt danach noch zwei eigene Hüllen um
 * `fetch` (Bündel-Kennung, Geräte-Sperre). Die rufen also diesen hier auf — er
 * lässt sich von einer späteren Hülle nicht umgehen.
 */
function isolateNetwork(): void {
  replaceGlobal(window, "fetch", () => Promise.reject(offlineError()));

  class BlockedXhr extends EventTarget {
    readonly readyState = 0;
    readonly status = 0;
    readonly responseText = "";
    // Die Felder `on…` gibt es hier aus demselben Grund wie unten bei
    // `BlockedWebSocket`: Ein echtes `XMLHttpRequest` verdrahtet sie als
    // Ereignis-Empfänger, eine selbst gebaute `EventTarget`-Klasse tut das
    // NICHT. Wer `xhr.onerror = …` schreibt — die übliche Schreibweise, und in
    // Fremd-Bibliotheken die häufigere —, würde sonst nie geweckt und wartete
    // ewig. Das wäre kein Abweisen mehr, sondern ein Hängen, und der Kopf
    // dieser Datei verspricht ausdrücklich das Erste (Befund des Testers).
    onerror: ((event: Event) => void) | null = null;
    onloadend: ((event: Event) => void) | null = null;
    open(): void {}
    setRequestHeader(): void {}
    abort(): void {}
    getAllResponseHeaders(): string {
      return "";
    }
    getResponseHeader(): string | null {
      return null;
    }
    send(): void {
      setTimeout(() => {
        const error = new Event("error");
        this.onerror?.(error);
        this.dispatchEvent(error);
        const done = new Event("loadend");
        this.onloadend?.(done);
        this.dispatchEvent(done);
      }, 0);
    }
  }
  replaceGlobal(window, "XMLHttpRequest", BlockedXhr);

  class BlockedWebSocket extends EventTarget {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    static readonly CLOSED = 3;
    readonly CONNECTING = 0;
    readonly OPEN = 1;
    readonly CLOSING = 2;
    readonly CLOSED = 3;
    readyState = 3;
    bufferedAmount = 0;
    extensions = "";
    protocol = "";
    binaryType: BinaryType = "blob";
    onopen: ((event: Event) => void) | null = null;
    onerror: ((event: Event) => void) | null = null;
    onclose: ((event: CloseEvent) => void) | null = null;
    onmessage: ((event: MessageEvent) => void) | null = null;

    constructor(readonly url: string) {
      super();
      // Wie ein Verbindungsversuch ohne Netz: erst ein Fehler, dann zu.
      setTimeout(() => {
        const error = new Event("error");
        this.onerror?.(error);
        this.dispatchEvent(error);
        const closed = new CloseEvent("close", { code: 1006, wasClean: false });
        this.onclose?.(closed);
        this.dispatchEvent(closed);
      }, 0);
    }
    send(): void {}
    close(): void {}
  }
  replaceGlobal(window, "WebSocket", BlockedWebSocket);

  if ("EventSource" in window) {
    class BlockedEventSource extends EventTarget {
      readonly readyState = 2;
      close(): void {}
    }
    replaceGlobal(window, "EventSource", BlockedEventSource);
  }

  replaceGlobal(navigator, "sendBeacon", () => false);

  // Der Service Worker der ECHTEN App läuft auf demselben Origin. Er darf von
  // der Demo weder eine Nachricht bekommen (`syncDeviceLockToServiceWorker`
  // reicht ihm sonst den Sperr-Stand des erfundenen Kontos) noch neu bestellt
  // werden. `ready` bleibt bewusst offen statt abgelehnt: ein hängendes
  // Versprechen zieht keine unbehandelte Ablehnung nach sich.
  if ("serviceWorker" in navigator) {
    const inert = {
      register: () => new Promise<never>(() => {}),
      getRegistration: () => Promise.resolve(undefined),
      getRegistrations: () => Promise.resolve([]),
      ready: new Promise<never>(() => {}),
      controller: null,
      startMessages: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    };
    replaceGlobal(navigator, "serviceWorker", inert);
  }

  // Anrufe: Die Verbindung selbst kommt ohne Signaling ohnehin nicht zustande.
  // Was ohne diesen Riegel trotzdem hinausginge, ist das Sammeln der
  // Kandidaten — eine `RTCPeerConnection` mit STUN/TURN-Servern fragt die
  // Server, sobald sie gebaut ist. Ohne Server-Liste sammelt sie nur die
  // Adressen des eigenen Geräts, und die verlassen es nie. Die Klasse bleibt
  // sonst die echte: ein Stumpf würde den Anruf-Bildschirm brechen, und ein
  // gebrochener Bildschirm ist eine erfundene Oberfläche.
  const RealPeerConnection = window.RTCPeerConnection;
  if (RealPeerConnection) {
    class LocalOnlyPeerConnection extends RealPeerConnection {
      constructor(config?: RTCConfiguration) {
        super({ ...(config ?? {}), iceServers: [] });
      }
    }
    replaceGlobal(window, "RTCPeerConnection", LocalOnlyPeerConnection);
  }
}

/**
 * Keep the demo out of the real app's tab coordination (3193, P5-1).
 *
 * Web Locks and `BroadcastChannel` are not storage and not network, yet they
 * reach every tab of the origin. The demo runs the real signaling mux, which
 * asks for and holds `aregoland-signaling-line` although its socket never
 * opens: a real tab opened next to it stood in "used in another window", and
 * its messages and calls waited until the demo tab closed. Measured on dev
 * with only a demo tab open: the lock held at 5, 15, 30 and 45 s.
 *
 * Same answer as for IndexedDB: a name prefix, not a stub. Inside the demo the
 * locks and channels work as before — two demo tabs still coordinate with each
 * other — they just never meet a name of the real app. `query()` shows only
 * the demo's own entries, under their unprefixed names.
 */
function isolateTabCoordination(): void {
  const realLocks = navigator.locks;
  if (realLocks) {
    const own = (list: LockInfo[] | undefined): LockInfo[] =>
      (list ?? [])
        .filter((entry) => entry.name?.startsWith(DEMO_TAB_PREFIX))
        .map((entry) => ({ ...entry, name: entry.name!.slice(DEMO_TAB_PREFIX.length) }));
    const request = realLocks.request.bind(realLocks) as (name: string, ...rest: unknown[]) => Promise<unknown>;
    const prefixed = {
      request: (name: string, ...rest: unknown[]) => request(DEMO_TAB_PREFIX + String(name), ...rest),
      query: async (): Promise<LockManagerSnapshot> => {
        const snapshot = await realLocks.query();
        return { held: own(snapshot.held), pending: own(snapshot.pending) };
      },
    } as unknown as LockManager;
    replaceGlobal(navigator, "locks", prefixed);
  }

  const RealChannel = window.BroadcastChannel;
  if (RealChannel) {
    class DemoChannel extends RealChannel {
      constructor(name: string) {
        super(DEMO_TAB_PREFIX + String(name));
      }
    }
    replaceGlobal(window, "BroadcastChannel", DemoChannel);
  }
}

/**
 * Abfragen stilllegen, die dem Nutzer einen System-Dialog vorlegen würden.
 *
 * Sie schicken nichts hinaus — aber ein Berechtigungs-Dialog quer über dem
 * Bild ist in einem Bildschirmfoto, das nach außen geht, das Erste, was man
 * sieht. Sie antworten darum gar nicht, statt abzulehnen: eine Ablehnung wäre
 * eine Aussage, die der Nutzer nie getroffen hat.
 */
function silencePermissionPrompts(): void {
  if (navigator.storage) {
    replaceGlobal(navigator.storage, "persist", () => Promise.resolve(false));
  }
  replaceGlobal(navigator, "geolocation", {
    getCurrentPosition: () => {},
    watchPosition: () => 0,
    clearWatch: () => {},
  });
  if (typeof Notification !== "undefined") {
    try {
      Object.defineProperty(Notification, "requestPermission", {
        value: () => Promise.resolve(Notification.permission),
        configurable: true,
        writable: true,
      });
    } catch {
      // Kein Grund zum Abbruch: hier geht nichts nach draußen und nichts in
      // den echten Speicher — es ginge nur um ein ruhiges Bild.
    }
  }
}

/**
 * Die Kennzeichen der nativen Hülle entfernen.
 *
 * `isTauri()` (src/app/lib/tauri-bridge.ts) fragt genau diese beiden Namen ab,
 * und daran hängt der ganze native Pfad: der Spiegel des localStorage in die
 * app-private Ablage, der IndexedDB-Abzug, die Push-Anmeldung, die
 * Version-Prüfung. Ohne sie ist all das ein No-Op — und damit ist die
 * gefährlichste Richtung zu: dass der Spiegel die erfundenen Daten in die
 * native Ablage des echten Kontos trägt, aus der der nächste echte Start sie
 * zurückholen würde.
 */
function isolateNativeShell(): void {
  const shell = window as unknown as Record<string, unknown>;
  delete shell.__TAURI_INTERNALS__;
  delete shell.__TAURI__;
  if (shell.__TAURI_INTERNALS__ !== undefined || shell.__TAURI__ !== undefined) {
    throw new Error("demo_isolation_failed:tauri_globals");
  }
}

/**
 * Die Kennung der Demo in der Adresse halten.
 *
 * Die App streicht beim Start eigene Parameter aus der Adresse (`?qr=`,
 * `?invite=`, `?theme=`) und schreibt den Rest zurück — `demo=1` überlebt das.
 * Eine Stelle wirft die Adresse aber ganz weg (CloudProviderSettingsSheet nach
 * einer Cloud-Anmeldung). Danach führte ein Neuladen aus der Demo heraus und
 * in die ECHTE App, ohne dass jemandem der Unterschied auffiele. Darum wird die
 * Kennung hier bei jedem Adress-Wechsel wieder angehängt.
 *
 * This covers `pushState`/`replaceState` only. A full navigation off the page
 * (the Google Drive login sets `location.href`) cannot be patched from here:
 * `location` is unforgeable. That door is `isDemoRun()` (`demo-run.ts`), asked
 * by `leaveForGoogleAuthorize` before it leaves (3193, P5-6).
 */
function keepDemoMarkerInUrl(marker: string): void {
  const patch = (original: History["replaceState"]) =>
    function (this: History, data: unknown, unused: string, url?: string | URL | null) {
      const next = new URL(url ?? window.location.href, window.location.href);
      if (!next.searchParams.has(marker)) next.searchParams.set(marker, "1");
      return original.call(this, data, unused, next.pathname + next.search + next.hash);
    };
  history.replaceState = patch(history.replaceState);
  history.pushState = patch(history.pushState);
}

/**
 * Alle Türen zumachen. Wirft, wenn eine offen bliebe — der Aufrufer startet
 * die App dann nicht.
 */
export async function installDemoIsolation(marker: string): Promise<void> {
  isolateStorage();
  await isolateIndexedDb();
  isolateCaches();
  isolateNetwork();
  isolateTabCoordination();
  isolateNativeShell();
  silencePermissionPrompts();
  keepDemoMarkerInUrl(marker);
  // Last: `true` must mean every door above stands (see `demo-run.ts`).
  markDemoRun();
}
