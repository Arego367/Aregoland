// Die SCHREIB-Seite des Beweis-Index (Aufgabe 1606).
//
// DER BEFUND. Der Beweis-Index (`buildPersonIndex({provenOnly:true})`) entscheidet
// Berechtigungen und Sende-Ziele. Seine LESE-Seite ist seit 1561 bewacht: wer den
// behauptbaren Satz lesen darf, steht dort gezaehlt und benannt. Er hat aber auch
// eine SCHREIB-Seite, und die nahm eine bloße Behauptung entgegen. Drei Tueren,
// alle exportiert, alle ohne Pruefung im Aufruf:
//
//   registerFamilyVerbund(groups)        — „diese Geraete sind EINE Person"
//   registerProvenKinship(a, b)          — dasselbe fuer ein Paar; darueber stand
//                                          „NUR nach bestandener Pruefung
//                                          aufrufen" (ein Kommentar, kein Riegel)
//   saveContactRoster(…, attestedIds)    — „diese Geraete sind beglaubigt"
//
// GEMESSEN (1561af vom Tester, in 1606 selbst nachgestellt): EIN Aufruf von
// `registerFamilyVerbund([[fremd, verwalter]])` stellte den Fremden in
// Belohnung, Verwalter-Liste, Klingeln, Klingel-Abbruch und 1:1-Anruf, und
// `isSenderAccountProven` sagte ja — waehrend der Roster-Speicher ihn gar nicht
// kannte (0 Eintraege). Fuer `saveContactRoster` dasselbe Bild mit frei
// erfundener Beglaubigung, ohne eine einzige Unterschrift. Der 1561-Riegel blieb
// bei alledem vollstaendig gruen, und das war richtig: an SEINER Wand passierte
// nichts.
//
// DIE REGEL, DIE JETZT GILT — und sie ist die Zusicherung dieses Laufs:
//
//   **Ein Eingang in den Beweis-Index nimmt vom Aufrufer nie entgegen, WER zu
//   wem gehoert.** Er nimmt einen BELEG und rechnet ihn selbst nach, oder er
//   fragt den eigenen Server und schreibt dessen ANTWORT. Wer nur eine Kennung
//   nennt, stellt damit eine Frage — keine Behauptung.
//
// Darum sind die drei Setzer weg, und die drei Toepfe liegen dort, wo ihre
// Herkunft feststeht:
//   726  → `signal/guardian-targets.ts`, geschrieben allein aus dem Antwort-
//          Koerper von `/call/guardian-targets`
//   1477 → `group-actor-proof.ts`, geschrieben allein hinter
//          `verifyGroupActorProof`
//   Beglaubigung → `contact-device-rosters.ts`, das sie beim Ablegen selbst
//          nachrechnet (`roster-attestation.ts`)
//
// WAS DIESER LAUF FESTNAGELT, in zwei Haelften:
//
//  A) DIE WIRKUNG. Fuer jede der drei Tueren wird die Angriffs-Verfassung
//     WIRKLICH hergestellt — eine Behauptung ohne Beleg hineingereicht — und
//     danach abgelesen, ob der Fremde in den Sende-Zielen steht. Gefahren werden
//     die ECHTEN Funktionen (`deliveryFanOut`, `familyRewardTargets`,
//     `resolveCallTargets`, `isSenderAccountProven`), keine Nachbauten.
//
//  B) DAS INVENTAR. Ein Riegel, der nur die HEUTIGEN drei Tueren prueft, haelt
//     bis zur vierten (**A20** — genau der Weg, auf dem 1561aa seine vierte Tuer
//     fand). Darum wird das Inventar der drei Heimat-Dateien festgenagelt: jeder
//     Export ist eingeordnet, und wer einen neuen anlegt, wird rot, bis ihn
//     jemand einordnet. Die Liste kommt aus dem Modul-NAMENSRAUM, nicht aus einem
//     Quelltext-Muster — `export const`, `class`, weitergereichte Exporte stehen
//     dort alle unter ihrem Namen (uebernommen aus 1561ag, **A13**).
//
// DIE GEGENRICHTUNG STEHT IN JEDER VERFASSUNG DANEBEN (**A9**): der EHRLICHE Weg
// muss durch alle drei Tueren weiter schreiben. Ein Riegel, der den Fremden
// aussperrt und den Verwalter am Zweitgeraet mitnimmt, ist kein Ergebnis,
// sondern ein getauschtes Loch (**P16** — der Anker faellt nie weg).
//
// WIE VERLAESSLICH — gemessen, nicht geschaetzt. `npx tsx` gegen den Baum,
// gemessen gegen bb6f26a6; jeder Mutant vorher im Baum nachgewiesen (ein Mutant,
// der gar nicht greift, meldet dasselbe Gruen wie ein heiler Riegel).
//   heiler Baum                                          8 von  8 Laeufen gruen
//   ausgefallener Umlauf gilt als ANTWORT                4 von  4 rot ( 3 Pruefungen)
//   Antwort-Status wird nicht gelesen                    4 von  4 rot ( 3 Pruefungen)
//   `token &&` vor dem Nachfassen  (der Fehler 1606e)    4 von  4 rot ( 2 Pruefungen)
//   Merker vor dem `await`         (der Fehler 1606e)    4 von  4 rot ( 3 Pruefungen)
//   der Rueckfall feuert auch bei 403                    4 von  4 rot ( 5 Pruefungen)
//   `absorbGroupActorProof` ohne die Beleg-Pruefung      4 von  4 rot ( 5 Pruefungen)
//   kanonische Form ohne den Handelnden (weiterreichen)  4 von  4 rot ( 2 Pruefungen)
//   `saveContactRoster` glaubt der Liste statt zu rechnen 4 von 4 rot ( 3 Pruefungen)
//   ein Setzer kommt zurueck — unter ANDEREM Namen       4 von  4 rot ( 3 Pruefungen)
//   Kontowechsel raeumt den Merker nicht                 4 von  4 rot ( 1 Pruefung)
//   Zurueckspielen der Listen wieder erlaubt             4 von  4 rot ( 2 Pruefungen)
//   reine Umbenennung modul-privater Namen               0 von  4 rot  (ABSICHTLICH gruen)
//
// UND EINER, DER NICHT GEZAEHLT IST, WEIL ER NICHTS AENDERT: `if (!resp) return
// nichts;` ersatzlos zu streichen bleibt gruen (0/4). Das ist kein Loch im Lauf
// — der Null-Zugriff eine Zeile weiter faellt in denselben `catch` und liefert
// dasselbe Ergebnis. Die Zeile ist Klarheit, keine Zusicherung; gemessen wird
// ihre Wirkung stattdessen von den zwei Mutanten darueber, die den Wert
// wirklich verdrehen. Er steht hier, damit niemand ihn fuer einen vergessenen
// Riegel haelt.
//
// DIE VIER IN DER MITTE SIND DIE GEGENRICHTUNG, und sie sind teuer bezahlt.
// 1606e hat zwei davon als ECHTE, LIVE ausgelieferte Fehler gefunden — beide in
// dem, was Schritt a selbst gebaut hatte:
//   `token &&` — ohne Sitzungs-Token ging die erste und EINZIGE Anfrage
//     unsigniert hinaus, der Server antwortete 401, und die Bedingung
//     verhinderte das Nachfassen genau dann, wenn es gebraucht wurde. Gemessen:
//     0 Anruf-Ziele, 0 Verbund-Gruppen. Betroffen war jeder Aufruf VOR dem
//     ersten `auth_ok`.
//   Merker vor dem `await` — EIN Netzfehler kostete den Verbund fuer die ganze
//     Sitzung; die folgenden Anmeldungen sprangen die Kennung wortlos ueber.
// Beide waren gruen an einem Lauf, der nur die Angriffs-Seite fuhr. Ein Riegel,
// der nur misst, dass der Fremde draussen bleibt, sagt nichts darueber, ob der
// ehrliche Weg noch hereinkommt (**P16**) — die vier Zeilen sind die Antwort
// darauf und nicht Beiwerk.
//
// DER VORLETZTE IST DER WICHTIGSTE, und zwar wegen der Aufteilung seiner drei
// roten Pruefungen: EINE kommt aus dem Inventar (Abschnitt 4, „neuer Export"),
// ZWEI aus Abschnitt 5. Das ist der Unterschied zwischen einem Riegel, den man
// mit einer Zeile in der Liste besaenftigt, und einem, der die Zusicherung
// misst: wer den Setzer eintraegt statt ihn wegzulassen, ist immer noch rot.
//
// DER LETZTE IST DIE GEGENPROBE DARAUF (**A20**). Alle anderen werden gesetzt,
// um sie rot zu sehen; dieser eine, um zu sehen, dass er es NICHT wird — genau
// der Umbau, der niemandem etwas kaputtmacht. Waere er rot geworden, haette der
// Lauf auf Namen gezeigt statt auf die Zusicherung, und ein Riegel, der bei
// fremden Umbauten grundlos rot wird, wird irgendwann weggeklickt.
//
// UND EINE EHRLICHE GRENZE DAZU: Abschnitt 4 fragt sehr wohl nach Namen — er
// wird rot, wenn jemand einen EXPORT umbenennt. Das ist gewollt (die Einordnung
// haengt am Namen, ein umbenannter Export gehoert neu eingeordnet, eine Zeile
// Arbeit), aber es ist eine echte Kante, und sie steht hier, statt uebersehen zu
// werden. Die Zusicherung selbst haengt NICHT daran: Abschnitt 5 kennt keine
// Namen.
//
// DIE LAUFZEIT, NICHT UNSER CODE: Der Lauf sagt nichts ueber Node — er misst
// unsere drei Tueren. Gegengeprueft auf der Maschine, auf der das Gate wirklich
// laeuft (Bau-Server, Node v22.23.2, gemessen 03.09.2026): 4 von 4 gruen. Hier
// gemessen auf v22.22.1.
//
// Laeuft als:  npx tsx tests/proven-index-writes.smoke.mjs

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
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };
if (typeof globalThis.CustomEvent !== "function") globalThis.CustomEvent = class { constructor(t, o) { this.type = t; Object.assign(this, o ?? {}); } };

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } =
  await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { buildMyDeviceRosterMessage, handleIncomingDeviceRoster } =
  await import("../src/app/lib/device-roster-share.ts");
