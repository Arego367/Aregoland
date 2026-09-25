// Aufgabe 781 — Der Umzug der Bestands-Daten. Beide Wege, die etwas verlieren könnten.
//
// 1) NACHRICHTEN: Bilder/Sprachnachrichten steckten als Base64 IN der Nachricht.
//    `migrateInlineChatMedia` holt sie heraus. Geprüft wird, dass dabei nichts
//    verloren geht — die Bytes liegen danach im Medien-Speicher, die Nachricht
//    trägt die `mediaId`, Metadaten und Text bleiben unangetastet.
// 2) AUSWAHL: Der Sicherungs-Umfang war nach Kategorien geschnitten, jetzt nach
//    Kacheln. `migrateLegacyScope` zieht ihn um — ohne dem Nutzer still etwas
//    an- oder abzuschalten (im Zweifel die sichernde Richtung).
//
// Lauf:  npx tsx tests/chat-media-migration.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

// ── Browser-Ersatz ──────────────────────────────────────────────────────────
// The migration finds the room histories through `localStorageKeys()`, which
// walks `localStorage.key(i)` up to `length` — the stand-in has to offer both.
function makeLocalStorage() {
  return new Proxy({}, {
    get(t, k) {
      if (k === "getItem") return (key) => (key in t ? t[key] : null);
      if (k === "setItem") return (key, v) => { t[key] = String(v); };
      if (k === "removeItem") return (key) => { delete t[key]; };
      if (k === "length") return Object.keys(t).length;
      if (k === "key") return (i) => Object.keys(t)[i] ?? null;
      // Anything else goes red, not empty — a missing method answered
      // `undefined` once and hid a whole sweep (2118).
      throw new Error(`localStorage stand-in has no ${String(k)}`);
    },
  });
}

