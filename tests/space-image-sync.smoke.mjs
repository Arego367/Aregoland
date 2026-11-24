// 814: Bilder im Raum-Sync-Payload — Regressionsnetz.
//
// Der Sync-Payload trug Haus-Icon und Custom-Emojis als Base64 INLINE: ein
// Alltags-Haus (Icon + 5 Emojis) kam so auf ~124 KB pro Sync und Empfänger —
// und bis zur Rohr-Reparatur (815, Sync-Größengrenze) kam so ein Sync gar
// nicht erst an (readBody kappte bei 8 KB, der Fehler war beidseitig stumm).
// Jetzt reisen die Bytes AES-GCM-verschlüsselt im Objekt-Speicher, der Sync
// trägt nur Refs (space-image-refs.ts).
//
// Abgesichert:
//   • buildSyncPayload trägt KEINE Bild-dataURLs mehr — weder Icon noch
//     Emojis; der Payload eines Hauses mit Icon + 20 Emojis bleibt unter
//     einer harten Größenschranke (DER Test, der 814 gefangen hätte).
//   • Die Refs (Icon + Emoji-Bündel) reisen im Payload mit; Emoji-Icons
//     (winzig) bleiben inline.
//   • sanitizeAppearance nimmt kein Bild-Banner mehr an (toter Pfad,
//     entfernt) — Farbe ja, Alt-Client-Inline-Bild-Icon weiterhin ja.
//   • sanitizeSpaceImageRef/applyIncomingImageRefs: wohlgeformte Refs werden
//     übernommen, kaputte/überdimensionierte verworfen; unveränderte Refs
//     melden „nichts zu tun".
//
// Läuft als:  npx tsx tests/space-image-sync.smoke.mjs

// ── localStorage-Ersatz + Browser-Globals (vor dem Import setzen) ────────────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.CustomEvent = class CustomEvent { constructor(type, opts) { this.type = type; Object.assign(this, opts); } };

const { buildSyncPayload, sanitizeAppearance, APPEARANCE_KEY } = await import("../src/app/lib/spaces-domain.ts");
const {
  applyIncomingImageRefs,
  loadSpaceImageRefs,
  saveSpaceImageRefs,
  sanitizeSpaceImageRef,
  sanitizeEmojiBundleRef,
} = await import("../src/app/lib/space-image-refs.ts");
// The icon cap is the core's (`MAX_ENCRYPTED_IMAGE_BYTES`, house_images.rs; 5202h).
const MAX_ENCRYPTED_IMAGE_BYTES = 1_048_576;

let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}

const SPACE_ID = "space-image-sync-test";
// Keys carry a UUID as last segment, like the upload path mints them.
const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const U3 = "33333333-3333-4333-8333-333333333333";
const FOUNDER = "founder@aregoland";

// Realistische Alltagsgrößen (gemessen mit der echten Resize-Logik in echtem
// Chromium an echten Bildern): Icon 256px PNG ≈ 36 KB dataURL, Emoji 128px
// PNG ≈ 15 KB dataURL.
const iconDataUrl = "data:image/png;base64," + "A".repeat(36_000);
const emojiDataUrl = "data:image/png;base64," + "B".repeat(15_000);

const members = Array.from({ length: 25 }, (_, i) => ({
  deviceId: i === 0 ? FOUNDER : `mitglied-${i}@aregoland`,
  displayName: i === 0 ? "Frau Schmidt" : `Kind Nummer ${i}`,
  role: i === 0 ? "founder" : "guest",
  roles: i === 0 ? ["founder"] : ["schueler"],
  joinedAt: "2026-01-01T00:00:00.000Z",
}));

const space = {
  id: SPACE_ID, name: "Klasse 4b", description: "Testhaus", template: "school",
  color: "from-purple-600 to-fuchsia-500", founderId: FOUNDER,
  members, channels: [], posts: [], rooms: [], customRoles: [], tags: [],
  visibility: "private", reports: [],
};

// ── 1. Bestands-Lage nachstellen: Icon + 20 Emojis in den lokalen Stores ────
localStorage.setItem(APPEARANCE_KEY, JSON.stringify({
  [SPACE_ID]: {
    icon: { type: "image", value: iconDataUrl },
    banner: { type: "color", value: "from-purple-600 to-fuchsia-500" },
  },
}));
localStorage.setItem("aregoland_space_custom_emojis", JSON.stringify({
  [SPACE_ID]: Array.from({ length: 20 }, (_, i) => ({
    id: `em-${i}`, spaceId: SPACE_ID, shortcode: `logo_${i}`,
    imageData: emojiDataUrl, mime: "image/png",
    createdAt: "2026-01-01T00:00:00.000Z", createdBy: FOUNDER,
  })),
}));
// Refs, wie sie der Upload-Pfad hinterlegt (Bytes liegen im Objekt-Speicher).
saveSpaceImageRefs(SPACE_ID, {
  icon: { storageKey: `space-images/${SPACE_ID}/${U1}`, keyB64: "k".repeat(44), ivB64: "i".repeat(16), size: 27_000, mime: "image/png", uploadedBy: FOUNDER, uploadedAt: "2026-07-01T00:00:00.000Z" },
  emojiBundle: { storageKey: `space-images/${SPACE_ID}/${U2}`, keyB64: "k".repeat(44), ivB64: "i".repeat(16), size: 230_000, mime: "application/json", count: 20, uploadedBy: FOUNDER, uploadedAt: "2026-07-01T00:00:00.000Z" },
  iconLoadedKey: `space-images/${SPACE_ID}/${U1}`,
  emojiLoadedKey: `space-images/${SPACE_ID}/${U2}`,
});