const { setSessionToken, clearSessionToken } = await import("../src/app/auth/session-token.ts");
const { deliveryFanOut, buildDeliveryIndex } = await import("../src/app/lib/delivery-targets.ts");
const { familyRewardTargets } = await import("../src/app/lib/family-rewards.ts");
const { resolveCallTargets } = await import("../src/app/lib/call-targets.ts");
const { isSenderAccountProven } = await import("../src/app/lib/task-invitations.ts");
const { saveGroupMembers } = await import("../src/app/lib/menschen-group-members.ts");

// Als NAMENSRAUM, nicht einzeln: Abschnitt 4 zaehlt daraus die Exporte ab.
// Derselbe Modul-Zugriff fuer beides — was der Lauf benutzt und was er zaehlt,
// kann so nicht auseinanderlaufen (uebernommen aus 1561ag).
const rosterNs = await import("../src/app/lib/contact-device-rosters.ts");
const verbundNs = await import("../src/app/lib/signal/guardian-targets.ts");
const kinshipNs = await import("../src/app/lib/group-actor-proof.ts");
const indexNs = await import("../src/app/lib/person-identity.ts");
const { saveContactRoster } = rosterNs;
const { resolveGuardianTargets, resolveFamilyVerbuende, clearServerVerbuende } = verbundNs;
const { absorbGroupActorProof, buildGroupActorProof, GROUP_ACTOR_FIELD, clearProvenKinship,
        isProvenKinship, resetGroupActorProofCacheForTests } = kinshipNs;
