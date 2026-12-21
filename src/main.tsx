// Dünner Boot-Lader (Speicher-Umbau): VOR dem eigentlichen App-Code läuft die
// Rückholung des localStorage aus dem nativen Spiegel — der App-Code (main-app)
// liest localStorage schon beim Modul-Import, und App.tsx erzeugt ohne
// `aregoland_identity` still ein NEUES Konto. Darum ist der ganze frühere
// main.tsx-Inhalt nach ./main-app.tsx gezogen und lädt hier erst NACH der
// Rückholung (dynamischer Import = eigener Chunk, der Import wartet).
//
// Im Browser/PWA kehrt restoreLocalStorageIfWiped() sofort zurück (keine
// Tauri-Hülle) — der Umweg kostet dort nichts Messbares. Der statische
// Boot-Splash aus index.html steht währenddessen ohnehin schon.

import { isPlaygroundHost } from "./app/lib/playground-host";
import { RESTORE_FAILURE_TEXT, holdMirrorAside, restoreIdbIfWiped, restoreLocalStorageIfWiped } from "./app/lib/native/storage-mirror-boot";
import { openDeviceVault } from "./app/lib/vault/local-vault";
import { markBoot, noteClaim } from "./app/lib/load-times";
import { claimAppInstance, claimWaited } from "./app/lib/app-instance";
import { mayReloadForMissingChunk } from "./app/lib/chunk-reload-guard";
import { sayBootStuck } from "./app/lib/boot-stuck-notice";
import { isShellRestartPage, restartShellFromHere } from "./app/lib/native/shell-restart";

/**
 * Der Demo-Modus (Deckblatt 1703) hängt an derselben Stelle wie die Rückholung
 * — aus demselben Grund: was den Speicher betrifft, muss VOR dem ersten
 * App-Modul geschehen sein.
 *
 * Die Prüfung steht hier ausgeschrieben und der Rest wird NACHGELADEN. Damit
 * wächst das Start-Bündel um diese eine Zeile und um sonst nichts (**P10**):
 * Der Bau-Wächter zählt nur statisch verkettete Stücke, und der Vorrat des
 * Service Workers nimmt genau dieselbe Liste. Wer die App normal öffnet, lädt
 * vom Demo-Modus nie eine Zeile und hat auch nichts davon auf dem Gerät.
 *
 * Erreichbar, aber von nirgends verlinkt: `?demo=1` steht in keiner Oberfläche
 * und in keinem Menü.
 */
const demoRequested = new URLSearchParams(window.location.search).has("demo");

/**
 * How long the start may wait on the device before the start screen says it is
 * not through. Longer than main-app's 8 s: the native restore of a full mirror
 * runs inside it, and a slow device must not be told it is stuck.
 */
const BOOT_DEADLINE_MS = 15_000;

/** The start chain itself; the IIFE below catches whatever it throws. */
async function runBoot(): Promise<void> {
  // 4980: the page a restarting desktop shell left the app for. It runs no
  // app and takes no lock — the old page is gone before the shell restarts,
  // so the new window never waits for it (`shell-restart.ts`).
  if (isShellRestartPage()) {
    await restartShellFromHere();
    return;
  }
  if (demoRequested) {
    // 3642n: the demo shuts the network before the app loads (demo-isolation),
    // and the core's module is a fetch of the app's own bundle — so it is
    // fetched first. Only the module: the core itself starts below, on the
    // demo's store. (`core/index.ts`, not app-core: that one binds the store.)
    const { loadCore } = await import("./app/lib/core");
    await loadCore();
    // 3642by: the cards module too (card 0.134.5) — after the fence it could
    // never come.
    await (await import("./app/lib/core/cards-core")).loadCardsModule();
    const { startDemoMode } = await import("./demo/demo-boot");
    // Steht die Trennung vom echten Konto nicht, wird der App-Rumpf gar nicht
    // erst geladen — der Abbruch-Bildschirm steht dann schon.
    if (!(await startDemoMode())) return;
    // Die Rückholung wird übersprungen: sie holt den Stand des ECHTEN Kontos
    // aus der nativen Ablage zurück, und genau der soll hier nicht auftauchen.
    await startCore();
    // 5527ce: the invented house is the core's record, so it is built only
    // now that the core stands — before the app reads the houses.
    try {
      await (await import("./demo/demo-haus")).seedDemoHaus();
    } catch (err) {
      console.warn("[demo] the invented house was not built", err);
    }
    await import("./main-app");
    return;
  }
  // 1902z: Eine laufende App je Browser-Profil — VOR allem, was den Speicher
  // liest oder schreibt. Hält ein anderes Fenster sie, steht hier der Hinweis
  // mit „Hier verwenden", und die App startet erst, wenn dieses Fenster dran
  // ist (`app-instance.ts`). Zwei laufende Fenster überschrieben einander den
  // Speicher (gemessen: eine geschriebene Nachricht verschwand, L6).
  // 5681: the claim itself can stay silent too — a lock request whose callback
  // never runs (measured 5678: an aged Firefox stood 80 min on the spinner, no
  // notice). The same deadline covers it; the claim clears it as soon as the
  // lock answers, either way — the stand-back notice stays a wait for the person.
  const claimDeadline = setTimeout(sayBootStuck, BOOT_DEADLINE_MS);
  await claimAppInstance(() => clearTimeout(claimDeadline));
  clearTimeout(claimDeadline);
  // 6067: a page that stood on the notice counts its start from here (0.136).
  noteClaim(claimWaited());
  // 3204 (P1-5): from here on nothing waits for the person — only for this
  // device (native restore, the vault's IndexedDB and Web Lock, the piece of
  // main-app). Any of them can stay silent for good (an `indexedDB.open` that
  // never fires, a lock a frozen tab holds), and the dead-man that says so
  // lives in main-app, which then never loads. So the same notice is armed
  // here, until main-app has armed its own. A start that comes through late
  // still takes the screen away.
  const deadline = setTimeout(sayBootStuck, BOOT_DEADLINE_MS);
  try {
    await bootOnStore();
  } finally {
    clearTimeout(deadline);
  }
}

