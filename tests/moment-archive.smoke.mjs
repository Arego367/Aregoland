// Smoke fuer den kalten Momente-Bestand (1493) — der 200er-Deckel loescht nicht mehr.
//
// ANLASS (1490d, alles dort mit Datei:Zeile belegt): `writeMoments` sortierte bei
// JEDEM Schreibvorgang den ganzen Feed und schnitt bei 200 ab. Kein Vermerk,
// keine Meldung — der 201. Beitrag loeschte den aeltesten still. Und die eigene
// Wolke rettete ihn nicht: das Kreis-Paket liegt unter einem festen Pfad ohne
// Zeitstempel, jeder Lauf ueberschreibt das vorherige, und drin stand genau die
// schon gedeckelte Liste. Fuer den Menschen gab es keinen Weg zurueck.
//
// Der Deckel BLEIBT bei 200 — er schuetzt den warmen Weg (`KreisScreen` liest den
// ganzen Feed bei 21 Ereignissen neu). Was darueber liegt, zieht jetzt in den
// kalten Bestand um, statt geloescht zu werden.
//
// Abgesichert (jede Nummer ist eine eigene Zusage, keine Wiederholung):
//   1) Kein Moment geht verloren: warm + kalt zusammen sind vollstaendig, und der
//      warme Teil bleibt beim Deckel (**P10**).
//   2) Der Umzug kommt von selbst, ohne dass ihn jemand ruft.
//   3) DIE REIHENFOLGE: nimmt der kalte Bestand nicht an, wird NICHTS aus dem
//      warmen Teil genommen — und wird der Platz wirklich eng, MELDET die App das
//      ueber den vorhandenen Weg, statt aufzuraeumen (Aras 940).
//   4) Die Bilder archivierter Momente ueberleben den Aufraeum-Lauf. Ohne das
//      rettete der Umzug die Zeile und verloere das Foto.
//   5) Voller Rundlauf durch die EIGENE WOLKE mit dem echten Sicherungs-Motor:
//      der archivierte Moment ist wirklich drin und kommt wirklich zurueck (**P16**).
//   6) Ein Rueckzug erreicht den kalten Bestand — ein erschlichener nicht (**S17**).
//   7) Gruppen-Austritt raeumt den kalten Bestand mit; ein Gruppen-Umzug schreibt
//      ihn mit um, damit ein spaeterer Austritt ihn noch findet.
//
// Laeuft als:  npx tsx tests/moment-archive.smoke.mjs

// ── localStorage-Ersatz MIT Deckel (vor dem Import setzen) ───────────────────
// Gedeckelt wird NUR der Momente-Topf, wie in `moment-storage-full.smoke.mjs`:
// der Sicherungs-Motor braucht seine eigenen Schluessel weiter, sonst misst der
// Test seinen Aufbau statt den Befund.
const store = new Map();
const GEDECKELT = "aregoland_moments";
/** Zeichen-Deckel fuer die Momente-Schluessel. `Infinity` = Platz genug. */
let deckel = Infinity;
const belegt = () => {
  let n = 0;
  for (const [k, v] of store) if (k.startsWith(GEDECKELT)) n += k.length + v.length;
  return n;
};
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    const s = String(v);
    if (k.startsWith(GEDECKELT)) {
      const alt = store.has(k) ? k.length + store.get(k).length : 0;
      if (belegt() - alt + k.length + s.length > deckel) {
        const e = new Error("QuotaExceededError");
        e.name = "QuotaExceededError";
        throw e;
      }
    }
    store.set(k, s);
  },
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
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// Der Momente-Speicher: Medien UND kalter Bestand liegen in derselben Datenbank.
let idbTot = false;
const { makeIndexedDB } = await import("./harness/fake-indexeddb.mjs");
const idb = makeIndexedDB({ fail: () => idbTot });
globalThis.indexedDB = idb.indexedDB;

// Card 11: the moments' feed store runs in the core's cards module (4000b).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const {
  addOwnMoment, loadMoments, drainMomentOverflow, removeMomentLocal,
  applyRemoteMomentRevoke, removeGroupMomentsLocal, moveGroupMomentsLocal,
  sweepOrphanedMomentMedia, momentsStorageFailure, applyReceivedMoment,
} = await import("../src/app/lib/moments.ts");
const {
  readAllArchivedMoments, readArchivedMoment, archiveMoments,
  archivedMomentMediaIds, kreisBinarySource, isArchiveItemId, ARCHIVE_ITEM_PREFIX,
} = await import("../src/app/lib/moment-archive.ts");
const { putMomentMedia, hasMomentMedia, newMomentMediaId } = await import("../src/app/lib/moment-media.ts");