const { buildPersonIndex } = indexNs;

let failed = 0;
function ok(cond, msg) { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); }

const STAMP = "2026-02-01T00:00:00.000Z";

async function newDevice() {
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}

/**
 * Eine ganze Person aufbauen und ihre `device_roster`-Nachricht ueber den ECHTEN
 * Sende-Weg bauen lassen (uebernommen aus `delivery-targets.smoke.mjs`, **A13** —
 * damit beide Laeufe dieselben Verfassungen herstellen und nicht auseinanderdriften).
 */
async function buildPerson(deviceCount) {
  const devices = [];
  for (let i = 0; i < deviceCount; i++) devices.push(await newDevice());
  const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const asDevice = (d, extra = {}) => store.set("aregoland_identity", JSON.stringify({
    deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, privateKeyJwk: d.privateKeyJwk,
    keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z", ...extra,
  }));
  const certs = {};
  store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: acct.publicKeyJwk, privateKeyJwk: acct.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
  for (const d of [...devices.slice(1), devices[0]]) {
    asDevice(d);
    store.delete("aregoland_account_key_cert");
    certs[d.deviceId] = await ensureAccountKeyCert({ allowTouch: false });
  }
  asDevice(devices[0], { isMainDevice: true });
  const roster = {};
  for (const [i, d] of devices.entries()) {
    roster[d.deviceId] = { deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: i === 0, updatedAt: STAMP, accountKeyCert: certs[d.deviceId] };
  }
  store.set("aregoland_account_devices", JSON.stringify(roster));
  store.set("aregoland_account_devices_share_at", STAMP);
  store.delete("aregoland_account_devices_share_sig");
  const msg = await buildMyDeviceRosterMessage();
  return { devices, acct, certs, msg };
}

// ── Die Personen bauen (jede in ihrer eigenen localStorage-Welt) ─────────────
store.clear();
const guardian = await buildPerson(2);                 // Verwalter: Handy + PC
const [gHandy, gPc] = guardian.devices;
ok(!!guardian.msg?.rosterAttestation, "Vorbedingung: der ehrliche Verwalter legt den Beweis bei");

store.clear();
const stranger = await buildPerson(1);                 // der Fremde
const [fremd] = stranger.devices;

/** Die Welt des KINDES: eigene Identitaet mit `is_child`, Verwalter-Anker, Kontakt. */
async function asChild() {
  clearServerVerbuende();
  clearProvenKinship();
  resetGroupActorProofCacheForTests();
  const me = await newDevice();
  store.clear();
  store.set("aregoland_identity", JSON.stringify({
    deviceId: me.deviceId, publicKeyJwk: me.publicKeyJwk, privateKeyJwk: me.privateKeyJwk,
    keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z", displayName: "Kind",
    is_child: true, guardians: [gHandy.deviceId],
  }));
  store.set("aregoland_guardian_anchors", JSON.stringify([{ id: gHandy.deviceId, updatedAt: "2026-01-01T00:00:00.000Z" }]));
  store.set("aregoland_contacts", JSON.stringify([
    { deviceId: gHandy.deviceId, displayName: "Mama", addedAt: "2026-01-01T00:00:00.000Z" },
    { deviceId: fremd.deviceId, displayName: "X", addedAt: "2026-01-01T00:00:00.000Z" },
  ]));
  store.set("aregoland_fsk", JSON.stringify({ level: 12, verified: true }));
  setSessionToken("test-token");
  return me;
}

/** Die fuenf Sende-Mengen, jede einmal abgelesen — die ECHTEN Funktionen. */
function stellen(childId) {
  return {
    belohnung: familyRewardTargets(childId).sort(),
    verwalterListe: deliveryFanOut([childId, gHandy.deviceId], { exclude: childId }).sort(),
    klingeln: deliveryFanOut([gHandy.deviceId], { exclude: childId }).sort(),
    abbruch: buildDeliveryIndex().devicesOf(gHandy.deviceId).filter((id) => id !== gHandy.deviceId).sort(),
    anruf: resolveCallTargets(childId, gHandy.deviceId).map((t) => t.deviceId).sort(),
  };
}
const drin = (s, wen) => Object.values(s).some((m) => m.includes(wen));
const melde = (name, s) => console.log(`     ${name}: belohnung=${s.belohnung.length} verwalterListe=${s.verwalterListe.length} `
  + `klingeln=${s.klingeln.length} abbruch=${s.abbruch.length} anruf=${s.anruf.length}`);