/** Everything after the instance claim: restore, vault, IndexedDB, app. */
async function bootOnStore(): Promise<void> {
  try {
    await restoreLocalStorageIfWiped();
  } catch {
    // Fehler-Markierung setzt die Rückholung selbst (window.__aregolandRestoreFailed).
  }
  // 2942: A failed restore STOPS the start, before the vault. Going on created
  // a silent new account (App.tsx sees no identity) and the vault opened a
  // fresh header over the mirror's — the next start then found "something
  // there", restored nothing and swept the old mirror away. The mirror still
  // holds everything; the retry reloads and tries the restore again.
  // 3461cq: the test world's store is its own and starts empty — a failed
  // restore there has nothing of a person's to protect, and stopping would
  // leave a test device stuck without a way back. It starts; the mirror stays
  // off this session, and the scenario `connection.native-store` reports why.
  if (window.__aregolandRestoreFailed && !isPlaygroundHost()) {
    const { showBootReason } = await import("./app/lib/boot-splash");
    showBootReason({
      title: RESTORE_FAILURE_TEXT.title,
      body: RESTORE_FAILURE_TEXT.body,
      action: { label: RESTORE_FAILURE_TEXT.retry, onAction: () => window.location.reload() },
      // 2942aj: a mirror that is short for good fails at every start — the
      // second way out sets it aside (kept, not deleted) and starts without it.
      secondAction: {
        label: RESTORE_FAILURE_TEXT.startFresh,
        onAction: () => {
          void holdMirrorAside().catch(() => { /* the anchor stays; the next start offers it again */ })
            .finally(() => window.location.reload());
        },
      },
    });
    return;
  }
  // Der Geräte-Tresor (Card 0.88): NACH der Rückholung, die roh zurückspielt,
  // und VOR allem, was den Schlüssel-Speicher liest. Ab hier sieht die App nur
  // noch die entschlüsselte Sicht, und alles, was sie schreibt, liegt
  // versiegelt. Öffnet er nicht, startet die App NICHT — sie legte sonst über
  // Daten, die sie nicht lesen kann, ein neues Konto an (P16); der
  // Start-Schirm sagt stattdessen, warum.
  const vaultOpened = await openDeviceVault();
  markBoot("vault"); // 4433g: real load times (0.136)
  if (vaultOpened.state === "failed") {
    const { showVaultFailure } = await import("./app/lib/vault/boot-failure");
    showVaultFailure(vaultOpened.reason);
    return;
  }
  try {
    // Signal/MLS-Krypto-Bestände (IndexedDB) — ebenfalls VOR dem App-Code:
    // sonst erzeugte der Key-Manager aus einer geräumten DB still eine neue
    // Identität (neue registrationId → alle MLS-Records unauffindbar).
    await restoreIdbIfWiped();
  } catch {
    // dito — Fehler-Markierung (__aregolandIdbRestoreFailed) pausiert den Abzug.
  }
  markBoot("restore"); // 6067: where a slow start hangs (0.136)
  await startCore();
  markBoot("core");
  await import("./main-app");
}

/**
 * 3642n: the app model runs in the core (WebAssembly, card 0.134). It starts
 * over the store door, so AFTER the restore and the vault, and BEFORE the
 * app's own code, whose module adapters ask it synchronously. A start piece
 * (precached, vite.config.ts `aregoland-core`), so it is there offline too.
 */
async function startCore(): Promise<void> {
  const { startAppCore } = await import("./app/lib/core/app-core");
  // 6067: the module fetched and compiled, before the core starts on the store (0.136).
  await (await import("./app/lib/core")).loadCore();
  markBoot("wasm");
  await startAppCore();
}

/**
 * 2912: a failed step (typically `import("./main-app")` after a deploy, when
 * the hashed piece is gone) must not leave the static splash up forever — the
 * dead-man that would take it away lives in main-app itself. One reload under
 * the same brake as the screen pieces (`chunk-reload-guard.ts`); after that the
 * start screen says that the start did not finish, with a retry.
 */
void (async () => {
  try {
    await runBoot();
  } catch (err) {
    console.error("[boot] start failed", err);
    if (mayReloadForMissingChunk()) {
      window.location.reload();
      return;
    }
    sayBootStuck();
  }
})();
