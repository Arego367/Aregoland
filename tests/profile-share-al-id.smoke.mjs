// Support #110, zweiter Teil (1187f) — „Wie kann AL ID unbekannt sein? Das
// dürfte nicht gehen." (Aras).
//
// Er hat recht: jeder Mensch hat eine AL-ID. Sie kam bisher aber NUR beim
// Hinzufügen eines Kontakts mit (`al_id` im Koppel-Payload). Kam sie dort nicht
// mit, blieb `StoredContact.alId` für immer leer — es gab keinen Nachzieh-Weg,
// und die Namens-Kaskade endete bei „Unbekannt".
//
// Den Server fragen wir dazu NICHT: „welche AL-ID hat diese Geräte-ID?" verriete
// ihm, wer sich für wen interessiert (S2, Card 1101a). Die Kennung reist darum
// P2P im geteilten Profil mit (`profile_share`, geht bei JEDEM Wieder-Verbinden
// raus) — derselbe Weg wie im Haus-Roster (6.88).
//
// Damit wird dieser Kanal erstmals Träger einer KENNUNG. Dabei fiel auf, dass er
// seinen Absender nie geprüft hat: `senderDeviceId` kam ungeprüft aus dem
// Paket-Inhalt. Ein verbundener Kontakt A konnte also ein Paket mit
// `senderDeviceId: B` schicken und Namen, Bild, Geburtstag — und über
// `deleted: true` sogar den ganzen Eintrag — eines ANDEREN Kontakts setzen.
// Beide Regeln stehen jetzt in `profile-share-guard.ts`.
//
// Geprüft wird die Eigenschaft, nicht die Formulierung:
//   1) Absender = der, mit dem die Leitung steht (S17) — nie das Feld im Paket
//   2) Form der AL-ID gedeckelt (der Wert kommt von außen)
//   3) Noch keine bekannt → jede gültige zählt, in jedem Alter (der Fix)
//   4) Schon eine bekannt → eine ANDERE nur aus einem NEUEREN Profil
//      (sonst holt ein zurückgespieltes altes Paket einen Zwangstausch zurück)
//   5) Der Absender gibt seine eigene AL-ID mit — und nur eine gültige
//
// Gegenprobe (Quelltext gebrochen, jedes Mal wie erwartet rot, zurückgebaut
// wieder grün) — die gemessenen Zahlen stehen dabei:
//   • `isProfileShareSenderAuthorized` auf `return true` → 5 rot (alles unter 1
//     außer dem erlaubten Fall selbst).
//   • In `acceptSharedAlId` die Formprüfung übergehen (`incoming` roh nehmen)
//     → 3 rot (die drei unbrauchbaren Werte unter 2).
//   • `if (!known) return incoming;` gestrichen → 2 rot: genau der gemeldete
//     Fall unter 3) — eine Kennung aus einem ÄLTEREN Profil käme nie an, und ein
//     Kontakt, der sein Profil seit Jahren nicht angefasst hat, schickt genau so
//     eines. (Der frische Fall liefe weiter, deshalb nur zwei.)
//   • `return args.fresher ? incoming : null;` auf `return incoming;` → 1 rot:
//     der Replay unter 4).
//
// Läuft als:  npx tsx tests/profile-share-al-id.smoke.mjs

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
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type) { this.type = type; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const ME = "aa11bb22cc33";
const CONTACT = "dd44ee55ff66";   // die Leitung, auf der das Paket ankommt
const OTHER = "99aa88bb77cc";     // ein ANDERER Kontakt, über den geredet wird

const { isProfileShareSenderAuthorized, acceptSharedAlId } =
  await import("../src/app/lib/profile-share-guard.ts");
const { buildMyProfileShare } = await import("../src/app/lib/shared-contact-profiles.ts");

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

console.log("── 1) Absender: die Leitung zählt, nicht das Feld (S17) ──");
{
  const auth = (transportPeer, claimedSender) =>
    isProfileShareSenderAuthorized({ transportPeer, claimedSender });

  ok("der Kontakt spricht über seine eigene Leitung → erlaubt", auth(CONTACT, CONTACT) === true);
  // Das ist der Kern: A ist verbunden und behauptet, B zu sein.
  ok("Kontakt behauptet, ein ANDERER Kontakt zu sein → verworfen", auth(CONTACT, OTHER) === false);
  ok("Kontakt behauptet, ICH zu sein → verworfen", auth(CONTACT, ME) === false);
  ok("ohne aufgelöste Leitung (Room-ID ohne Gegenüber) → verworfen", auth(null, CONTACT) === false);
  ok("ohne Absender-Feld → verworfen", auth(CONTACT, undefined) === false);
  // Leerzeichen sind kein Absender — sonst passte "" auf "" durch.
  ok("Leerraum auf beiden Seiten → verworfen", auth("   ", "   ") === false);
}

console.log("\n── 2) Form der AL-ID (der Wert kommt von außen) ──");
{
  const take = (incoming) => acceptSharedAlId({ incoming, known: null, fresher: true });

  ok("gültige Personen-Kennung wird genommen", take("AL-XY7Q") === "AL-XY7Q");
  ok("mit Leerraum drumherum wird getrimmt", take("  AL-XY7Q  ") === "AL-XY7Q");
  ok("Freitext ist keine Kennung", take("Onkel Ben") === null);
  // 1431g: Was wir von Hand vergeben, trägt jede Vorsilbe oder keine — die
  // Form allein kann eine Geräte-Kennung darum nicht mehr von einer AL-ID
  // unterscheiden. Dass keine hineingerät, liegt am Absender: er teilt nur den
  // Wert, den der Server ihm als AL-ID gegeben hat (unten, 4). Wie beim Namen
  // daneben sagt der Kontakt damit etwas über SICH.
  ok("Kennung ohne AL- davor wird genommen (1431g)", take("Arego") === "Arego");
  ok("fremde Vorsilbe auch", take("ST-Lisa") === "ST-Lisa");
  ok("über 37 Zeichen → verworfen", take("A".repeat(38)) === null);
  // Ohne Deckel schöbe ein Absender beliebig viel in den Kontakt-Speicher.
  ok("überlange Zeichenkette wird abgewiesen", take("AL-" + "X".repeat(40)) === null);
}

console.log("\n── 3) Noch keine bekannt → jede gültige zählt (der Fix) ──");
{
  // Genau der gemeldete Zustand: Kontakt ohne AL-ID, Anzeige stand auf „Unbekannt".
  ok("leere bekannte Kennung → übernommen",
    acceptSharedAlId({ incoming: "AL-XY7Q", known: "", fresher: true }) === "AL-XY7Q");
  ok("gar keine bekannte Kennung → übernommen",
    acceptSharedAlId({ incoming: "AL-XY7Q", known: undefined, fresher: true }) === "AL-XY7Q");
  // Wichtig: auch aus einem ÄLTEREN Profil. Ein Kontakt, der sein Profil seit
  // Jahren nicht angefasst hat, schickt beim Verbinden einen alten Stand — die
  // Kennung darin ist trotzdem seine. Ohne das käme sie nie an.
  ok("auch aus einem ÄLTEREN Profil → übernommen",
    acceptSharedAlId({ incoming: "AL-XY7Q", known: null, fresher: false }) === "AL-XY7Q");
  ok("dasselbe, wenn das Feld leer statt fehlend ist",
    acceptSharedAlId({ incoming: "AL-XY7Q", known: "", fresher: false }) === "AL-XY7Q");
}

console.log("\n── 4) Schon eine bekannt → nur aus einem neueren Profil ──");
{
  ok("dieselbe Kennung → nichts zu tun",
    acceptSharedAlId({ incoming: "AL-XY7Q", known: "AL-XY7Q", fresher: true }) === null);
  ok("neuere Kennung aus NEUEREM Profil → übernommen (Zwangstausch kommt durch)",
    acceptSharedAlId({ incoming: "AL-NEU9", known: "AL-XY7Q", fresher: true }) === "AL-NEU9");
  // Ohne diesen Riegel holte ein zurückgespieltes altes Paket die abgelöste
  // Nummer zurück (2.1.19).
  ok("andere Kennung aus ÄLTEREM Profil → verworfen",
    acceptSharedAlId({ incoming: "AL-ALT1", known: "AL-NEU9", fresher: false }) === null);
}

console.log("\n── 5) Der Absender gibt seine eigene Kennung mit ──");
{
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Aras", publicKeyJwk: {} }));
  localStorage.setItem("aregoland_profile", JSON.stringify({ firstName: "Aras" }));

  ok("ohne lokale AL-ID bleibt das Feld weg (Konto ohne Server-Kontakt)",
    buildMyProfileShare({ kind: "contact", deviceId: CONTACT }).alId === undefined);

  localStorage.setItem("aregoland_al_id", "AL-Arego");
  ok("mit AL-ID reist sie im geteilten Profil mit", buildMyProfileShare({ kind: "contact", deviceId: CONTACT }).alId === "AL-Arego");
  ok("der Name daneben bleibt unberührt", buildMyProfileShare({ kind: "contact", deviceId: CONTACT }).displayName === "Aras");

  // Ein kaputter lokaler Wert wird nicht weitergereicht — sonst trüge ihn der
  // Empfänger als „Kennung" in seiner Liste.
  localStorage.setItem("aregoland_al_id", "kaputt!");
  ok("unbrauchbarer lokaler Wert wird nicht mitgeschickt", buildMyProfileShare({ kind: "contact", deviceId: CONTACT }).alId === undefined);
}

console.log(failed === 0 ? "\nAlles grün." : `\n${failed} fehlgeschlagen`);
process.exit(failed === 0 ? 0 : 1);