let failed = false;
const ok = (label, cond) => { console.log(`${cond ? "OK " : "X  "}${label}`); if (!cond) failed = true; };
const expect = (label, actual, want) => {
  const a = JSON.stringify(actual), e = JSON.stringify(want);
  if (a === e) console.log(`OK ${label}`);
  else { console.error(`X  ${label}\n   erwartet: ${e}\n   bekommen: ${a}`); failed = true; }
};
/** Einen Makrotask abwarten — so lange braucht der eingeplante Umzug. */
const tick = () => new Promise((r) => setTimeout(r, 0));

const CAP = 200;
const kalteIds = async () => (await readAllArchivedMoments()).map((m) => m.id);
const warmeIds = () => loadMoments().map((m) => m.id);

/**
 * Legt `n` empfangene Momente an, aeltester zuerst. `ab` verschiebt Id und Zeit,
 * `basis` den Zeit-Anker — damit sich fabrizierte Momente NEUER machen lassen
 * als ein eigener Post (der traegt immer „jetzt").
 *
 * Empfangene Momente koennen bewusst KEIN `mediaId` und KEINE Gruppen-Kennung
 * mitbringen (`momentFromWire` laesst nur eine Positiv-Liste durch,
 * `vetClaimedGroupId` nimmt die Kennung ab). Wer beides braucht, postet selbst —
 * siehe {@link legeEigenen}.
 */
const BASIS = Date.parse("2026-01-01T00:00:00.000Z");
async function lege(n, ab = 0, basis = BASIS) {
  // 2950d: angenommen wird nur, was an MICH geht und von jemandem kommt, den
  // ich kenne — also bin ich `me-1`, und Mama ist ein Kontakt.
  if (!store.has("aregoland_identity")) store.set("aregoland_identity", JSON.stringify({ deviceId: "me-1", displayName: "Ich" }));
  if (!store.has("aregoland_contacts")) store.set("aregoland_contacts", JSON.stringify([{ deviceId: "peer-a", name: "Mama" }]));
  for (let i = ab; i < ab + n; i++) {
    const at = new Date(basis + i * 60_000).toISOString();
    await applyReceivedMoment({
      id: `moment-${String(i).padStart(4, "0")}`,
      authorDeviceId: "peer-a",
      authorName: "Mama",
      text: `Nr ${i}`,
      createdAt: at,
      updatedAt: at,
      recipients: [{ deviceId: "me-1", name: "Ich" }],
    }, "peer-a");
  }
}

/**
 * BALLAST: `n` Momente in EINEM Schreibvorgang in den Feed legen.
 *
 * Nur da, wo die 200 reine Fuellung sind (sie draengen einen bestimmten Moment
 * ueber den Deckel) und nicht der Empfangs-Weg gemessen wird. Ueber
 * {@link lege} kostete dasselbe 200 Schreibvorgaenge einer wachsenden Liste —
 * unter Last waren das 19 s statt 5 s, und ein Lauf, der niemandem zu lange
 * dauert, bleibt eher stehen. Was hier entsteht, ist bewusst dieselbe Form, die
 * `writeMoments` ablegt: neueste zuerst.
 */
function ballast(n, ab, basis, groupId) {
  const vorhanden = loadMoments();
  const neu = [];
  for (let i = ab; i < ab + n; i++) {
    const at = new Date(basis + i * 60_000).toISOString();
    neu.push({
      id: `moment-${String(i).padStart(4, "0")}`,
      authorDeviceId: "peer-a", authorName: "Mama", text: `Nr ${i}`,
      createdAt: at, updatedAt: at, recipients: [{ deviceId: "me-1", name: "Ich" }],
      ...(groupId ? { groupId } : {}),
    });
  }
  const alle = [...neu, ...vorhanden]
    .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
  localStorage.setItem("aregoland_moments", JSON.stringify(alle));
}