// ── 2. Payload bauen und vermessen ──────────────────────────────────────────
const payload = buildSyncPayload(space, FOUNDER);
const json = JSON.stringify(payload);

ok(!json.includes("data:image/"), "Payload trägt keine einzige Bild-dataURL mehr (Icon + 20 Emojis liegen im Objekt-Speicher)");
ok(payload.customEmojis === undefined, "customEmojis (inline-Base64) wird nicht mehr gesendet");
ok(payload.appearance?.icon === undefined, "Bild-Icon reist nicht inline im appearance-Feld");
ok(payload.appearance?.banner?.type === "color", "Banner-Farbe bleibt inline erhalten");
ok(payload.spaceImages?.icon?.storageKey === `space-images/${SPACE_ID}/${U1}`, "Icon-Ref reist im spaceImages-Feld");
ok(payload.spaceImages?.emojiBundle?.count === 20, "Emoji-Bündel-Ref (mit Anzahl) reist im spaceImages-Feld");
// Vorher: dieses Haus (Icon + 20 Emojis inline) = ~347 KB. Schranke bewusst
// hart: reist je ein Bild wieder inline mit, reißt sie sofort.
ok(json.length < 20_000, `Payload eines Hauses mit Icon + 20 Emojis bleibt klein (${json.length} Zeichen < 20000; vorher ~347000)`);

// Emoji-Icon (winzig) bleibt inline:
localStorage.setItem(APPEARANCE_KEY, JSON.stringify({ [SPACE_ID]: { icon: { type: "emoji", value: "🦊" } } }));
const emojiIconPayload = buildSyncPayload(space, FOUNDER);
ok(emojiIconPayload.appearance?.icon?.value === "🦊", "Emoji-Icon bleibt inline (kein Objekt-Speicher-Umweg für 4 Bytes)");

// ── 3. sanitizeAppearance: Bild-Banner ist tot, Alt-Inline-Icon lebt ────────
ok(sanitizeAppearance({ banner: { type: "image", value: iconDataUrl } }) === undefined,
  "sanitizeAppearance verwirft Bild-Banner (war nie erzeugbar/gerendert — toter Pfad entfernt)");
ok(sanitizeAppearance({ banner: { type: "color", value: "from-a to-b" } })?.banner?.value === "from-a to-b",
  "sanitizeAppearance nimmt Banner-Farbe an");
ok(sanitizeAppearance({ icon: { type: "image", value: iconDataUrl } })?.icon?.type === "image",
  "sanitizeAppearance nimmt Alt-Client-Inline-Bild-Icon weiter an (Abwärtskompatibilität)");

