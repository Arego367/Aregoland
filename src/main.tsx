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

import { restoreIdbIfWiped, restoreLocalStorageIfWiped } from "./app/lib/native/storage-mirror-boot";
import { openDeviceVault } from "./app/lib/vault/local-vault";
import { claimAppInstance } from "./app/lib/app-instance";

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

void (async () => {
  if (demoRequested) {
    const { startDemoMode } = await import("./demo/demo-boot");
    // Steht die Trennung vom echten Konto nicht, wird der App-Rumpf gar nicht
    // erst geladen — der Abbruch-Bildschirm steht dann schon.
    if (!(await startDemoMode())) return;
    // Die Rückholung wird übersprungen: sie holt den Stand des ECHTEN Kontos
    // aus der nativen Ablage zurück, und genau der soll hier nicht auftauchen.
    await import("./main-app");
    return;
  }
  // 1902z: Eine laufende App je Browser-Profil — VOR allem, was den Speicher
  // liest oder schreibt. Hält ein anderes Fenster sie, steht hier der Hinweis
  // mit „Hier verwenden", und die App startet erst, wenn dieses Fenster dran
  // ist (`app-instance.ts`). Zwei laufende Fenster überschrieben einander den
  // Speicher (gemessen: eine geschriebene Nachricht verschwand, L6).
  await claimAppInstance();
  try {
    await restoreLocalStorageIfWiped();
  } catch {
    // Rückholung darf den Start nie verhindern — Fehler-Markierung setzt sie
    // selbst (window.__aregolandRestoreFailed, pausiert den Spiegel).
  }
  // Der Geräte-Tresor (Card 0.88): NACH der Rückholung, die roh zurückspielt,
  // und VOR allem, was den Schlüssel-Speicher liest. Ab hier sieht die App nur
  // noch die entschlüsselte Sicht, und alles, was sie schreibt, liegt
  // versiegelt. Öffnet er nicht, startet die App NICHT — sie legte sonst über
  // Daten, die sie nicht lesen kann, ein neues Konto an (P16); der
  // Start-Schirm sagt stattdessen, warum.
  const vaultOpened = await openDeviceVault();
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
  await import("./main-app");
})();