/** Ein EIGENER Post — der einzige Weg zu `mediaId` und beglaubigter Gruppe. */
async function legeEigenen(over = {}) {
  const r = await addOwnMoment({
    authorDeviceId: "me-1", authorName: "Ich", text: "meiner",
    recipients: [{ deviceId: "peer-a", name: "Mama" }],
    ...over,
  });
  if (!("done" in r)) throw new Error(`addOwnMoment abgewiesen: ${r.blocked}`);
  return r.done;
}

// ── 1) Der Deckel loescht nicht mehr ────────────────────────────────────────
console.log("── 1) Kein Moment geht verloren ──");
store.clear();
idb.reset();
await lege(CAP + 5);
// Der Beweis gegen den kaputten Stand: dort stuenden hier 200 und die fuenf
// aeltesten waeren schon weg, BEVOR irgendein Umzug laufen koennte.
expect("vor dem Umzug liegt alles warm (nichts abgeschnitten)", loadMoments().length, CAP + 5);
await drainMomentOverflow();
expect("der warme Feed steht wieder auf dem Deckel", loadMoments().length, CAP);
expect("was darueber lag, liegt im kalten Bestand", (await kalteIds()).length, 5);
{
  const alle = new Set([...warmeIds(), ...(await kalteIds())]);
  expect("warm + kalt zusammen sind vollstaendig", alle.size, CAP + 5);
  ok("die fuenf AELTESTEN sind die umgezogenen",
    (await kalteIds()).sort().join() === ["moment-0000", "moment-0001", "moment-0002", "moment-0003", "moment-0004"].join());
  ok("und der neueste ist warm geblieben", warmeIds().includes(`moment-0${CAP + 4}`));
}
{
  // Der kalte Eintrag ist der ECHTE Moment, nicht eine Huelle.
  const kalt = await readArchivedMoment("moment-0000");
  expect("der archivierte Moment traegt seinen Text", kalt?.text, "Nr 0");
  expect("… und seinen Autor", kalt?.authorDeviceId, "peer-a");
  ok("… und einen Stempel (ohne ihn faende ihn die Sicherung nie)", !!kalt?.updatedAt);
}

console.log("── 1b) Ein Stempel von der Gegenstelle ist eine Behauptung (S13) ──");
{
  // `updatedAt` kommt bei einem empfangenen Moment UNGEPRUEFT von der
  // Gegenstelle (`momentFromWire` reicht das Feld durch). Steht dort kein Datum,
  // wirft der Pfad-Bauer des Sicherungs-Motors an genau diesem Element — es
  // ginge nie hoch, waehrend der Lauf daneben gruen weiterlaeuft (P16).
  store.clear();
  idb.reset();
  store.set("aregoland_identity", JSON.stringify({ deviceId: "me-1", displayName: "Ich" }));
  store.set("aregoland_contacts", JSON.stringify([{ deviceId: "peer-a", name: "Mama" }]));
  const kaputt = {
    id: "moment-kaputt", authorDeviceId: "peer-a", authorName: "Mama", text: "Stempel kaputt",
    createdAt: "2020-01-01T00:00:00.000Z", updatedAt: "gar-kein-datum",
    recipients: [{ deviceId: "me-1", name: "Ich" }],
  };
  // 2950d: an der Tür kommt so ein Stempel nicht mehr durch …
  expect("ein empfangener Moment ohne lesbaren Stempel wird abgewiesen",
    await applyReceivedMoment(kaputt, "peer-a"), false);
  // … aber ein Bestand von VOR der Schranke kann ihn tragen — der Umzug muss
  // damit umgehen. Darum liegt er hier direkt im Feed.
  localStorage.setItem("aregoland_moments", JSON.stringify([kaputt]));
  ballast(CAP, 1, Date.now() + 60_000);
  await drainMomentOverflow();
  expect("der Moment mit kaputtem Stempel ist umgezogen", await kalteIds(), ["moment-kaputt"]);
  const kalt = await readArchivedMoment("moment-kaputt");
  ok("… und traegt im kalten Bestand ein LESBARES Datum",
    !Number.isNaN(Date.parse(kalt?.updatedAt ?? "")));
  // Der Beweis, der zaehlt: der Motor kann daraus einen Pfad bauen.
  const liste = await kreisBinarySource().list();
  const eintrag = liste.find((i) => i.id === `${ARCHIVE_ITEM_PREFIX}moment-kaputt`);
  ok("… und die Sicherung fuehrt ihn mit brauchbarem Stempel",
    !!eintrag && !Number.isNaN(Date.parse(eintrag.updatedAt)));
}