// Eigenbau-IndexedDB, nur was `chat-media.ts` nutzt (put/get/getKey/delete +
// Schlüssel-Cursor). Bewusst kein fake-indexeddb: eine Fremd-Abhängigkeit
// braucht Aras' Freigabe und lohnt dafür nicht.
const rows = new Map();
function makeIndexedDB() {
  const fire = (obj, ev) => queueMicrotask(() => obj[ev]?.());
  const store = {
    put: (v) => { rows.set(v.id, v); return {}; },
    get: (k) => { const r = {}; queueMicrotask(() => { r.result = rows.get(k); r.onsuccess?.(); }); return r; },
    getKey: (k) => { const r = {}; queueMicrotask(() => { r.result = rows.has(k) ? k : undefined; r.onsuccess?.(); }); return r; },
    delete: (k) => { rows.delete(k); return {}; },
    indexNames: { contains: () => true },
    createIndex: () => {},
  };
  return {
    open: () => {
      const req = {};
      queueMicrotask(() => {
        req.result = {
          objectStoreNames: { contains: () => false },
          createObjectStore: () => store,
          transaction: () => {
            const tx = { objectStore: () => store };
            queueMicrotask(() => tx.oncomplete?.());
            return tx;
          },
          onversionchange: null,
        };
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
}

globalThis.localStorage = makeLocalStorage();
globalThis.indexedDB = makeIndexedDB();

// ── 1) Nachrichten-Umzug ────────────────────────────────────────────────────

localStorage.setItem("aregoland_msg_a:b", JSON.stringify([
  { id: "m1", text: "hallo", type: "text" },
  { id: "m2", text: "Foto", type: "image", fileData: "data:image/jpeg;base64,AAA", fileMime: "image/jpeg", fileName: "f.jpg" },
  { id: "m3", text: "Anhang", type: "file", fileData: "data:application/pdf;base64,CCC", fileMime: "application/pdf", fileName: "d.pdf" },
]));
localStorage.setItem("aregoland_space_chats", JSON.stringify({
  ch1: [{ id: "s1", text: "Sprachnachricht", type: "audio", fileData: "data:audio/webm;base64,BBB", fileMime: "audio/webm" }],
}));

const { migrateInlineChatMedia } = await import("../src/app/lib/chat-media.ts");
await migrateInlineChatMedia();

const msgs = JSON.parse(localStorage.getItem("aregoland_msg_a:b"));
const spc = JSON.parse(localStorage.getItem("aregoland_space_chats"));

ok("Text-Nachricht bleibt unangetastet", msgs[0].text === "hallo" && !msgs[0].mediaId && !msgs[0].fileData);
ok("Bild: Bytes raus, Verweis rein", !msgs[1].fileData && !!msgs[1].mediaId);
ok("Bild: Name und MIME bleiben in der Nachricht", msgs[1].fileName === "f.jpg" && msgs[1].fileMime === "image/jpeg");
ok("Bild: Bytes unverändert im Medien-Speicher", rows.get(msgs[1].mediaId)?.dataUrl === "data:image/jpeg;base64,AAA");
ok("Bild zählt als photo, Herkunft direct", rows.get(msgs[1].mediaId)?.kind === "photo" && rows.get(msgs[1].mediaId)?.origin === "direct");
// Ein PDF ist `file` und hängt damit an der Kachel selbst, nicht am Fotos-Schalter.
ok("Anhang zählt als file", rows.get(msgs[2].mediaId)?.kind === "file");
ok("Haus-Sprachnachricht umgezogen", !spc.ch1[0].fileData && !!spc.ch1[0].mediaId);
ok("Haus: voice, Herkunft space (Kachel Haus, nicht Menschen)",
  rows.get(spc.ch1[0].mediaId)?.kind === "voice" && rows.get(spc.ch1[0].mediaId)?.origin === "space");
ok("Marke gesetzt", !!localStorage.getItem("aregoland_chat_media_migrated"));

const before = rows.size;
await migrateInlineChatMedia();
ok("zweiter Lauf tut nichts (idempotent)", rows.size === before);

// ── 2) Umzug der Auswahl ────────────────────────────────────────────────────

// Der Alt-Stand eines Nutzers: Kontakte an, Chats bewusst AUS (der frühere
// Default), Tagebuch an.
localStorage.setItem("aregoland_cloud_backup_scope", JSON.stringify({
  profile: { backup: true, load: true },
  people: { backup: true, load: true },
  chats: { backup: false, load: false },
  chatMedia: { backup: false, load: false },
  calendar: { backup: true, load: true },
  tasks: { backup: true, load: true },
  diary: { backup: true, load: true },
  spaces: { backup: false, load: false },
  world: { backup: true, load: true },
  settings: { backup: true, load: true },
  cloudFiles: { backup: true, load: true },
  kreis: { backup: true, load: true },
  pocketMoney: { backup: true, load: true },
}));

const scopeMod = await import("../src/app/lib/cloud-backup-scope.ts");
const scope = scopeMod.getCloudBackupScope();

// people war an → Menschen an. Hätte `chats: false` die Kachel abgeschaltet,
// verlöre der Nutzer still die Sicherung seiner KONTAKTE.
ok("Menschen bleibt an (people war an, trotz chats aus)", scope.menschen.backup === true);
ok("Menschen: Medien aus (chats/chatMedia waren aus)", scope.menschen.photos === false && scope.menschen.voice === false);
// Tagebuch-Medien reisten immer schon mit der Kategorie `diary` mit.
ok("Tagebuch: Medien erben 'an' (sie waren faktisch dabei)", scope.diary.photos === true && scope.diary.voice === true);
ok("Haus bleibt aus (spaces war aus)", scope.community.backup === false);
ok("Mein Konto an (profile+settings waren an)", scope.account.backup === true);
ok("Alltag an (calendar+tasks waren an)", scope.calendar.backup === true);
ok("Umzug ist festgeschrieben (kein Alt-Schnitt mehr)",
  !("people" in JSON.parse(localStorage.getItem("aregoland_cloud_backup_scope"))));

// Der andere Fall: wer Chats sicherte, bekam die Bilder mit — die dürfen ihm
// beim Umzug nicht still abhandenkommen.
localStorage.setItem("aregoland_cloud_backup_scope", JSON.stringify({
  people: { backup: true, load: true },
  chats: { backup: true, load: true },
  chatMedia: { backup: false, load: false },
  profile: { backup: true, load: true },
}));
const scope2 = scopeMod.getCloudBackupScope();
ok("Chat-Medien erben 'an', wenn der Verlauf gesichert wurde",
  scope2.menschen.photos === true && scope2.menschen.voice === true);

// Der Medien-Schalter greift nur auf Medien-Kategorien, nicht auf den Text.
ok("Fotos-Schalter steuert chatMedia", scopeMod.shouldSyncMediaKind("chatMedia", "photo") === true);
scopeMod.setCloudBackupTile("menschen", { photos: false });
ok("Fotos abgewählt → Foto geht nicht mit", scopeMod.shouldSyncMediaKind("chatMedia", "photo") === false);
ok("… die Sprachnachricht aber schon", scopeMod.shouldSyncMediaKind("chatMedia", "voice") === true);
ok("… und der Chat-TEXT bleibt unberührt", scopeMod.shouldBackupCategory("chats") === true);
// Ohne Art im Pfad (Element aus der Zeit davor): im Zweifel mitnehmen.
ok("unbekannte Art wird im Zweifel mitgenommen", scopeMod.shouldSyncMediaKind("chatMedia", undefined) === true);
// Ein PDF hat keinen eigenen Schalter — es hängt an der Kachel.
ok("Anhang hängt an der Kachel, nicht am Fotos-Schalter", scopeMod.shouldSyncMediaKind("chatMedia", "file") === true);

console.log(failed ? `\n${failed} FEHLGESCHLAGEN` : "\nALLE TESTS GRÜN");
process.exit(failed ? 1 : 0);
