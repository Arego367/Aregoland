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

void (async () => {
  // 1327a: Entwurfs-Vorlage „Stundenplan im Kreis" — steht VOR allem anderen.
  // Trifft der Parameter zu, startet die App gar nicht; es kommt allein der
  // Entwurf mit erfundenen Daten (`main-draft.tsx`, dort steht das Warum).
  // Nachgeladen, damit das Stück bei allen anderen nie über die Leitung geht.
  try {
    if (new URLSearchParams(window.location.search).get("entwurf") === "stundenplan") {
      const { startTimetableDraft } = await import("./main-draft");
      await startTimetableDraft();
      return;
    }
  } catch {
    // Entwurf kaputt/nicht ladbar? Dann normal weiter in die App — eine
    // Entscheidungs-Vorlage darf den Start nie verhindern.
  }

  try {
    await restoreLocalStorageIfWiped();
  } catch {
    // Rückholung darf den Start nie verhindern — Fehler-Markierung setzt sie
    // selbst (window.__aregolandRestoreFailed, pausiert den Spiegel).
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