// ── 2) Der Umzug kommt von selbst ───────────────────────────────────────────
console.log("── 2) Der Umzug laeuft ohne dass ihn jemand ruft ──");
store.clear();
idb.reset();
await lege(CAP + 5);
await drainMomentOverflow();
await lege(1, CAP + 5);
expect("direkt nach dem Schreiben liegt einer ueber dem Deckel", loadMoments().length, CAP + 1);
await tick();
await drainMomentOverflow(); // wartet auf das Ende der Reihe, stoesst nichts Neues an
expect("… der eingeplante Umzug hat ihn abgeholt", loadMoments().length, CAP);
expect("… und er liegt kalt", (await kalteIds()).length, 6);

// ── 3) Reihenfolge: erst ablegen, dann wegnehmen ────────────────────────────
console.log("── 3) Nimmt der kalte Bestand nicht an, wird NICHTS weggenommen ──");
{
  const warmVorher = loadMoments().length;
  const kaltVorher = (await kalteIds()).length;
  idbTot = true;
  await lege(3, CAP + 6);
  expect("die drei Neuen liegen warm", loadMoments().length, warmVorher + 3);
  await drainMomentOverflow();
  // DAS ist der Kern: ein Umzug, der die Bestaetigung nicht abwartet, haette hier
  // drei Momente weggenommen, die nirgends angekommen sind.
  expect("der Umzug nimmt nichts weg, solange nichts angekommen ist", loadMoments().length, warmVorher + 3);
  expect("… und der kalte Bestand ist unveraendert", (await kalteIds()).length, kaltVorher);
  idbTot = false;
  await drainMomentOverflow();
  expect("sobald die Ablage wieder annimmt, holt der Umzug es nach", loadMoments().length, CAP);
  expect("… und die drei liegen jetzt kalt", (await kalteIds()).length, kaltVorher + 3);
}

console.log("── 3b) Wird der Platz wirklich eng: melden statt loeschen ──");
{
  const vorherIds = warmeIds();
  const kaltVorher = (await kalteIds()).length;
  // Kein Byte mehr frei, und die Ablage nimmt auch nichts an — die haerteste Lage.
  idbTot = true;
  deckel = belegt();
  const abgewiesen = await addOwnMoment({
    authorDeviceId: "me-1", authorName: "Ich", text: "passt nicht mehr",
    recipients: [{ deviceId: "peer-a", name: "Mama" }],
  });
  expect("der neue Moment wird ehrlich abgewiesen", abgewiesen.blocked, "storage");
  expect("… und der Grund ist abfragbar (StorageFailureNotice)", momentsStorageFailure(), "full");
  // Vor 1493 haette der Deckel hier stillschweigend den aeltesten geopfert, damit
  // der neue Platz findet. Genau das ist eigenstaendiges Aufraeumen (Aras 940).
  expect("KEIN alter Moment wurde geopfert, um Platz zu schaffen", warmeIds(), vorherIds);
  expect("… und im kalten Bestand ist auch nichts verschwunden", (await kalteIds()).length, kaltVorher);
  deckel = Infinity;
  idbTot = false;
}

