// „Gerät voll" kommt auch bei dem an, der keine Cloud nutzt (2941h).
//
// DER BEFUND. Der Hinweis `noticeIfDeviceStorageTight` hing allein am Ende eines
// Sicherungs-Laufs (`aregoland-cloud-backup-completed`). Ist der Cloud-Abgleich
// aus — und aus ist der Standard —, läuft nie ein Lauf, und das volle Gerät
// blieb stumm. Genau der Fall „das alte Tablet ist voll", für den es den Hinweis
// gibt.
//
// Geprüft, durch die echten Module (Planer → Ereignis → Quellen → Hinweis):
//   1. Abgleich aus, Gerät zu 95 % belegt: ein Takt ohne Lauf bringt den
//      Hinweis — mit dem Satz OHNE Erlaubnis-Weg (sie hülfe ohne Cloud nicht),
//      auch wenn die Erlaubnis gesetzt ist.
//   2. Gerät nicht eng: kein Hinweis.
//
// Lauf: npx tsx tests/storage-tight-no-cloud.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
const bus = new EventTarget();
globalThis.window = globalThis;
globalThis.addEventListener = bus.addEventListener.bind(bus);
globalThis.removeEventListener = bus.removeEventListener.bind(bus);
globalThis.dispatchEvent = bus.dispatchEvent.bind(bus);
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
const belegt = { usage: 95, quota: 100 };
try {
  Object.defineProperty(globalThis, "navigator", {
    value: { userAgent: "node", language: "de", onLine: true, storage: { estimate: async () => ({ ...belegt }) } },
    configurable: true,
  });
} catch { /* schon gesetzt */ }
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
store.set("aregoland_identity", JSON.stringify({ deviceId: "AC-TE-ST-29-43", displayName: "Test" }));

const { triggerCloudBackupNow } = await import("../src/app/lib/cloud-backup-scheduler.ts");
const { initCloudBackupSources } = await import("../src/app/lib/cloud-backup-sources.ts");
const { subscribeAppToast } = await import("../src/app/lib/app-toast.ts");
const { setMediaReduceConsent, mayReplaceOriginalWithPreview } = await import("../src/app/lib/media-reduce-consent.ts");
const { isCloudBackupEnabled } = await import("../src/app/lib/cloud-backup-engine.ts");
const i18n = (await import("../src/i18n/i18n.ts")).default;

let rot = 0;
function halt(name, ok, sagt) {
  if (ok) { console.log(`  ok   ${name}`); return; }
  rot++;
  console.error(`  FEHLT ${name}: ${sagt}`);
}
const texte = [];
subscribeAppToast((liste) => {
  for (const t of liste ?? []) if (t?.text && !texte.includes(t.text)) texte.push(t.text);
});
const ruhe = () => new Promise((r) => setTimeout(r, 200));

initCloudBackupSources();
setMediaReduceConsent(true);
halt("0 Ausgangslage: Abgleich aus, Erlaubnis gesetzt", !isCloudBackupEnabled() && mayReplaceOriginalWithPreview(),
  `enabled=${isCloudBackupEnabled()} consent=${mayReplaceOriginalWithPreview()}`);

// 2) Erst: nicht eng → nichts.
belegt.usage = 50;
await triggerCloudBackupNow();
await ruhe();
halt("2 Gerät nicht eng: kein Hinweis", texte.length === 0, JSON.stringify(texte));

// 1) Eng → Hinweis ohne Erlaubnis-Weg.
belegt.usage = 95;
await triggerCloudBackupNow();
await ruhe();
const ohneCloud = i18n.t("settings.storageLimit.tightNoCloudToast");
const mitErlaubnis = i18n.t("settings.storageLimit.tightNoConsentToast");
halt("1 Abgleich aus, Gerät voll: der Hinweis kommt", texte.length === 1, JSON.stringify(texte));
halt("1 mit dem Satz ohne Erlaubnis-Weg", texte[0] === ohneCloud && ohneCloud !== mitErlaubnis
  && !ohneCloud.includes("settings."), JSON.stringify(texte));

if (rot) {
  console.error(`\n✗ storage-tight-no-cloud: ${rot} rot`);
  process.exit(1);
}
console.log("\n✓ storage-tight-no-cloud: das volle Gerät meldet sich auch ohne Cloud.");
process.exit(0);
