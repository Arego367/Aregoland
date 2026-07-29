// Geräte-Steckbrief (Aufgabe 941) — Name, Art, App-Version, „zuletzt gesehen".
//
// Sichert das Fundament ab, auf dem die Geräte-Listen und das Umbenennen sitzen:
//   • Anzeige-Namen: nie die rohe Geräte-ID, nie zweimal derselbe Text, feste
//     Reihenfolge der neutralen Bezeichnung („Gerät 1", „Gerät 2").
//   • Vorschlags-Name nummeriert durch, wenn die Art schon vergeben ist.
//   • Fremd-Angaben werden gesäubert (Länge, Steuerzeichen, unbekannte Art) und
//     ohne Änderungs-Stempel gar nicht erst übernommen.
//   • ZWEI BAHNEN beim Abgleich: Steckbrief folgt `profileAt`, Kern (Schlüssel/
//     Hauptgerät) folgt `updatedAt` — wer nur umbenennt, setzt den Kern nicht
//     zurück; wer ohne Steckbrief sendet, löscht den vorhandenen nicht weg.
//   • Über die geteilte Liste: gültige Steckbrief-Signatur → Steckbrief kommt an;
//     gefälschter Name → Steckbrief fällt weg, die Geräte-Liste bleibt gültig.
//   • KEIN STICHTAG: eine Liste ganz ohne Steckbrief ergibt Byte für Byte
//     dieselbe kanonische Form wie vorher — Altgeräte prüfen unverändert.
//   • „Zuletzt gesehen" ist rein lokal, läuft nie rückwärts, drosselt Schreiber.
//
// Läuft als:  npx tsx tests/device-profile.smoke.mjs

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

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } =
  await import("../src/app/auth/crypto.ts");
const { resolveDeviceLabels, suggestDeviceName, sanitizeDeviceProfile, deviceArtLabel, detectDeviceKind } =
  await import("../src/app/lib/device-profile.ts");
const { markDeviceSeen, getDeviceLastSeen } =
  await import("../src/app/lib/device-last-seen.ts");
const { handleIncomingDeviceRoster } = await import("../src/app/lib/device-roster-share.ts");
const { getContactDevices } = await import("../src/app/lib/contact-device-rosters.ts");

let failed = 0;
function ok(cond, msg) { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); }

// ── 1. Anzeige-Namen: eindeutig, nie die Geräte-ID ───────────────────────────
{
  const labels = resolveDeviceLabels([
    { deviceId: "bbbbbbbbbbbbbbbbbbbbbbbb", profile: null },
    { deviceId: "aaaaaaaaaaaaaaaaaaaaaaaa", profile: null },
  ]);
  ok(labels.get("aaaaaaaaaaaaaaaaaaaaaaaa") === "Gerät 1", "ohne Steckbrief: kleinste Geräte-ID → „Gerät 1“");
  ok(labels.get("bbbbbbbbbbbbbbbbbbbbbbbb") === "Gerät 2", "ohne Steckbrief: zweite → „Gerät 2“");
  ok(![...labels.values()].some((l) => l.includes("aaaa")), "rohe Geräte-ID taucht nie im Anzeige-Namen auf");
  ok(new Set(labels.values()).size === labels.size, "keine zwei identischen Texte (das Symptom aus 941)");

  // Reihenfolge der EINGABE darf die Nummerierung nicht verschieben.
  const flipped = resolveDeviceLabels([
    { deviceId: "aaaaaaaaaaaaaaaaaaaaaaaa", profile: null },
    { deviceId: "bbbbbbbbbbbbbbbbbbbbbbbb", profile: null },
  ]);
  ok(flipped.get("aaaaaaaaaaaaaaaaaaaaaaaa") === "Gerät 1", "Nummerierung hängt an der Geräte-ID, nicht an der Eingabe-Reihenfolge");
}

{
  // Zwei Geräte haben sich unabhängig denselben Vorschlag gegeben.
  const labels = resolveDeviceLabels([
    { deviceId: "aaaaaaaaaaaaaaaaaaaaaaaa", profile: { name: "Android-Handy", profileAt: "2026-01-01T00:00:00.000Z" } },
    { deviceId: "bbbbbbbbbbbbbbbbbbbbbbbb", profile: { name: "Android-Handy", profileAt: "2026-01-01T00:00:00.000Z" } },
  ]);
  ok(labels.get("aaaaaaaaaaaaaaaaaaaaaaaa") === "Android-Handy", "doppelter Name: der erste bleibt");
  ok(labels.get("bbbbbbbbbbbbbbbbbbbbbbbb") === "Android-Handy (2)", "doppelter Name: der zweite wird unterscheidbar");
  ok(new Set(labels.values()).size === labels.size, "doppelter Name: am Ende steht kein Text zweimal in der Liste");
}