// ── 4) Die Bilder der archivierten Momente ──────────────────────────────────
console.log("── 4) Der Aufraeum-Lauf nimmt archivierten Momenten ihr Bild NICHT ──");
{
  store.clear();
  idb.reset();
  // Ein eigener Post mit Foto: die Bytes gehen in den Medien-Speicher, der
  // Eintrag behaelt nur die Kennung (1461). Danach 200 NEUERE — die draengen ihn
  // ueber den Deckel.
  const eigener = await legeEigenen({ photo: "data:image/jpeg;base64,AAAA" });
  const mediaId = eigener.mediaId;
  ok("der eigene Post traegt eine Medien-Kennung", !!mediaId);
  ballast(CAP, 1, Date.now() + 60_000);
  await drainMomentOverflow();
  expect("der Moment mit Bild ist umgezogen", (await kalteIds()), [eigener.id]);
  expect("… und der kalte Bestand nennt sein Bild", [...(await archivedMomentMediaIds())], [mediaId]);
  // Die Waise-Frist ist 30 Tage. Der Lauf loescht erst, wenn das Bild SEIT
  // 30 Tagen ohne Moment dasteht — also den Merker auf „lange her" setzen, sonst
  // waere der Lauf auch gegen den kaputten Stand gruen (er haette nur gemerkt).
  idb.rows("state").set("media-orphans", { [mediaId]: Date.now() - 40 * 24 * 60 * 60 * 1000 });
  idb.rows("state").delete("media-swept-at");
  await sweepOrphanedMomentMedia();
  ok("das Bild des archivierten Moments liegt noch", await hasMomentMedia(mediaId));

  // Gegenprobe: ein Bild, auf das WIRKLICH nichts mehr zeigt, faellt sehr wohl.
  // Ohne sie sagte der Haken oben nur, dass der Lauf ueberhaupt nichts loescht.
  const waise = newMomentMediaId();
  await putMomentMedia({ id: waise, kind: "photo", dataUrl: "data:image/jpeg;base64,BBBB", storedAt: "2026-01-01T00:00:00.000Z" });
  idb.rows("state").set("media-orphans", { [waise]: Date.now() - 40 * 24 * 60 * 60 * 1000 });
  idb.rows("state").delete("media-swept-at");
  await sweepOrphanedMomentMedia();
  ok("ein echtes Waisen-Bild faellt weiterhin", !(await hasMomentMedia(waise)));
  ok("… und das des archivierten Moments immer noch nicht", await hasMomentMedia(mediaId));
}

// ── 5) Voller Rundlauf durch die eigene Wolke (echter Motor) ────────────────
console.log("── 5) In der eigenen Wolke ist der archivierte Moment wirklich drin ──");
{
  const engine = await import("../src/app/lib/cloud-backup-engine.ts");
  const { runCloudBackup, runCloudRestore, registerBackupBinarySource, __clearBackupBinarySources, parseBackupObjectKey } = engine;

  store.clear();
  idb.reset();
  const eigener = await legeEigenen({ photo: "data:image/jpeg;base64,CCCC" });
  const mediaId = eigener.mediaId;
  ballast(CAP, 1, Date.now() + 60_000);
  await drainMomentOverflow();
  expect("Ausgangslage: einer kalt, 200 warm", [(await kalteIds()).length, loadMoments().length], [1, CAP]);

  const cloud = new Map();
  const deps = {
    store: {
      getItem: (k) => localStorage.getItem(k),
      setItem: (k, v) => { try { localStorage.setItem(k, v); return true; } catch { return false; } },
      keys: () => [...store.keys()],
    },
    now: () => Date.parse("2026-06-17T08:00:00Z"),
    context: () => ({ deviceId: "PC-1", alId: "al-x", signingKey: {} }),
    ready: () => true,
    encrypt: async (plain) => new Blob([new Uint8Array(plain)]),
    decrypt: async (blob) => await blob.arrayBuffer(),
    upload: async (key, blob) => { cloud.set(key, { bytes: await blob.arrayBuffer(), lm: "2026-06-17T08:00:01Z" }); },
    download: async (key) => {
      if (!cloud.has(key)) throw new Error("not_found");
      return new Blob([new Uint8Array(cloud.get(key).bytes)]);
    },
    list: async (prefix) => [...cloud.entries()]
      .filter(([k]) => k.startsWith(prefix))
      .map(([k, v]) => ({ storageKey: k, lastModified: v.lm, sizeBytes: v.bytes.byteLength })),
    remove: async (key) => { cloud.delete(key); },
    // Wie der echte Weg: die Kategorie-Pakete aus dem Cloud-Listing lesen. Ohne
    // das kaeme NUR der Binaer-Teil zurueck, und der Haken „die 200 warmen
    // Momente sind zurueck" waere gruen, ohne je etwas zu messen.
    discover: async () => [...cloud.entries()]
      .filter(([k]) => k.endsWith(".bkv1"))
      .map(([k, v]) => {
        const parsed = parseBackupObjectKey(k);
        return parsed ? { storageKey: k, category: parsed.category, deviceId: parsed.deviceId, updatedAt: v.lm, sizeBytes: v.bytes.byteLength } : null;
      })
      .filter(Boolean),
  };

  __clearBackupBinarySources();
  registerBackupBinarySource("kreis", kreisBinarySource());
  const backup = await runCloudBackup(deps, { respectScope: false });
  ok("die Sicherung lief ohne Fehler", backup.ran && backup.failed.length === 0);
  // Zwei Elemente: das Bild UND der archivierte Moment. Vor 1493 waere nur das
  // Bild hochgegangen — der Moment selbst war da schon geloescht.
  expect("Bild UND archivierter Moment gehen als eigene Objekte hoch", backup.binary.uploaded, 2);
  ok("der archivierte Moment liegt unter der Kachel Kreis",
    [...cloud.keys()].some((k) => k.startsWith("Aregoland-Dateien/") && k.includes("/kreis/file/")));
  ok("das Bild liegt getrennt davon unter seiner Art",
    [...cloud.keys()].some((k) => k.includes("/kreis/photo/")));

  const zweiter = await runCloudBackup(deps, { respectScope: false });
  expect("ein zweiter Lauf laedt nichts erneut hoch (inkrementell)", zweiter.binary.uploaded, 0);

  // Das Geraet ist weg — neues, leeres Geraet, nur die Wolke ist noch da.
  store.clear();
  idb.reset();
  expect("das neue Geraet hat keinen einzigen Moment", [loadMoments().length, (await kalteIds()).length], [0, 0]);
  const restore = await runCloudRestore(deps, { respectScope: false, force: true });
  ok("die Wiederherstellung lief ohne Fehler", restore.failed.length === 0);
  expect("die 200 warmen Momente sind zurueck", loadMoments().length, CAP);
  expect("und der archivierte auch — er war NICHT verloren", (await kalteIds()), [eigener.id]);
  {
    const zurueck = await readArchivedMoment(eigener.id);
    expect("… mit seinem Text", zurueck?.text, "meiner");
    expect("… mit dem Verweis auf sein Bild", zurueck?.mediaId, mediaId);
    ok("… und das Bild selbst ist auch zurueck", await hasMomentMedia(mediaId));
  }
  __clearBackupBinarySources();
}

