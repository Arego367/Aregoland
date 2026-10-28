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
// 2708: Die Wörter stehen in `deviceProfile.*` in de.json; der Test misst
// deutschen Text (seit Card 0.30 wird die Sprache nachgeladen).
const { default: i18n } = await import("../src/i18n/i18n.ts");
await i18n.changeLanguage("de");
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

  // 2943: die Beglaubigung des Absender-Geräts über seinen Konto-Schlüssel —
  // erst mit ihr gilt der beim Koppeln gemerkte Konto-Schlüssel als gebunden.
  store.set("aregoland_identity", JSON.stringify({ deviceId: senderId, publicKeyJwk: aPub, privateKeyJwk: aPriv, keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z" }));
  store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: acctPub, privateKeyJwk: acctPriv, createdAt: "2026-01-01T00:00:00.000Z" }));
  const { ensureAccountKeyCert: certFor } = await import("../src/app/lib/account-key-cert.ts");
  const senderCert = await certFor({ allowTouch: false });
  ok(!!senderCert, "Vorbedingung: Beglaubigung des Absender-Geräts erstellt");
  store.clear();

  // Empfänger: eigenes Konto, Absender ist ein normaler Kontakt (kein Verwalter).
  store.set("aregoland_identity", JSON.stringify({ deviceId: "receiver0000000000000000", keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z" }));

  const base = { _t: "device_roster", senderDeviceId: senderId, devices, updatedAt, signature, accountKeyJwk: acctPub, accountSignature };

  // 2943: Steckbriefe trägt der Konto-Schlüssel nur, wenn er der an diesen
  // Kontakt GEBUNDENE ist (beim Koppeln gemerkt) — ohne Bindung bleibt der Name weg.
  store.delete("aregoland_contacts");
  ok(await handleIncomingDeviceRoster(senderId, { ...base, profileSignature }), "ohne gebundenen Konto-Schlüssel: Liste trotzdem angenommen");
  ok(getContactDevices(senderId)[0]?.name === undefined, "ohne gebundenen Konto-Schlüssel: kein Steckbrief (mitgelieferter Schlüssel beweist nichts)");
  store.delete("aregoland_contact_device_rosters");
  store.set("aregoland_contacts", JSON.stringify([
    { deviceId: senderId, displayName: "Emma", publicKeyJwk: aPub, accountKeyJwk: acctPub, accountKeyCert: senderCert, addedAt: "2026-01-01T00:00:00.000Z" },
  ]));

  // 3977: ein gewöhnlicher Kontakt legt die Steckbriefe nicht ab — er zeigt
  // die Geräte eines anderen nirgends an (DSGVO Art. 5 Abs. 1 lit. c).
  ok(await handleIncomingDeviceRoster(senderId, { ...base, profileSignature }), "gültige Liste → angenommen");
  ok(getContactDevices(senderId)[0]?.name === undefined, "gewöhnlicher Kontakt: der Name wird nicht abgelegt (3977)");
  ok(getContactDevices(senderId)[0]?.appVersion === undefined, "gewöhnlicher Kontakt: die App-Version auch nicht (3977)");
  ok(getContactDevices(senderId)[0]?.deviceId === senderId, "gewöhnlicher Kontakt: das Gerät selbst steht in der Liste");

  // Familien-Linie: der Absender ist mein verknüpftes Kind.
  store.delete("aregoland_contact_device_rosters");
  store.set("aregoland_linked_children", JSON.stringify([{ childId: senderId, displayName: "Emma" }]));
  ok(await handleIncomingDeviceRoster(senderId, { ...base, profileSignature }), "Kind: gültige Liste → angenommen");
  ok(getContactDevices(senderId)[0]?.name === "Emmas Handy", "gültige Steckbrief-Signatur → Name kommt an (Familien-Linie)");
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

// ── 9. Umbenennen im eigenen Konto (Schritt C, Besitzer-Seite) ───────────────
{
  store.clear();
  const selfPair = await generateIdentityKeyPair();
  const { publicKeyJwk: selfPub, privateKeyJwk: selfPriv } = await exportKeyPairAsJWK(selfPair);
  const selfId = await deriveDeviceIdFromJwk(selfPub);
  const otherPair = await generateIdentityKeyPair();
  const { publicKeyJwk: otherPub } = await exportKeyPairAsJWK(otherPair);
  const otherId = await deriveDeviceIdFromJwk(otherPub);

  store.set("aregoland_identity", JSON.stringify({ deviceId: selfId, publicKeyJwk: selfPub, privateKeyJwk: selfPriv, keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z" }));
  store.set("aregoland_account_devices", JSON.stringify({
    [selfId]: { deviceId: selfId, publicKeyJwk: selfPub, isMain: true, updatedAt: "2026-03-01T00:00:00.000Z",
                name: "Windows-PC", kind: "windows", shell: "app", appVersion: "1.0.0", profileAt: "2026-03-01T00:00:00.000Z" },
    [otherId]: { deviceId: otherId, publicKeyJwk: otherPub, isMain: false, updatedAt: "2026-03-01T00:00:00.000Z",
                 name: "Android-Handy", kind: "android", shell: "app", appVersion: "1.0.0", profileAt: "2026-03-01T00:00:00.000Z" },
  }));
  store.set("aregoland_own_device_profile", JSON.stringify({ name: "Windows-PC", kind: "windows", shell: "app", appVersion: "1.0.0", profileAt: "2026-03-01T00:00:00.000Z" }));

  const { renameAccountDevice, getAccountRoster, getOwnDeviceProfile } =
    await import("../src/app/lib/account-devices.ts");

  ok(renameAccountDevice(otherId, "Emmas Handy"), "anderes eigenes Gerät umbenennen → angenommen");
  const other = getAccountRoster().find((d) => d.deviceId === otherId);
  ok(other.name === "Emmas Handy", "der neue Name steht in der Liste");
  ok(other.updatedAt === "2026-03-01T00:00:00.000Z", "Umbenennen rührt den KERN-Stempel nicht an");
  ok(other.kind === "android" && other.appVersion === "1.0.0", "Art und Version bleiben die des Geräts");
  ok(Date.parse(other.profileAt) > Date.parse("2026-03-01T00:00:00.000Z"), "Steckbrief-Stempel wurde angehoben");

  ok(renameAccountDevice(selfId, "Papas PC"), "eigenes Gerät umbenennen → angenommen");
  ok(getOwnDeviceProfile().name === "Papas PC",
     "der eigene Steckbrief zieht mit (sonst schriebe ensureSelf den alten Namen zurück)");
  ok(!renameAccountDevice(otherId, "   "), "leerer Name wird abgelehnt");
  ok(!renameAccountDevice("gibtesnicht000000000000", "X"), "unbekanntes Gerät wird abgelehnt");
}

// ── 10. Verwalter benennt ein Kind-Gerät um (Schritt C, Verwalter-Seite) ─────
{
  const { setPeerDeviceName, getPeerDeviceName, dropPeerDeviceNameIfOlder } =
    await import("../src/app/lib/peer-device-names.ts");

  store.clear();
  ok(!!setPeerDeviceName("kind00000000000000000000", "Emmas Handy"), "Verwalter vergibt einen Namen");
  ok(getPeerDeviceName("kind00000000000000000000").name === "Emmas Handy", "der Name ist gemerkt");
  ok(!setPeerDeviceName("kind00000000000000000000", "  "), "leerer Name wird abgelehnt");

  // Ping-Pong-Schutz: benennt der Besitzer sein Gerät NEUER, gebe ich meinen auf.
  ok(!dropPeerDeviceNameIfOlder("kind00000000000000000000", "2020-01-01T00:00:00.000Z"),
     "älterer Stand des Besitzers ändert nichts");
  ok(!!getPeerDeviceName("kind00000000000000000000"), "mein Name gilt weiter");
  ok(dropPeerDeviceNameIfOlder("kind00000000000000000000", "2099-01-01T00:00:00.000Z"),
     "neuerer Stand des Besitzers → mein Name fällt weg");
  ok(!getPeerDeviceName("kind00000000000000000000"),
     "sonst überschriebe mein alter Name seinen neuen bei jedem Verbinden");
}

// ── 11. Der Weg zum Kind: peerProfiles auf der Geräte-Liste ──────────────────
{
  const { setPeerDeviceName } = await import("../src/app/lib/peer-device-names.ts");
  const { buildMyDeviceRosterMessage } = await import("../src/app/lib/device-roster-share.ts");
  const { getAccountRoster } = await import("../src/app/lib/account-devices.ts");

  // Verwalter mit einem eigenen Gerät + Konto-Schlüssel.
  store.clear();
  const gPair = await generateIdentityKeyPair();
  const { publicKeyJwk: gPub, privateKeyJwk: gPriv } = await exportKeyPairAsJWK(gPair);
  const guardianId = await deriveDeviceIdFromJwk(gPub);
  const acct = await generateIdentityKeyPair();
  const { publicKeyJwk: acctPub, privateKeyJwk: acctPriv } = await exportKeyPairAsJWK(acct);
  store.set("aregoland_identity", JSON.stringify({ deviceId: guardianId, publicKeyJwk: gPub, privateKeyJwk: gPriv, keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z" }));
  store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: acctPub, privateKeyJwk: acctPriv, createdAt: "2026-01-01T00:00:00.000Z" }));
  store.set("aregoland_account_devices", JSON.stringify({
    [guardianId]: { deviceId: guardianId, publicKeyJwk: gPub, isMain: true, updatedAt: "2026-03-01T00:00:00.000Z" },
  }));
  ok(getAccountRoster().length === 1, "Verwalter hat ein Gerät in der Liste");

  // Zwei Kontakte, jeder mit einem geteilten Gerät.
  const kindDeviceId = "kind00000000000000000000";
  const fremdDeviceId = "fremd0000000000000000000";
  store.set("aregoland_contact_device_rosters", JSON.stringify({
    [kindDeviceId]: { devices: [{ deviceId: kindDeviceId, publicKeyJwk: {}, isMain: true, updatedAt: "2026-03-01T00:00:00.000Z" }], updatedAt: "2026-03-01T00:00:00.000Z" },
    [fremdDeviceId]: { devices: [{ deviceId: fremdDeviceId, publicKeyJwk: {}, isMain: true, updatedAt: "2026-03-01T00:00:00.000Z" }], updatedAt: "2026-03-01T00:00:00.000Z" },
  }));
  setPeerDeviceName(kindDeviceId, "Emmas Handy");

  const toKind = await buildMyDeviceRosterMessage(kindDeviceId);
  ok(toKind.peerProfiles?.length === 1 && toKind.peerProfiles[0].name === "Emmas Handy",
     "die Nachricht ans Kind trägt den vergebenen Namen");
  ok(!!toKind.peerProfileSignature, "und ist eigens signiert");

  const toFremd = await buildMyDeviceRosterMessage(fremdDeviceId);
  ok(!toFremd.peerProfiles,
     "ein anderer Kontakt erfährt NICHT, welchen Namen ich dem Kind-Gerät gegeben habe");

  // 1584 (F1): Die Zeile oben kann nie rot werden — dort trägt jede Liste nur
  // ihr eigenes Gerät, der Fremde kommt an den Namen gar nicht heran. Der Weg,
  // auf dem er es 1561 tat: er schreibt die Kennung des Kind-Geräts roh, ohne
  // jede Beglaubigung, in SEINE geteilte Liste. Genau das stellt dieser Fall
  // her — und nur der belegte Teil einer Liste darf den Namen öffnen.
  store.set("aregoland_contact_device_rosters", JSON.stringify({
    [kindDeviceId]: { devices: [{ deviceId: kindDeviceId, publicKeyJwk: {}, isMain: true, updatedAt: "2026-03-01T00:00:00.000Z" }], updatedAt: "2026-03-01T00:00:00.000Z" },
    [fremdDeviceId]: { devices: [
      { deviceId: fremdDeviceId, publicKeyJwk: {}, isMain: true, updatedAt: "2026-03-01T00:00:00.000Z" },
      { deviceId: kindDeviceId, publicKeyJwk: {}, isMain: false, updatedAt: "2026-03-01T00:00:00.000Z" },
    ], updatedAt: "2026-03-01T00:00:00.000Z" },
  }));
  const toClaimer = await buildMyDeviceRosterMessage(fremdDeviceId);
  ok(!toClaimer.peerProfiles,
     "ein Kontakt, der das Kind-Gerät unbelegt in seine Liste schreibt, erfährt den Namen trotzdem NICHT");

  const toNobody = await buildMyDeviceRosterMessage();
  ok(!toNobody.peerProfiles, "ohne Empfänger geht der Abschnitt gar nicht erst mit");
}

// ── 12. Empfang beim Kind: nur der Verwalter darf mein Gerät benennen ────────
{
  const { handleIncomingDeviceRoster } = await import("../src/app/lib/device-roster-share.ts");
  const { getAccountRoster } = await import("../src/app/lib/account-devices.ts");

  // Verwalter-Seite: Identität + Konto-Schlüssel, um sauber zu signieren.
  const gPair = await generateIdentityKeyPair();
  const { publicKeyJwk: gPub, privateKeyJwk: gPriv } = await exportKeyPairAsJWK(gPair);
  const guardianId = await deriveDeviceIdFromJwk(gPub);
  const acct = await generateIdentityKeyPair();
  const { publicKeyJwk: acctPub, privateKeyJwk: acctPriv } = await exportKeyPairAsJWK(acct);

  // Kind-Seite: eigene Identität + eigenes Gerät in der Konto-Liste.
  const cPair = await generateIdentityKeyPair();
  const { publicKeyJwk: cPub, privateKeyJwk: cPriv } = await exportKeyPairAsJWK(cPair);
  const childId = await deriveDeviceIdFromJwk(cPub);

  const canonicalPeerProfiles = (rows) => JSON.stringify({
    peerProfiles: [...rows]
      .map((r) => ({ deviceId: r.deviceId, name: r.name, profileAt: r.profileAt }))
      .sort((a, b) => (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0)),
  });
  const canonicalRoster = (devices, updatedAt) => JSON.stringify({
    devices: [...devices]
      .map((d) => ({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: d.isMain === true }))
      .sort((a, b) => (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0)),
    updatedAt,
  });

  const gDevices = [{ deviceId: guardianId, publicKeyJwk: gPub, isMain: true, updatedAt: "2026-03-01T00:00:00.000Z" }];
  const rows = [{ deviceId: childId, name: "Emmas Handy", profileAt: "2026-05-01T00:00:00.000Z" }];

  // 834o: Auf der VERWALTER-Linie nimmt das Kind eine Geräte-Liste nur mit
  // gültiger Beglaubigungs-Kette an. Ohne echtes Zertifikat würde die ganze
  // Nachricht schon vorher abgeprallt — die Prüfungen unten liefen dann ins
  // Leere und wären falsch-grün. Also einmal auf Verwalter-Seite erzeugen.
  store.clear();
  store.set("aregoland_identity", JSON.stringify({ deviceId: guardianId, publicKeyJwk: gPub, privateKeyJwk: gPriv, keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z" }));
  store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: acctPub, privateKeyJwk: acctPriv, createdAt: "2026-01-01T00:00:00.000Z" }));
  const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
  const accountKeyCert = await ensureAccountKeyCert({ allowTouch: false });
  ok(!!accountKeyCert, "Verwalter-Beglaubigung erstellt (sonst wären die Prüfungen unten falsch-grün)");

  const buildMsg = async (updatedAt) => ({
    _t: "device_roster", senderDeviceId: guardianId, devices: gDevices, updatedAt,
    signature: await signData({ keyType: "jwk", privateKeyJwk: gPriv }, canonicalRoster(gDevices, updatedAt)),
    accountKeyJwk: acctPub,
    accountSignature: await signData({ keyType: "jwk", privateKeyJwk: acctPriv }, canonicalRoster(gDevices, updatedAt)),
    accountKeyCert,
    peerProfiles: rows,
    peerProfileSignature: await signData({ keyType: "jwk", privateKeyJwk: acctPriv }, canonicalPeerProfiles(rows)),
  });

  const seedChild = (guardians) => {
    store.clear();
    store.set("aregoland_identity", JSON.stringify({
      deviceId: childId, publicKeyJwk: cPub, privateKeyJwk: cPriv, keyType: "jwk",
      createdAt: "2026-01-01T00:00:00.000Z", is_child: true, guardians,
    }));
    store.set("aregoland_account_devices", JSON.stringify({
      [childId]: { deviceId: childId, publicKeyJwk: cPub, isMain: true, updatedAt: "2026-03-01T00:00:00.000Z",
                   name: "Android-Handy", kind: "android", shell: "app", appVersion: "1.0.0", profileAt: "2026-03-01T00:00:00.000Z" },
    }));
  };
  const childName = () => getAccountRoster().find((d) => d.deviceId === childId)?.name;

  // (a) Absender ist NICHT mein Verwalter → Name wird nicht übernommen.
  seedChild([]);
  await handleIncomingDeviceRoster(guardianId, await buildMsg("2026-05-02T00:00:00.000Z"));
  ok(childName() === "Android-Handy", "ein normaler Kontakt darf meine Geräte NICHT benennen");

  // (b) Verwalter mit gültiger Signatur → Name kommt an.
  seedChild([guardianId]);
  await handleIncomingDeviceRoster(guardianId, await buildMsg("2026-05-02T00:00:00.000Z"));
  ok(childName() === "Emmas Handy", "mein Verwalter darf mein Gerät benennen");

  // (c) Verwalter, aber verfälschter Name (Signatur passt nicht mehr) → abgelehnt.
  seedChild([guardianId]);
  const tampered = await buildMsg("2026-05-02T00:00:00.000Z");
  tampered.peerProfiles = [{ ...rows[0], name: "Papas PC" }];
  await handleIncomingDeviceRoster(guardianId, tampered);
  ok(childName() === "Android-Handy", "unterwegs verfälschter Name wird nicht übernommen");

  // (d) Verwalter, aber der Eintrag zielt auf ein FREMDES Gerät → nichts passiert.
  seedChild([guardianId]);
  const foreignRows = [{ deviceId: "fremd0000000000000000000", name: "Gehackt", profileAt: "2026-05-01T00:00:00.000Z" }];
  const foreign = await buildMsg("2026-05-02T00:00:00.000Z");
  foreign.peerProfiles = foreignRows;
  foreign.peerProfileSignature = await signData({ keyType: "jwk", privateKeyJwk: acctPriv }, canonicalPeerProfiles(foreignRows));
  await handleIncomingDeviceRoster(guardianId, foreign);
  ok(childName() === "Android-Handy", "ein Eintrag für ein fremdes Gerät läuft ins Leere");

  // (e) Älterer Stempel als mein eigener Stand → gewinnt nicht.
  seedChild([guardianId]);
  const oldRows = [{ deviceId: childId, name: "Uralt", profileAt: "2020-01-01T00:00:00.000Z" }];
  const old = await buildMsg("2026-05-02T00:00:00.000Z");
  old.peerProfiles = oldRows;
  old.peerProfileSignature = await signData({ keyType: "jwk", privateKeyJwk: acctPriv }, canonicalPeerProfiles(oldRows));
  await handleIncomingDeviceRoster(guardianId, old);
  ok(childName() === "Android-Handy", "älterer Stempel setzt sich nicht durch (neuester gewinnt)");
}

// ── 13. Was in den Geräte-Listen steht (Schritt B) ──────────────────────────
// Genau Aras' Fall: ein Kind auf ZWEI Geräten. Vorher stand in beiden Zeilen
// derselbe Text (die AL-ID der Person). Geprüft wird der Datenstand, den die
// Listen anzeigen — Name, Art, App-Version, „zuletzt gesehen".
{
  const { buildDeviceCards, getDeviceProfile } = await import("../src/app/lib/device-directory.ts");
  const { setPeerDeviceName } = await import("../src/app/lib/peer-device-names.ts");

  const { buildMyDeviceRosterMessage, handleIncomingDeviceRoster: empfangeListe } = await import("../src/app/lib/device-roster-share.ts");
  const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
  const { clearProvenAttestations } = await import("../src/app/lib/contact-device-rosters.ts");
  const neuesGeraet = async () => {
    const p = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    return { ...p, deviceId: await deriveDeviceIdFromJwk(p.publicKeyJwk) };
  };
  const handy = await neuesGeraet();
  const pc = await neuesGeraet();
  const nochNix = await neuesGeraet();
  const handyId = handy.deviceId;
  const pcId = pc.deviceId;
  const nochNixId = nochNix.deviceId;
  const kindKonto = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const alsKindGeraet = (d, extra = {}) => store.set("aregoland_identity", JSON.stringify({
    deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, privateKeyJwk: d.privateKeyJwk,
    keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z", ...extra,
  }));

  // 2943: Steckbriefe fremder Geräte zeigt die Liste nur, wenn die geteilte
  // Liste sie BELEGT (Konto-Beglaubigung je Gerät) und der Konto-Schlüssel an
  // den Kontakt gebunden ist. Darum baut das Kind seine Liste über den ECHTEN
  // Sende-Weg — drei Geräte, zwei mit Steckbrief, eines ohne.
  store.clear();
  clearProvenAttestations();
  store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: kindKonto.publicKeyJwk, privateKeyJwk: kindKonto.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
  const kindCerts = {};
  for (const d of [pc, nochNix, handy]) {
    alsKindGeraet(d);
    store.delete("aregoland_account_key_cert");
    kindCerts[d.deviceId] = await ensureAccountKeyCert({ allowTouch: false });
  }
  alsKindGeraet(handy, { isMainDevice: true, guardians: ["verwalter00000000000000"] });
  store.set("aregoland_account_devices", JSON.stringify({
    [handyId]: { deviceId: handyId, publicKeyJwk: handy.publicKeyJwk, isMain: true, updatedAt: "2026-05-01T00:00:00.000Z", accountKeyCert: kindCerts[handyId],
                 name: "Android-Handy", kind: "android", shell: "app", appVersion: "0.0.41 (73)", profileAt: "2026-05-01T00:00:00.000Z" },
    [pcId]: { deviceId: pcId, publicKeyJwk: pc.publicKeyJwk, isMain: false, updatedAt: "2026-05-01T00:00:00.000Z", accountKeyCert: kindCerts[pcId],
              name: "Windows-PC", kind: "windows", shell: "browser", appVersion: "0.0.41", profileAt: "2026-05-01T00:00:00.000Z" },
    [nochNixId]: { deviceId: nochNixId, publicKeyJwk: nochNix.publicKeyJwk, isMain: false, updatedAt: "2026-05-01T00:00:00.000Z", accountKeyCert: kindCerts[nochNixId] },
  }));
  store.set("aregoland_own_device_profile", JSON.stringify({ name: "Android-Handy", kind: "android", shell: "app", appVersion: "0.0.41 (73)", profileAt: "2026-05-01T00:00:00.000Z" }));
  store.set("aregoland_account_devices_share_at", "2026-05-01T00:00:00.000Z");
  store.delete("aregoland_account_devices_share_sig");
  const kindListe = await buildMyDeviceRosterMessage("verwalter00000000000000");
  ok(!!kindListe?.rosterAttestation, "Vorbedingung: die Liste des Kindes trägt ihren Geräte-Beweis");
  // 3977: an einen gewöhnlichen Kontakt geht dieselbe Liste ohne Steckbriefe —
  // Kennung, Schlüssel und Beweis bleiben, die Unterschriften decken sie nicht.
  const anFremde = await buildMyDeviceRosterMessage("fremd0000000000000000000");
  ok(anFremde.devices.length === 3 && anFremde.devices.every((d) => d.publicKeyJwk && d.deviceId), "an Fremde: alle Geräte mit Schlüssel");
  ok(anFremde.devices.every((d) => !("name" in d) && !("kind" in d) && !("shell" in d) && !("appVersion" in d) && !("profileAt" in d)),
     "an Fremde: kein Name, keine Art, keine App-Version (3977)");
  ok(!anFremde.profileSignature, "an Fremde: keine Steckbrief-Unterschrift");
  ok(!!anFremde.signature && anFremde.signature === kindListe.signature && !!anFremde.rosterAttestation,
     "an Fremde: dieselbe Listen-Unterschrift, der Beweis geht mit");
  ok(kindListe.devices.some((d) => d.name === "Windows-PC"), "an den Verwalter: die Steckbriefe gehen mit");

  // Verwalter-Seite: das Kind ist Kontakt mit gebundenem Konto-Schlüssel.
  store.clear();
  store.set("aregoland_identity", JSON.stringify({ deviceId: "verwalter00000000000000", keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z" }));
  store.set("aregoland_linked_children", JSON.stringify([{ childId: handyId, displayName: "Emma" }]));
  store.set("aregoland_contacts", JSON.stringify([
    { deviceId: handyId, displayName: "Emma", publicKeyJwk: handy.publicKeyJwk, accountKeyJwk: kindKonto.publicKeyJwk, accountKeyCert: kindCerts[handyId], addedAt: "2026-01-01T00:00:00.000Z" },
  ]));
  ok(await empfangeListe(handyId, kindListe), "die geteilte Liste des Kindes kommt an");
  markDeviceSeen(handyId, new Date(Date.now() - 7_200_000).toISOString()); // vor 2 Stunden

  const cards = buildDeviceCards([handyId, pcId, nochNixId]);
  const byId = new Map(cards.map((c) => [c.deviceId, c]));

  ok(byId.get(handyId).label === "Android-Handy", "Name statt AL-ID");
  ok(byId.get(handyId).art === "Android-Handy (App)", "Art als WORT (nicht nur ein Symbol)");
  ok(byId.get(handyId).kind === "android", "Art als Wert — daraus wählt die Liste ihr Symbol");
  ok(byId.get(handyId).appVersion === "0.0.41 (73)", "App-Version des Geräts");
  ok(!!byId.get(handyId).lastSeenAt, "zuletzt gesehen steht aus dem eigenen Merkbuch bereit");

  ok(byId.get(pcId).art === "Windows-PC (Browser)", "derselbe Mensch am PC ist als PC erkennbar");
  ok(byId.get(pcId).lastSeenAt === null, "nie live gesehen → kein erfundener Zeitpunkt");

  ok(byId.get(nochNixId).label.startsWith("Gerät "), "Gerät ohne Steckbrief bekommt die neutrale Bezeichnung");
  ok(byId.get(nochNixId).hasProfile === false, "und ist als „noch kein Steckbrief“ erkennbar");
  ok(byId.get(nochNixId).art === null, "ohne Steckbrief keine geratene Art");

  const texts = cards.map((c) => c.label);
  ok(new Set(texts).size === texts.length, "DREI Zeilen, DREI verschiedene Texte (der Befund aus 941)");
  ok(!texts.some((x) => [handyId, pcId, nochNixId].some((id) => x.includes(id.slice(0, 8)))),
     "in keiner Zeile steht die rohe Geräte-ID");

  // 2943 Gegenprobe: ein von außen in den Speicher geschriebener, unbelegter
  // Eintrag gibt einem fremden Gerät keinen Namen.
  const roh = JSON.parse(store.get("aregoland_contact_device_rosters"));
  roh["fremd0000000000000000000"] = { updatedAt: "2026-05-01T00:00:00.000Z", devices: [
    { deviceId: "fremd0000000000000000000", publicKeyJwk: {}, isMain: true, updatedAt: "2026-05-01T00:00:00.000Z" },
    { deviceId: "unbelegt0000000000000000", publicKeyJwk: {}, isMain: false, updatedAt: "2026-05-01T00:00:00.000Z",
      name: "Untergeschoben", kind: "windows", shell: "app", profileAt: "2026-06-01T00:00:00.000Z" },
  ] };
  store.set("aregoland_contact_device_rosters", JSON.stringify(roh));
  ok(getDeviceProfile("unbelegt0000000000000000") === null, "unbelegter Listen-Eintrag gibt keinem Gerät einen Namen");

  // Der Verwalter benennt um → seine Anzeige folgt sofort, Art/Version bleiben.
  setPeerDeviceName(pcId, "Emmas Schul-PC");
  ok(getDeviceProfile(pcId).name === "Emmas Schul-PC", "eigener Name überlagert den Vorschlag");
  ok(getDeviceProfile(pcId).kind === "windows", "Art bleibt die des Geräts — die kennt nur es selbst");
  ok(buildDeviceCards([handyId, pcId, nochNixId]).find((c) => c.deviceId === pcId).label === "Emmas Schul-PC",
     "die Liste zeigt den neuen Namen");
}

// ── 14. Start: alte Steckbriefe gewöhnlicher Kontakte fallen weg (3977) ──────
{
  const { dropStrangerRosterProfiles } = await import("../src/app/lib/device-roster-share.ts");
  const eintrag = (id) => ({ deviceId: id, publicKeyJwk: { kty: "EC" }, isMain: true, updatedAt: "2026-05-01T00:00:00.000Z",
    name: "Annas Handy", kind: "android", shell: "app", appVersion: "0.0.70", profileAt: "2026-05-01T00:00:00.000Z" });
  const fremd = "fremd0000000000000000000";
  const kind = "kind00000000000000000000";
  const unbekannt = "unbekannt000000000000000";
  store.clear();
  store.set("aregoland_identity", JSON.stringify({ deviceId: "verwalter00000000000000", keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z" }));
  store.set("aregoland_linked_children", JSON.stringify([{ childId: kind, displayName: "Emma" }]));
  store.set("aregoland_contacts", JSON.stringify([
    { deviceId: fremd, displayName: "Anna", addedAt: "2026-01-01T00:00:00.000Z" },
    { deviceId: kind, displayName: "Emma", addedAt: "2026-01-01T00:00:00.000Z" },
  ]));
  store.set("aregoland_contact_device_rosters", JSON.stringify({
    [fremd]: { devices: [eintrag(fremd)], updatedAt: "2026-05-01T00:00:00.000Z" },
    [kind]: { devices: [eintrag(kind)], updatedAt: "2026-05-01T00:00:00.000Z" },
    [unbekannt]: { devices: [eintrag(unbekannt)], updatedAt: "2026-05-01T00:00:00.000Z" },
  }));
  ok(dropStrangerRosterProfiles() === true, "Start: es fällt etwas weg");
  ok(getContactDevices(fremd)[0]?.name === undefined && getContactDevices(fremd)[0]?.appVersion === undefined,
     "gewöhnlicher Kontakt: Name und App-Version gelöscht");
  ok(getContactDevices(fremd)[0]?.deviceId === fremd, "gewöhnlicher Kontakt: das Gerät bleibt");
  ok(getContactDevices(kind)[0]?.name === "Annas Handy", "mein Kind: Steckbrief bleibt");
  ok(getContactDevices(unbekannt)[0]?.name === "Annas Handy", "nicht in der Kontaktliste: nichts angefasst");
  ok(dropStrangerRosterProfiles() === false, "zweiter Start: nichts mehr zu tun");
}

if (failed) { console.error(`\n${failed} FAIL`); process.exit(1); }
console.log("\nAlle Geräte-Steckbrief-Prüfungen grün.");