/** Der Server antwortet EINMAL — 200 mit `targets`, oder der genannte Status. */
async function serverSagt(meId, anker, targets, status = 200) {
  const echt = globalThis.fetch;
  globalThis.fetch = async (url) => String(url).includes("/call/guardian-targets")
    ? { ok: status === 200, status, json: async () => ({ ok: status === 200, targets }) }
    : echt(url);
  try {
    return await resolveGuardianTargets(meId, { keyType: "jwk", privateKeyJwk: {} }, anker, { kid: meId });
  } finally { globalThis.fetch = echt; }
}

// ── 1. Tuer 726: der Familien-Verbund ───────────────────────────────────────
// Die vom Tester gemessene Verfassung, nur an der neuen Tuer: der Aufrufer nennt
// eine Kennung, aber die GRUPPE kommt vom Server. Sagt der nein (403), entsteht
// nichts — genau darin liegt der Unterschied zwischen einer Frage und einer
// Behauptung.
console.log("\n── 1. Familien-Verbund (726): die Gruppe kommt vom Server, nicht vom Aufrufer ──");
{
  const child = await asChild();
  const v0 = stellen(child.deviceId);
  melde("V0", v0);
  ok(!drin(v0, fremd.deviceId), "V0: der Fremde steht in KEINER Sende-Menge");

  // Der Angriff: „nimm den Fremden zum Verwalter dazu". Der Server kennt die
  // Beziehung nicht und antwortet 403.
  const abgelehnt = await serverSagt(child.deviceId, gHandy.deviceId, [fremd.deviceId], 403);
  ok(abgelehnt.length === 0, "403: die Auflösung liefert nichts");
  const s1 = stellen(child.deviceId);
  melde("403", s1);
  ok(!drin(s1, fremd.deviceId), "abgelehnte Auflösung: der Fremde steht in KEINER Sende-Menge");
  ok(isSenderAccountProven(gHandy.deviceId, fremd.deviceId) === false,
     "abgelehnte Auflösung: der Fremde gilt NICHT als dasselbe Konto");

  // Der Rueckfall: ein Server, der den Token-Weg nicht kennt (400) oder ihn
  // nicht mehr traegt (401), muss den unterschriebenen Weg bekommen — sonst
  // bliebe die Verwalter-Aufloesung im Zeitfenster eines Ausrollens still aus
  // (P16). Ein 403 dagegen ist eine ANTWORT und darf nichts ausloesen: sonst
  // kostete jeder normale Kontakt einen Fingerabdruck-Touch.
  //
  // UND ER HAENGT NICHT DARAN, DASS SCHON EIN TOKEN DA WAR (1606e). Genau das
  // war der Fehler: die Bedingung las `token && …`, also fiel die Aufloesung auf
  // einem Geraet OHNE Token — frisch gekoppelt, nach einem Wipe, Anruf vor dem
  // Handshake — still aus. Beide Lagen stehen hier darum nebeneinander.
  for (const mitToken of [true, false]) {
    for (const [status, erwartet] of [[400, true], [401, true], [403, false]]) {
      if (mitToken) setSessionToken("test-token"); else clearSessionToken();
      const echt = globalThis.fetch;
      let signiert = 0;
      globalThis.fetch = async (url, init) => {
        if (!String(url).includes("/call/guardian-targets")) return echt(url, init);
        const body = JSON.parse(init?.body ?? "{}");
        if (body.signature) { signiert++; return { ok: true, status: 200, json: async () => ({ ok: true, targets: [gPc.deviceId] }) }; }
        return { ok: false, status, json: async () => ({ error: "x" }) };
      };
      try {
        await resolveGuardianTargets(child.deviceId, { keyType: "jwk", privateKeyJwk: gPc.privateKeyJwk },
                                     gHandy.deviceId, { kid: child.deviceId });
      } finally { globalThis.fetch = echt; }
      ok((signiert > 0) === erwartet,
         `${mitToken ? "mit" : "OHNE"} Token, Status ${status}: ${erwartet ? "wird unterschrieben nachgefasst" : "wird NICHT nachgefasst (kein Touch fuer ein Nein)"}`);
    }
  }
  setSessionToken("test-token");
  clearServerVerbuende();

  // Und der Sitzungs-Merker merkt sich eine ANTWORT, keinen VERSUCH (1606e).
  // Er stand vor dem `await` und wurde bei Fehlschlag nie zurueckgenommen: EIN
  // Netzfehler beim ersten `auth_ok` kostete den Verbund fuer die ganze Sitzung,
  // und das Kind sah seinen Verwalter bis zum Neuladen doppelt.
  {
    clearServerVerbuende();
    const echt = globalThis.fetch;
    let rufe = 0, netz = false;
    globalThis.fetch = async (url, init) => {
      if (!String(url).includes("/call/guardian-targets")) return echt(url, init);
      rufe++;
      if (!netz) throw new Error("kein Netz");
      return { ok: true, status: 200, json: async () => ({ ok: true, targets: [gPc.deviceId] }) };
    };
    const key = { keyType: "jwk", privateKeyJwk: gPc.privateKeyJwk };
    try {
      await resolveFamilyVerbuende(child.deviceId, key, { kid: child.deviceId }, [gHandy.deviceId]);
      ok(rufe === 1, `Vorbedingung: der erste Anlauf hat wirklich gefragt (${rufe})`);
      ok(buildPersonIndex({ provenOnly: true }).personIdOf(gPc.deviceId) === gPc.deviceId,
         "Vorbedingung: nach dem Netzfehler steht kein Verbund");
      netz = true;
      await resolveFamilyVerbuende(child.deviceId, key, { kid: child.deviceId }, [gHandy.deviceId]);
      ok(rufe === 2, `nach einem Netzfehler wird beim naechsten auth_ok WIEDER gefragt (${rufe})`);
      const idx = buildPersonIndex({ provenOnly: true });
      ok(idx.personIdOf(gPc.deviceId) === idx.personIdOf(gHandy.deviceId),
         "und der Verbund kommt zustande — ein verpasster Anlauf heilt");
      await resolveFamilyVerbuende(child.deviceId, key, { kid: child.deviceId }, [gHandy.deviceId]);
      ok(rufe === 2, `nach einer ANTWORT wird nicht noch einmal gefragt (${rufe}) — kein Touch je Reconnect`);
    } finally { globalThis.fetch = echt; }

    // Und der Merker ueberlebt keinen Kontowechsel (1606e): `deleteContacts`
    // raeumt ihn mit. Ohne diese Zeile bliebe „fuer diese Kennung wurde schon
    // aufgeloest" stehen, und die NEUE Familie wuerde wortlos uebersprungen.
    const { deleteContacts } = await import("../src/app/auth/contacts.ts");
    deleteContacts();
    globalThis.fetch = async (url, init) => String(url).includes("/call/guardian-targets")
      ? (rufe++, { ok: true, status: 200, json: async () => ({ ok: true, targets: [gPc.deviceId] }) })
      : echt(url, init);
    try {
      await resolveFamilyVerbuende(child.deviceId, key, { kid: child.deviceId }, [gHandy.deviceId]);
      ok(rufe === 3, `nach einem Kontowechsel wird wieder gefragt (${rufe})`);
    } finally { globalThis.fetch = echt; }
    clearServerVerbuende();
  }

  // Die Gegenrichtung in DERSELBEN Verfassung: sagt der Server ja, traegt der
  // ehrliche Verwalter am Zweitgeraet ueberall (P16).
  await serverSagt(child.deviceId, gHandy.deviceId, [gPc.deviceId]);
  const s2 = stellen(child.deviceId);
  melde("200", s2);
  ok(s2.belohnung.includes(gPc.deviceId) && s2.verwalterListe.includes(gPc.deviceId)
     && s2.klingeln.includes(gPc.deviceId) && s2.abbruch.includes(gPc.deviceId)
     && s2.anruf.includes(gPc.deviceId),
     "Gegenprobe: das ehrliche Verwalter-Zweitgeraet steht in ALLEN fuenf Mengen");
  ok(!drin(s2, fremd.deviceId), "und der Fremde weiterhin in keiner");
}