console.log("── 5b) Die beiden Id-Raeume der Kategorie Kreis ──");
ok("ein Archiv-Element ist als solches erkennbar", isArchiveItemId(`${ARCHIVE_ITEM_PREFIX}moment-1`));
ok("eine Medien-Id nie (sie beginnt immer mit mm-)", !isArchiveItemId(newMomentMediaId()));

// ── 6) Rueckzug erreicht den kalten Bestand — aber nur der echte ────────────
console.log("── 6) Ein Rueckzug erreicht den kalten Bestand (und ein erschlichener nicht) ──");
{
  store.clear();
  idb.reset();
  await lege(CAP + 2);
  await drainMomentOverflow();
  expect("Ausgangslage: zwei liegen kalt", (await kalteIds()).sort(), ["moment-0000", "moment-0001"]);

  const rueckzug = (id, autor, peer) => applyRemoteMomentRevoke(
    { _t: "moment_revoke", momentId: id, authorDeviceId: autor, deletedAt: "x" }, peer,
  );

  // S17: ein Fremder darf im kalten Bestand genauso wenig loeschen wie im warmen.
  rueckzug("moment-0000", "peer-z", "peer-z");
  await drainMomentOverflow(); // wartet das Ende der Reihe ab
  ok("ein Fremder raeumt den kalten Bestand NICHT", (await kalteIds()).includes("moment-0000"));

  // Und der echte Autor sehr wohl.
  rueckzug("moment-0000", "peer-a", "peer-a");
  await drainMomentOverflow();
  ok("der gebundene Autor zieht seinen archivierten Moment zurueck",
    !(await kalteIds()).includes("moment-0000"));
  ok("… und der andere bleibt unangetastet", (await kalteIds()).includes("moment-0001"));
}

// ── 7) Gruppen-Austritt und Gruppen-Umzug ──────────────────────────────────
console.log("── 7) Austritt und Umzug fassen den kalten Bestand mit an ──");
{
  store.clear();
  idb.reset();
  const g1 = await legeEigenen({ groupId: "g-alt" });
  const g2 = await legeEigenen({ groupId: "g-alt" });
  // 200 neuere DERSELBEN Gruppe draengen beide hinaus — seit 1490bq zaehlt jede
  // Gruppe fuer sich, eine fremde laute Gruppe draengte sie nicht mehr (9).
  ballast(CAP, 2, Date.now() + 60_000, "g-alt");
  await drainMomentOverflow();
  expect("beide Gruppen-Momente liegen kalt", (await kalteIds()).sort(), [g1.id, g2.id].sort());

  // Der Umzug der Gruppe schreibt sie mit um — sonst faende der Austritt sie nicht.
  moveGroupMomentsLocal("g-alt", "g-neu");
  await drainMomentOverflow();
  expect("der kalte Bestand traegt die neue Kennung",
    (await readAllArchivedMoments()).map((m) => m.groupId).sort(), ["g-neu", "g-neu"]);

  removeGroupMomentsLocal("g-neu");
  await drainMomentOverflow();
  expect("der Austritt nimmt die kalten Momente der Gruppe mit", await kalteIds(), []);
}