// ── 2. Vorschlags-Name nummeriert durch ──────────────────────────────────────
ok(suggestDeviceName("android", []) === "Android-Handy", "erstes Android-Gerät → „Android-Handy“");
ok(suggestDeviceName("android", ["Android-Handy"]) === "Android-Handy 2", "zweites → „Android-Handy 2“");
ok(suggestDeviceName("android", ["Android-Handy", "Android-Handy 2"]) === "Android-Handy 3", "drittes → „Android-Handy 3“");
ok(suggestDeviceName("windows", ["Android-Handy"]) === "Windows-PC", "andere Art → eigener Name, keine Nummer");

// ── 3. Art aus dem User-Agent: die echten Kennungen der Plattformen ──────────
// Zwei stille Fallen: der Android-User-Agent führt „Linux" mit (falsche
// Reihenfolge → jedes Handy wäre ein „Linux-PC"), und ein iPad ab iPadOS 13
// gibt sich als „Macintosh" aus (→ wäre ein „Mac"). Beides macht die Art
// falsch, ohne dass irgendwo ein Fehler auftaucht.
{
  const setNav = (userAgent, maxTouchPoints = 0) =>
    Object.defineProperty(globalThis, "navigator", { value: { userAgent, maxTouchPoints }, configurable: true });
  const cases = [
    ["android", "Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36"],
    ["ios", "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 Version/17.2 Mobile/15E148 Safari/604.1"],
    ["windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36"],
    ["macos", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.2 Safari/605.1.15"],
    ["linux", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36"],
    ["linux", "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 Chrome/120 Safari/537.36"],
  ];
  for (const [want, ua] of cases) {
    setNav(ua);
    ok(detectDeviceKind() === want, `Art aus User-Agent: ${want} (${ua.slice(0, 40)}…)`);
  }
  setNav(cases[3][1], 5);
  ok(detectDeviceKind() === "ios", "iPad, das sich als Macintosh ausgibt, ist kein Mac");
  setNav("");
  ok(detectDeviceKind() === "unknown", "kein User-Agent → „unbekannt“, nicht geraten");
}

// ── 4. Art als Wort (Symbol allein reicht nicht) ─────────────────────────────
ok(deviceArtLabel({ kind: "windows", shell: "app" }) === "Windows-PC (App)", "Art nennt Plattform UND Zugang");
ok(deviceArtLabel({ kind: "windows", shell: "browser" }) === "Windows-PC (Browser)", "derselbe PC im Browser ist unterscheidbar");
ok(deviceArtLabel(null) === null, "ohne Steckbrief keine Art");

// ── 5. Fremd-Angaben säubern ─────────────────────────────────────────────────
{
  const at = "2026-01-01T00:00:00.000Z";
  const clean = sanitizeDeviceProfile({ name: "  Papas\nPC  ", kind: "windows", shell: "app", appVersion: "1.2.3", profileAt: at });
  ok(clean.name === "Papas PC", "Steuerzeichen raus, getrimmt");
  ok(sanitizeDeviceProfile({ name: "Emmas Handy (Schule) – #2!", profileAt: at }).name === "Emmas Handy (Schule) – #2!",
     "normale Satzzeichen im Namen bleiben unangetastet");
  ok(sanitizeDeviceProfile({ name: "x".repeat(500), profileAt: at }).name.length === 60, "überlanger Name wird gekürzt");
  ok(sanitizeDeviceProfile({ kind: "hackintosh", profileAt: at }).kind === undefined, "unbekannte Art wird verworfen");
  ok(sanitizeDeviceProfile({ shell: "kiosk", profileAt: at }).shell === undefined, "unbekannter Zugang wird verworfen");
  ok(Object.keys(sanitizeDeviceProfile({ name: "PC" })).length === 0, "ohne Änderungs-Stempel zählt der Steckbrief nicht");
  ok(Object.keys(sanitizeDeviceProfile({ name: "PC", profileAt: "morgen" })).length === 0, "kaputter Stempel → verworfen");
}

// ── 6. Zwei Bahnen beim Abgleich der eigenen Konto-Geräte ────────────────────
{
  const selfPair = await generateIdentityKeyPair();
  const { publicKeyJwk: selfPub, privateKeyJwk: selfPriv } = await exportKeyPairAsJWK(selfPair);
  const selfId = await deriveDeviceIdFromJwk(selfPub);
  const otherPair = await generateIdentityKeyPair();
  const { publicKeyJwk: otherPub } = await exportKeyPairAsJWK(otherPair);
  const otherId = await deriveDeviceIdFromJwk(otherPub);

  store.clear();
  store.set("aregoland_identity", JSON.stringify({ deviceId: selfId, publicKeyJwk: selfPub, privateKeyJwk: selfPriv, keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z" }));
  store.set("aregoland_account_devices", JSON.stringify({
    [otherId]: { deviceId: otherId, publicKeyJwk: otherPub, isMain: true, updatedAt: "2026-03-01T00:00:00.000Z",
                 name: "Android-Handy", kind: "android", shell: "app", appVersion: "1.0.0", profileAt: "2026-03-01T00:00:00.000Z" },
  }));

  const { initAccountDevices, getAccountRoster, refreshOwnDeviceProfile } =
    await import("../src/app/lib/account-devices.ts");
  const { applySyncState } = await import("../src/app/lib/sync-engine.ts");
  initAccountDevices(); // registriert den Topf „account_device" am Verteiler

  // Eingang für einen Fern-Eintrag — derselbe Weg wie im echten Geräte-Abgleich.
  const remoteUpsert = (item) =>
    applySyncState({ type: "sync_state", full: false, maxSeq: 0, pots: { account_device: [item] }, ts: "2026-06-01T00:00:00.000Z" });

  // Bestands-Gerät zieht seinen Steckbrief beim Start von selbst nach (kein Neu-Koppeln).
  await refreshOwnDeviceProfile();
  const self = getAccountRoster().find((d) => d.deviceId === selfId);
  ok(!!self, "eigenes Gerät steht in der Liste");
  ok(!!self.profileAt && !!self.kind, "Bestands-Gerät stellt seinen Steckbrief beim Start selbst fest");
  ok(self.name === "Windows-PC" || self.name === "Linux-PC" || self.name === "Unbekanntes Gerät"
     || self.name === "Mac" || self.name === "Android-Handy" || self.name === "iPhone/iPad",
     `Vorschlags-Name kommt aus der Art (hier: ${self.name})`);
  ok(self.name !== "Android-Handy 2", "der Name des anderen Geräts wird nicht doppelt vergeben");

  // Ohne echte Änderung darf KEIN neuer Stempel entstehen — sonst gäbe es bei
  // jedem App-Start eine neue Listen-Version: neu signieren (bei Fingerabdruck-
  // Konten mit Touch-Abfrage) und an alle Kontakte neu verteilen.
  const stampAfterFirst = self.profileAt;
  const shareAfterFirst = store.get("aregoland_account_devices_share_at");
  await refreshOwnDeviceProfile();
  await refreshOwnDeviceProfile();
  ok(getAccountRoster().find((d) => d.deviceId === selfId).profileAt === stampAfterFirst,
     "erneuter Start ohne Änderung → derselbe Stempel (kein Neu-Signieren/Neu-Teilen)");
  ok(store.get("aregoland_account_devices_share_at") === shareAfterFirst,
     "erneuter Start ohne Änderung → keine neue Listen-Version");

  // (a) NUR umbenannt: profileAt neu, updatedAt ALT + veralteter Hauptgerät-Blick.
  await remoteUpsert({
    deviceId: otherId, publicKeyJwk: otherPub, isMain: false, updatedAt: "2026-01-01T00:00:00.000Z",
    name: "Emmas Handy", kind: "android", shell: "app", appVersion: "1.0.0", profileAt: "2026-04-01T00:00:00.000Z",
  });
  let entry = getAccountRoster().find((d) => d.deviceId === otherId);
  ok(entry.name === "Emmas Handy", "neuer Steckbrief-Stempel → Name übernommen");
  ok(entry.isMain === true, "veralteter Kern-Stempel setzt die Hauptgerät-Marke NICHT zurück");
  ok(entry.updatedAt === "2026-03-01T00:00:00.000Z", "Kern-Stempel bleibt der neuere");

  // (b) Altgerät ohne Steckbrief, aber neuerem Kern → Name bleibt stehen.
  await remoteUpsert({
    deviceId: otherId, publicKeyJwk: otherPub, isMain: true, updatedAt: "2026-05-01T00:00:00.000Z",
  });
  entry = getAccountRoster().find((d) => d.deviceId === otherId);
  ok(entry.name === "Emmas Handy", "Sender ohne Steckbrief löscht den vorhandenen Namen nicht weg");
  ok(entry.updatedAt === "2026-05-01T00:00:00.000Z", "Kern folgt trotzdem dem neueren Stempel");

  // (c) Älterer Steckbrief-Stempel → wird nicht zurückgedreht.
  await remoteUpsert({
    deviceId: otherId, publicKeyJwk: otherPub, isMain: true, updatedAt: "2026-05-01T00:00:00.000Z",
    name: "Android-Handy", profileAt: "2026-02-01T00:00:00.000Z",
  });
  entry = getAccountRoster().find((d) => d.deviceId === otherId);
  ok(entry.name === "Emmas Handy", "älterer Steckbrief-Stempel gewinnt nicht");
}

// ── 7. Geteilte Liste an einen Kontakt: Steckbrief-Signatur ──────────────────
{
  store.clear();
  const aPair = await generateIdentityKeyPair();
  const { publicKeyJwk: aPub, privateKeyJwk: aPriv } = await exportKeyPairAsJWK(aPair);
  const senderId = await deriveDeviceIdFromJwk(aPub);
  const acct = await generateIdentityKeyPair();
  const { publicKeyJwk: acctPub, privateKeyJwk: acctPriv } = await exportKeyPairAsJWK(acct);

  const profileAt = "2026-04-01T00:00:00.000Z";
  const devices = [{
    deviceId: senderId, publicKeyJwk: aPub, isMain: true, updatedAt: "2026-04-01T00:00:00.000Z",
    name: "Emmas Handy", kind: "android", shell: "app", appVersion: "0.9.1", profileAt,
  }];
  const updatedAt = "2026-04-02T00:00:00.000Z";

  // Spiegelt canonicalRoster/canonicalProfiles aus device-roster-share.ts.
  const canonicalRoster = JSON.stringify({
    devices: [{ deviceId: senderId, publicKeyJwk: aPub, isMain: true }], updatedAt,
  });
  const canonicalProfiles = (list) => JSON.stringify({
    profiles: list.filter((d) => d.profileAt).map((d) => ({
      deviceId: d.deviceId, name: d.name ?? "", kind: d.kind ?? "", shell: d.shell ?? "",
      appVersion: d.appVersion ?? "", profileAt: d.profileAt,
    })).sort((x, y) => (x.deviceId < y.deviceId ? -1 : x.deviceId > y.deviceId ? 1 : 0)),
  });

  const signature = await signData({ keyType: "jwk", privateKeyJwk: aPriv }, canonicalRoster);
  const accountSignature = await signData({ keyType: "jwk", privateKeyJwk: acctPriv }, canonicalRoster);
  const profileSignature = await signData({ keyType: "jwk", privateKeyJwk: acctPriv }, canonicalProfiles(devices));

  // Empfänger: eigenes Konto, Absender ist ein normaler Kontakt (kein Verwalter).
  store.set("aregoland_identity", JSON.stringify({ deviceId: "receiver0000000000000000", keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z" }));

  const base = { _t: "device_roster", senderDeviceId: senderId, devices, updatedAt, signature, accountKeyJwk: acctPub, accountSignature };

  ok(await handleIncomingDeviceRoster(senderId, { ...base, profileSignature }), "gültige Liste → angenommen");
  ok(getContactDevices(senderId)[0]?.name === "Emmas Handy", "gültige Steckbrief-Signatur → Name kommt an");
  ok(getContactDevices(senderId)[0]?.appVersion === "0.9.1", "App-Version kommt mit");

  // Angreifer tauscht NUR den Namen aus (Signaturen der Liste bleiben gültig).
  store.delete("aregoland_contact_device_rosters");
  const tampered = devices.map((d) => ({ ...d, name: "Papas PC" }));
  const attack = { ...base, devices: tampered, updatedAt: "2026-04-03T00:00:00.000Z" };
  attack.signature = await signData({ keyType: "jwk", privateKeyJwk: aPriv },
    JSON.stringify({ devices: [{ deviceId: senderId, publicKeyJwk: aPub, isMain: true }], updatedAt: attack.updatedAt }));
  attack.accountSignature = await signData({ keyType: "jwk", privateKeyJwk: acctPriv },
    JSON.stringify({ devices: [{ deviceId: senderId, publicKeyJwk: aPub, isMain: true }], updatedAt: attack.updatedAt }));
  attack.profileSignature = profileSignature; // alte Signatur passt nicht mehr

  ok(await handleIncomingDeviceRoster(senderId, attack), "verfälschter Name: Geräte-Liste bleibt gültig (Anruf/Chat erreichen alle Geräte)");
  ok(getContactDevices(senderId)[0]?.name === undefined, "verfälschter Name wird NICHT angezeigt (Steckbrief fällt weg)");

  // Frei erfundener Konto-Schlüssel: die Liste traegt allein die GERAETE-Signatur;
  // ein beigelegter Fremd-Schlüssel darf die Steckbriefe darum nicht tragen.
  store.delete("aregoland_contact_device_rosters");
  store.delete("aregoland_contacts");
  const fake = await generateIdentityKeyPair();
  const { publicKeyJwk: fakePub, privateKeyJwk: fakePriv } = await exportKeyPairAsJWK(fake);
  const spoof = {
    _t: "device_roster", senderDeviceId: senderId,
    devices: devices.map((d) => ({ ...d, name: "Papas PC" })),
    updatedAt, signature,                       // echte Geräte-Signatur über die Liste
    accountKeyJwk: fakePub,                     // erfundener Konto-Schlüssel
    accountSignature: "ungueltig",
    profileSignature: await signData({ keyType: "jwk", privateKeyJwk: fakePriv },
      canonicalProfiles(devices.map((d) => ({ ...d, name: "Papas PC" })))),
  };
  ok(await handleIncomingDeviceRoster(senderId, spoof), "erfundener Konto-Schlüssel: Liste über die Geräte-Signatur weiter gültig");
  ok(getContactDevices(senderId)[0]?.name === undefined,
     "erfundener Konto-Schlüssel darf keine Steckbriefe tragen (nur belegte Schlüssel zählen)");

  // Kein Stichtag: Liste ohne Steckbrief ergibt exakt die alte kanonische Form.
  ok(canonicalProfiles([{ deviceId: senderId }]) === JSON.stringify({ profiles: [] }),
     "Liste ohne Steckbrief → leere Steckbrief-Form, alte Signaturprüfung unverändert");
}

// ── 8. „Zuletzt gesehen" ist lokal, monoton, gedrosselt ──────────────────────
{
  store.clear();
  ok(getDeviceLastSeen("aaaaaaaaaaaaaaaaaaaaaaaa") === null, "nie gesehen → kein Eintrag");
  markDeviceSeen("aaaaaaaaaaaaaaaaaaaaaaaa", "2026-06-01T10:00:00.000Z");
  ok(getDeviceLastSeen("aaaaaaaaaaaaaaaaaaaaaaaa") === "2026-06-01T10:00:00.000Z", "gesehen → vermerkt");
  markDeviceSeen("aaaaaaaaaaaaaaaaaaaaaaaa", "2026-06-01T09:00:00.000Z");
  ok(getDeviceLastSeen("aaaaaaaaaaaaaaaaaaaaaaaa") === "2026-06-01T10:00:00.000Z", "läuft nie rückwärts");
  markDeviceSeen("aaaaaaaaaaaaaaaaaaaaaaaa", "2026-06-01T10:00:30.000Z");
  ok(getDeviceLastSeen("aaaaaaaaaaaaaaaaaaaaaaaa") === "2026-06-01T10:00:00.000Z", "Heiltakt im 30-s-Rhythmus schreibt nicht jedes Mal");
  markDeviceSeen("aaaaaaaaaaaaaaaaaaaaaaaa", "2026-06-01T10:05:00.000Z");
  ok(getDeviceLastSeen("aaaaaaaaaaaaaaaaaaaaaaaa") === "2026-06-01T10:05:00.000Z", "nach der Drossel wird fortgeschrieben");
}

if (failed) { console.error(`\n${failed} FAIL`); process.exit(1); }
console.log("\nAlle Geräte-Steckbrief-Prüfungen grün.");