// ── 2. Tuer 1477: die belegte Zugehoerigkeit ────────────────────────────────
// Der Beleg wird HINTER der Pruefung eingetragen, nicht daneben. Ein Paket ohne
// gueltigen Beleg — und ein Paket, dessen Beleg auf eine ANDERE Leitung lautet —
// traegt nichts ein.
console.log("\n── 2. Belegte Zugehoerigkeit (1477): der Beleg wird nachgerechnet ──");
{
  const child = await asChild();
  const GROUP = "g1";
  saveGroupMembers(GROUP, [{ deviceId: gHandy.deviceId, name: "Mama" }]);

  // (a) Ein Paket ohne jeden Beleg.
  await absorbGroupActorProof(JSON.stringify({ _t: "x" }), fremd.deviceId);
  ok(!isProvenKinship(gHandy.deviceId, fremd.deviceId), "Paket ohne Beleg: nichts eingetragen");

  // (b) Ein frei erfundener Beleg in der richtigen FORM. Er behauptet genau das,
  //     was der alte Setzer geglaubt haette.
  const erfunden = {
    v: 1, groupId: GROUP, memberId: gHandy.deviceId,
    identityPublicKeyJwk: gHandy.publicKeyJwk,
    accountKeyJwk: stranger.acct.publicKeyJwk,
    accountKeyCert: stranger.certs[fremd.deviceId],
    sig: "AAAA",
  };
  await absorbGroupActorProof(JSON.stringify({ [GROUP_ACTOR_FIELD]: erfunden }), fremd.deviceId);
  ok(!isProvenKinship(gHandy.deviceId, fremd.deviceId), "erfundener Beleg: nichts eingetragen");
  const s = stellen(child.deviceId);
  melde("Beleg erfunden", s);
  ok(!drin(s, fremd.deviceId), "erfundener Beleg: der Fremde steht in KEINER Sende-Menge");
  ok(isSenderAccountProven(gHandy.deviceId, fremd.deviceId) === false,
     "erfundener Beleg: der Fremde gilt NICHT als dasselbe Konto");
}
{
  // Die Gegenrichtung: der ECHTE Beleg des Verwalter-Zweitgeraets traegt. Gebaut
  // wird er im Verwalter-Konto (dort liegen Konto-Schluessel und Beglaubigung),
  // aufgenommen in der Welt des Kindes.
  const GROUP = "g2";
  store.clear();
  store.set("aregoland_identity", JSON.stringify({
    deviceId: gPc.deviceId, publicKeyJwk: gPc.publicKeyJwk, privateKeyJwk: gPc.privateKeyJwk,
    keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: guardian.acct.publicKeyJwk, privateKeyJwk: guardian.acct.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
  const roster = {};
  for (const [i, d] of guardian.devices.entries()) {
    roster[d.deviceId] = { deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: i === 0, updatedAt: STAMP, accountKeyCert: guardian.certs[d.deviceId] };
  }
  store.set("aregoland_account_devices", JSON.stringify(roster));
  saveGroupMembers(GROUP, [{ deviceId: gHandy.deviceId, name: "Mama" }]);
  resetGroupActorProofCacheForTests();
  const echterBeleg = await buildGroupActorProof(GROUP);
  ok(!!echterBeleg, "Vorbedingung: das Verwalter-Zweitgeraet baut einen echten Beleg");

  const child = await asChild();
  saveGroupMembers(GROUP, [{ deviceId: gHandy.deviceId, name: "Mama" }]);
  await absorbGroupActorProof(JSON.stringify({ [GROUP_ACTOR_FIELD]: echterBeleg }), gPc.deviceId);
  ok(isProvenKinship(gHandy.deviceId, gPc.deviceId),
     "Gegenprobe: der ECHTE Beleg des Zweitgeraets traegt (P16 — der ehrliche Weg bleibt offen)");
  const s = stellen(child.deviceId);
  melde("echter Beleg", s);
  ok(s.klingeln.includes(gPc.deviceId) && s.anruf.includes(gPc.deviceId),
     "Gegenprobe: und das Zweitgeraet steht damit in den Sende-Zielen");

  // Derselbe Beleg, WEITERGEREICHT von einer anderen Leitung: die kanonische
  // Form nennt den Handelnden, also faellt er hier durch.
  const child2 = await asChild();
  saveGroupMembers(GROUP, [{ deviceId: gHandy.deviceId, name: "Mama" }]);
  await absorbGroupActorProof(JSON.stringify({ [GROUP_ACTOR_FIELD]: echterBeleg }), fremd.deviceId);
  ok(!isProvenKinship(gHandy.deviceId, fremd.deviceId),
     "weitergereichter Beleg auf fremder Leitung: nichts eingetragen");
  ok(!drin(stellen(child2.deviceId), fremd.deviceId),
     "weitergereichter Beleg: der Fremde steht in KEINER Sende-Menge");
}

// ── 3. Tuer Beglaubigung: der Roster-Speicher rechnet selbst nach ───────────
// Die breiteste der drei, und die, die 1606 zusaetzlich gefunden hat: bis dahin
// nahm `saveContactRoster` die belegten Kennungen als PARAMETER entgegen.
console.log("\n── 3. Roster-Beglaubigung: `attested` wird gerechnet, nicht entgegengenommen ──");
{
  const child = await asChild();
  // Der Angriff: eine Liste, in der das Fremd-Geraet neben dem Verwalter steht,
  // und eine frei erfundene Beglaubigung fuer beide — ohne eine einzige
  // Unterschrift. Genau der Aufruf, der vorher durchging.
  const geschrieben = await saveContactRoster(gHandy.deviceId, {
    devices: [
      { deviceId: gHandy.deviceId, publicKeyJwk: gHandy.publicKeyJwk, isMain: true },
      { deviceId: fremd.deviceId, publicKeyJwk: fremd.publicKeyJwk, isMain: false },
    ],
    updatedAt: STAMP,
    // Was ein Angreifer frei setzen kann — die Felder tragen keine gueltige
    // Unterschrift, sie stehen nur da.
    rosterAttestation: "AAAA",
    accountKeyJwk: stranger.acct.publicKeyJwk,
  });
  ok(geschrieben === true, "Vorbedingung: die Liste wird abgelegt (P16 — nichts faellt still durch)");
  const eintrag = JSON.parse(store.get("aregoland_contact_device_rosters") ?? "{}")[gHandy.deviceId] ?? {};
  ok((eintrag.devices ?? []).length === 2, "Vorbedingung: beide Geraete liegen im Eintrag");
  ok((eintrag.attested ?? []).length === 0,
     `erfundene Beglaubigung: NICHTS gilt als belegt (ist: ${(eintrag.attested ?? []).length})`);
  const s = stellen(child.deviceId);
  melde("Beglaubigung erfunden", s);
  ok(!drin(s, fremd.deviceId), "erfundene Beglaubigung: der Fremde steht in KEINER Sende-Menge");
  ok(isSenderAccountProven(gHandy.deviceId, fremd.deviceId) === false,
     "erfundene Beglaubigung: der Fremde gilt NICHT als dasselbe Konto");
}
{
  // Die Gegenrichtung: die ECHTE Liste des Verwalters, ueber den echten
  // Empfangs-Weg — sie belegt beide Geraete und traegt ueberall.
  const child = await asChild();
  ok(await handleIncomingDeviceRoster(gHandy.deviceId, guardian.msg),
     "Gegenprobe: die echte Verwalter-Liste kommt an");
  const eintrag = JSON.parse(store.get("aregoland_contact_device_rosters") ?? "{}")[gHandy.deviceId] ?? {};
  ok((eintrag.attested ?? []).includes(gPc.deviceId),
     "Gegenprobe: das Zweitgeraet ist BELEGT — die Pruefung im Speicher rechnet den echten Beweis auf");
  const s = stellen(child.deviceId);
  melde("echte Liste", s);
  ok(s.klingeln.includes(gPc.deviceId) && s.anruf.includes(gPc.deviceId) && s.belohnung.includes(gPc.deviceId),
     "Gegenprobe: das ehrliche Zweitgeraet steht in den Sende-Zielen");
}

// ── 4. Das INVENTAR der drei Heimat-Dateien ────────────────────────────────
// Ein Riegel, der nur die heutigen drei Tueren prueft, haelt bis zur vierten.
// Darum wird hier nicht der naechste Setzer geraten, sondern das Inventar
// festgenagelt: jeder Export ist eingeordnet. Wer einen neuen anlegt, wird rot.
//
// Die Erhebung kommt aus dem Modul-NAMENSRAUM und nicht aus einem Quelltext-
// Muster (1561ag): `export const`, `export class` und weitergereichte Exporte
// stehen dort alle unter ihrem Namen, Schreibweisen kennt er gar nicht.
console.log("\n── 4. Inventar: jeder Export der drei Heimat-Dateien ist eingeordnet ──");

// `schreibt-geprueft` = schreibt in den Beweis-Index, rechnet den Beleg aber
//     SELBST nach (oder holt die Antwort selbst beim Server). Das sind die drei
//     erlaubten Tueren, und jede ist oben in Abschnitt 1-3 gefahren.
// `schreibt-roh`      = schreibt in den Speicher, aber NICHT in den Beweis
//     (Geraete-Liste, Loeschen, Zuruecksetzen). Eine falsche Liste ist aergerlich,
//     sie traegt keine Berechtigung.
// `liest`             = gibt nur heraus.
const INVENTAR = {
  "contact-device-rosters.ts": [
    ["saveContactRoster", "schreibt-geprueft"],
    ["removeContactRoster", "schreibt-roh"],
    ["deleteContactDeviceRosters", "schreibt-roh"],
    ["getContactDevices", "liest"],
    ["getAllContactRosters", "liest"],
    ["getAttestedContactDevices", "liest"],
    ["findContactByDevice", "liest"],
  ],
  "signal/guardian-targets.ts": [
    ["resolveGuardianTargets", "schreibt-geprueft"],
    ["resolveFamilyVerbuende", "schreibt-geprueft"],
    ["getGuardianTargetDeviceIds", "liest"],
    ["serverVerbundGroups", "liest"],
    ["clearGuardianTarget", "schreibt-roh"],
    ["clearGuardianTargets", "schreibt-roh"],
    ["clearServerVerbuende", "schreibt-roh"],
  ],
  "group-actor-proof.ts": [
    ["absorbGroupActorProof", "schreibt-geprueft"],
    ["buildGroupActorProof", "liest"],
    ["groupPacketJson", "liest"],
    ["verifyGroupActorProof", "liest"],
    ["isProvenKinship", "liest"],
    ["provenKinshipPairs", "liest"],
    ["clearProvenKinship", "schreibt-roh"],
    ["resetGroupActorProofCacheForTests", "schreibt-roh"],
    ["GROUP_ACTOR_FIELD", "liest"],
  ],
  // Die Datei, um die es geht: sie hat KEINEN Schreibweg mehr. Ein Eintrag, der
  // hier `schreibt-*` hiesse, waere die Tuer wieder auf.
  "person-identity.ts": [
    ["buildPersonIndex", "liest"],
  ],
};
const NAMENSRAEUME = {
  "contact-device-rosters.ts": rosterNs,
  "signal/guardian-targets.ts": verbundNs,
  "group-actor-proof.ts": kinshipNs,
  "person-identity.ts": indexNs,
};

for (const [datei, eintraege] of Object.entries(INVENTAR)) {
  const exporte = Object.keys(NAMENSRAEUME[datei]);
  // Gegenprobe zuerst: sieht die Erhebung ueberhaupt etwas? Ein leerer
  // Namensraum saehe aus wie „nichts Neues" (1375).
  ok(exporte.length > 0, `Gegenprobe: die Laufzeit sieht die Exporte von ${datei} (${exporte.length})`);
  const eingeordnet = new Set(eintraege.map(([n]) => n));
  const neu = exporte.filter((n) => !eingeordnet.has(n));
  ok(neu.length === 0,
     `${datei}: jeder Export ist eingeordnet${neu.length ? ": " + neu.join(", ") + " — schreibt-geprueft, schreibt-roh oder liest? Ein neuer Schreibweg in den BEWEIS braucht seine eigene Pruefung im Aufruf." : ""}`);
  const weg = eintraege.filter(([n]) => !exporte.includes(n)).map(([n]) => n);
  ok(weg.length === 0,
     `${datei}: kein Inventar-Eintrag ohne Export (einer ohne Treffer haelt nichts)${weg.length ? ": " + weg.join(", ") : ""}`);
}

// Und die Zusicherung, um die es in 1606 geht, als eigene Zeile: das Index-Modul
// hat keinen Schreibweg. Sie steht getrennt, weil ein Inventar-Eintrag sich
// leicht umschreiben laesst — diese Zeile sagt, WAS dabei nicht passieren darf.
{
  const schreibend = INVENTAR["person-identity.ts"].filter(([, art]) => art.startsWith("schreibt"));
  ok(schreibend.length === 0,
     `der Beweis-Index selbst hat KEINEN Schreibweg${schreibend.length ? ": " + schreibend.map(([n]) => n).join(", ") : ""}`);
  for (const alt of ["registerFamilyVerbund", "registerProvenKinship"]) {
    ok(!(alt in indexNs), `der alte Setzer ${alt} ist weg`);
  }
}

// ── 5. Die Zusicherung selbst, OHNE Namen ──────────────────────────────────
// Abschnitt 4 haengt an Namen: er sagt „dieser Export ist eingeordnet". Das ist
// gewollt (ein neuer Export soll eine Entscheidung erzwingen), aber es ist auch
// seine Schwaeche — eine reine Umbenennung wird dort rot, obwohl nichts kaputt
// ist, und ein Riegel, der ohne Grund rot wird, wird irgendwann weggeklickt.
//
// Diese Zeile fragt darum nach der FORM statt nach dem Namen: JEDER Export des
// Index-Moduls wird mit den zwei Gestalten aufgerufen, in denen eine Behauptung
// bisher hereinkam — als Gruppen-Liste und als Paar —, und danach wird gemessen,
// ob der Beweis-Index sich geaendert hat. Sie ueberlebt jede Umbenennung und
// faellt trotzdem, sobald jemand einen Setzer zurueckbaut, egal wie er heisst.
console.log("\n── 5. Kein Export des Index-Moduls nimmt eine Zugehoerigkeit entgegen ──");
{
  const child = await asChild();
  const proven = () => buildPersonIndex({ provenOnly: true });
  const vorher = proven().personIdOf(fremd.deviceId);
  // Gegenprobe: sagt der Index ueberhaupt etwas? Waeren beide Werte immer gleich,
  // koennte diese Zeile nichts messen (1375).
  ok(vorher !== proven().personIdOf(gHandy.deviceId),
     "Gegenprobe: vor dem Versuch sind Fremder und Verwalter verschiedene Personen");

  const versuche = [
    [[[fremd.deviceId, gHandy.deviceId]]],                 // Gruppen-Liste (726-Gestalt)
    [fremd.deviceId, gHandy.deviceId],                     // Paar (1477-Gestalt)
    [gHandy.deviceId, [{ deviceId: fremd.deviceId }], STAMP, false, [fremd.deviceId]], // Roster-Gestalt
  ];
  let gerufen = 0;
  for (const [name, wert] of Object.entries(indexNs)) {
    if (typeof wert !== "function") continue;
    for (const args of versuche) {
      gerufen++;
      try { await wert(...args); } catch { /* wirft ist in Ordnung — schreiben nicht */ }
    }
  }
  ok(gerufen > 0, `Gegenprobe: es wurde ueberhaupt etwas gerufen (${gerufen} Versuche)`);
  const idx = proven();
  ok(idx.personIdOf(fremd.deviceId) !== idx.personIdOf(gHandy.deviceId),
     "nach allen Versuchen sind Fremder und Verwalter immer noch NICHT dieselbe Person");
  ok(!drin(stellen(child.deviceId), fremd.deviceId),
     "nach allen Versuchen steht der Fremde in KEINER Sende-Menge");
}

// ── 6. Der Weg um den Speicher herum: das Zurueckspielen ───────────────────
// Die drei Tueren oben sind FUNKTIONEN. Es gibt daneben einen Weg, der den
// Speicher gar nicht anfasst, sondern seinen localStorage-Schluessel direkt
// schreibt: das Wiederherstellen aus der eigenen Cloud (`applyCategory` nimmt
// JEDEN `aregoland*`-Schluessel aus dem Paket). Ein zurueckgespieltes `attested`
// waere ein Beweis, den niemand nachgerechnet hat — und dieses Geraet legt die
// Listen in keiner Kategorie ab, im Paket stehen kann der Schluessel also nur,
// wenn ihn jemand hineingeschrieben hat.
console.log("\n── 6. Zurueckspielen schreibt den Beweis nicht ──");
{
  const { applyCategory } = await import("../src/app/lib/cloud-backup-engine.ts");
  const kv = new Map();
  const kvStore = { getItem: (k) => kv.get(k) ?? null, setItem: (k, v) => { kv.set(k, v); return true; }, removeItem: (k) => kv.delete(k) };
  const { written } = applyCategory(kvStore, {
    aregoland_contacts: "[]",                                   // Gegenprobe: geht durch
    aregoland_contact_device_rosters: JSON.stringify({
      [gHandy.deviceId]: {
        devices: [{ deviceId: gHandy.deviceId }, { deviceId: fremd.deviceId }],
        updatedAt: STAMP, attested: [gHandy.deviceId, fremd.deviceId],
      },
    }),
  });
  ok(written.includes("aregoland_contacts"),
     "Gegenprobe: ein gewoehnlicher Schluessel wird zurueckgespielt (sonst misst diese Zeile nichts)");
  ok(!written.includes("aregoland_contact_device_rosters"),
     "die geteilten Geraete-Listen werden NICHT zurueckgespielt — ein Beweis aus einem Paket ist keiner");
  ok(kv.get("aregoland_contact_device_rosters") === undefined,
     "und im Speicher liegt danach nichts");
}

console.log(failed === 0 ? "\nAlle Pruefungen gruen" : `\n${failed} Pruefung(en) ROT`);
process.exit(failed === 0 ? 0 : 1);