// ── 8) Entfernen durch die Gruenderin (11.27) erreicht den kalten Bestand ──
console.log("── 8) Das Hausrecht der Gruenderin gilt auch kalt ──");
{
  const aufbau = () => {
    store.set("aregoland_identity", JSON.stringify({ deviceId: "ICH", displayName: "Ich" }));
    store.set("aregoland_group_members", JSON.stringify({
      "g-x": [
        { deviceId: "GRUENDER", displayName: "Mama", role: "owner" },
        { deviceId: "ICH", displayName: "Ich", role: "member" },
      ],
    }));
  };
  const paket = (id, von) => applyRemoteMomentRevoke(
    { _t: "moment_revoke", momentId: id, authorDeviceId: "ICH", removedBy: { name: "Mama" }, deletedAt: "x" }, von,
  );

  // (a) NUR kalt — bis 1493 war der Moment hier schon geloescht, jetzt liegt er.
  store.clear(); idb.reset(); aufbau();
  const meiner = await legeEigenen({
    authorDeviceId: "ICH", text: "mein Beitrag", groupId: "g-x",
    moderators: ["GRUENDER"], photo: "data:image/jpeg;base64,DDDD",
  });
  ballast(CAP, 1, Date.now() + 60_000, "g-x");
  await drainMomentOverflow();
  expect("mein Beitrag liegt kalt", await kalteIds(), [meiner.id]);

  paket(meiner.id, "MITGLIED");
  await drainMomentOverflow();
  expect("ein Nicht-Gruender entfernt ihn auch kalt NICHT", (await readArchivedMoment(meiner.id))?.text, "mein Beitrag");

  paket(meiner.id, "GRUENDER");
  await drainMomentOverflow();
  {
    const nachher = await readArchivedMoment(meiner.id);
    ok("die Gruenderin entfernt ihn auch kalt", !!nachher?.removedBy);
    // Beim VERFASSER bleibt die Stelle stehen (11.27) — sein Beitrag darf nicht
    // wortlos verschwinden. Der Inhalt faellt trotzdem weg.
    expect("… die Stelle bleibt, der Inhalt faellt", nachher?.text, "");
    ok("… und das Bild ist weg", !(await hasMomentMedia(meiner.mediaId)));
  }

  // (b) WARM UND KALT zugleich. Diese Lage entsteht, wenn ein Geschwistergeraet
  // einen laengst archivierten Moment beim Voll-Abgleich wieder in den warmen
  // Feed reicht. Eine Entfernung, die nur einen der beiden Bestaende trifft, ist
  // keine — der volle Inhalt laege sonst kalt weiter und ginge in die Wolke.
  store.clear(); idb.reset(); aufbau();
  const zwilling = await legeEigenen({
    authorDeviceId: "ICH", text: "steht doppelt", groupId: "g-x", moderators: ["GRUENDER"],
  });
  await archiveMoments([zwilling]);
  expect("Ausgangslage: derselbe Moment liegt warm UND kalt",
    [loadMoments().length, (await kalteIds()).length], [1, 1]);
  ok("die Gruenderin entfernt den warmen Moment", paket(zwilling.id, "GRUENDER"));
  await drainMomentOverflow();
  expect("… der warme traegt die Entfernungs-Zeile", !!loadMoments()[0]?.removedBy, true);
  ok("… und die kalte Fassung ebenso", !!(await readArchivedMoment(zwilling.id))?.removedBy);
  expect("… auch dort ohne Inhalt", (await readArchivedMoment(zwilling.id))?.text, "");
}

// ── Aufraeumen ─────────────────────────────────────────────────────────────
console.log(failed ? "\nFEHLGESCHLAGEN" : "\nALLE TESTS GRUEN");
process.exit(failed ? 1 : 0);