// ── 4. Ref-Härtung + Übernahme beim Empfänger ───────────────────────────────
const goodRef = { storageKey: `space-images/${SPACE_ID}/${U3}`, keyB64: "k".repeat(44), ivB64: "i".repeat(16), size: 20_000, mime: "image/png", uploadedBy: FOUNDER, uploadedAt: "2026-07-02T00:00:00.000Z" };
ok(sanitizeSpaceImageRef(goodRef, MAX_ENCRYPTED_IMAGE_BYTES, SPACE_ID)?.storageKey === goodRef.storageKey, "wohlgeformte Icon-Ref überlebt die Härtung");
ok(sanitizeSpaceImageRef({ ...goodRef, size: MAX_ENCRYPTED_IMAGE_BYTES + 1 }, MAX_ENCRYPTED_IMAGE_BYTES, SPACE_ID) === undefined, "überdimensionierte Ref (size > Deckel) wird verworfen");
ok(sanitizeSpaceImageRef({ ...goodRef, keyB64: "" }, MAX_ENCRYPTED_IMAGE_BYTES, SPACE_ID) === undefined, "Ref ohne Schlüssel wird verworfen");
ok(sanitizeSpaceImageRef({ ...goodRef, storageKey: `space-images/anderes-haus/${U3}` }, MAX_ENCRYPTED_IMAGE_BYTES, SPACE_ID) === undefined, "Ref mit fremdem spaceId-Namensraum wird verworfen (kein Zugriff auf andere Häuser)");
ok(sanitizeSpaceImageRef({ ...goodRef, storageKey: `room-task-attachments/${SPACE_ID}/${U3}` }, MAX_ENCRYPTED_IMAGE_BYTES, SPACE_ID)?.storageKey.startsWith("room-task-attachments/"), "Plattform-Fallback-Namensraum (room-task-attachments/<spaceId>/<uuid>) wird akzeptiert");
for (const bad of [
  `space-images/${SPACE_ID}/../${U3}`,
  `space-images/${SPACE_ID}/${U3}/../x`,
  `space-images/${SPACE_ID}//${U3}`,
  `space-images/${SPACE_ID}/${U3}/extra`,
  `space-images/${SPACE_ID}/icon-2`,
  `room-task-attachments/${SPACE_ID}/x`,
  `other-prefix/${SPACE_ID}/${U3}`,
]) {
  ok(sanitizeSpaceImageRef({ ...goodRef, storageKey: bad }, MAX_ENCRYPTED_IMAGE_BYTES, SPACE_ID) === undefined, `Ref mit falsch geformtem Key wird verworfen: ${bad}`);
}
ok(sanitizeSpaceImageRef({ ...goodRef, folderId: "scfolder-abc" }, MAX_ENCRYPTED_IMAGE_BYTES, SPACE_ID)?.folderId === "scfolder-abc", "folderId der Ref überlebt die Härtung");
ok(sanitizeSpaceImageRef({ ...goodRef, folderId: "../x" }, MAX_ENCRYPTED_IMAGE_BYTES, SPACE_ID)?.folderId === undefined, "falsch geformte folderId wird verworfen");
ok(sanitizeEmojiBundleRef({ ...goodRef, mime: "application/json", count: 7 }, SPACE_ID)?.count === 7, "Bündel-Ref trägt die Anzahl durch die Härtung");

const changed1 = applyIncomingImageRefs(SPACE_ID, { icon: goodRef });
ok(changed1 === true, "neue eingehende Icon-Ref meldet Änderung (Nachladen fällig)");
ok(loadSpaceImageRefs(SPACE_ID).icon?.storageKey === goodRef.storageKey, "eingehende Icon-Ref ist im Ref-Store verankert");
ok(loadSpaceImageRefs(SPACE_ID).iconLoadedKey !== goodRef.storageKey, "Loaded-Merker bleibt beim alten Stand — der neue muss erst geladen werden");
const changed2 = applyIncomingImageRefs(SPACE_ID, { icon: goodRef });
ok(changed2 === false, "unveränderte eingehende Ref meldet keine Änderung (kein unnötiges Nachladen)");
const changed3 = applyIncomingImageRefs(SPACE_ID, undefined);
ok(changed3 === true && loadSpaceImageRefs(SPACE_ID).icon === undefined, "Sync ohne Refs räumt die lokalen Refs (Sender hat keine Bilder mehr)");

// ── 5. Eigene vs. empfangene Refs (Lösch-Recht nur für eigene Keys) ─────────
const { rememberOwnImageKey, isOwnImageKey, forgetOwnImageKey } = await import("../src/app/lib/space-image-refs.ts");
applyIncomingImageRefs(SPACE_ID, { icon: goodRef });
ok(!isOwnImageKey(SPACE_ID, goodRef.storageKey), "empfangene Ref gilt nicht als eigener Upload (wird nie gelöscht)");
rememberOwnImageKey(SPACE_ID, `space-images/${SPACE_ID}/${U1}`);
ok(isOwnImageKey(SPACE_ID, `space-images/${SPACE_ID}/${U1}`), "selbst hochgeladener Key ist lokal vermerkt");
applyIncomingImageRefs(SPACE_ID, { icon: { ...goodRef, storageKey: `space-images/${SPACE_ID}/${U2}` } });
ok(isOwnImageKey(SPACE_ID, `space-images/${SPACE_ID}/${U1}`), "eingehender Sync lässt den Eigen-Vermerk stehen");
const syncJson = JSON.stringify(buildSyncPayload(space, FOUNDER));
ok(!syncJson.includes("ownKeys") && !syncJson.includes("FailedKey"), "Eigen-Vermerk und Fehl-Merker reisen nicht im Sync");
forgetOwnImageKey(SPACE_ID, `space-images/${SPACE_ID}/${U1}`);
ok(!isOwnImageKey(SPACE_ID, `space-images/${SPACE_ID}/${U1}`), "gelöschter eigener Key wird vergessen");

console.log("");
if (failed > 0) {
  console.error(`${failed} Prüfung(en) rot`);
  process.exit(1);
}
console.log("space-image-sync.smoke: alles grün");
