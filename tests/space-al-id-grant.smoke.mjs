// Aufgabe 1107 — die vom Gründer beglaubigte AL-H-ID eines Hauses.
//
// Seit 1101c hat jedes Haus seine Kennung, aber sie lag nur auf dem Gerät des
// GRÜNDERS. Wer ein Haus bei uns melden will, muss es benennen können — also
// muss die Kennung zu jedem Mitglied kommen, auch bei einem Haus, das nicht in
// der Suche steht. Sie einfach im Sync mitzuschicken ginge nicht: unsigniert
// könnte jedes Mitglied allen anderen eine fremde Haus-Kennung unterschieben.
//
// Der Test fährt den ECHTEN Modul-Code und sichert ab:
//   • Kanonische Form: eigenes Präfix (kein Umdeuten einer Unterschrift aus
//     einem der anderen Verfahren derselben Kette), jede Änderung → andere Bytes.
//   • Nachweis: der Gründer unterschreibt, der Empfänger prüft. Fremder
//     Unterzeichner (AUCH einer mit gültiger Rollen-Vollmacht — es gibt hier
//     bewusst KEINEN Vollmacht-Pfad), fremdes Haus, verbogene Kennung,
//     verbogener Zeitpunkt, abgeschriebene Unterschrift, unbekannter Gründer,
//     Stempel aus der Zukunft → alles fail-closed ab.
//   • Form der Kennung: nur echte AL-IDs (`AL-…`/`AL-H-…`) werden unterschrieben
//     und angenommen — sonst schöbe ein Absender beliebige Zeichenketten in den
//     Speicher jedes Mitglieds.
//   • ZWANGSTAUSCH (2.1.19): der neuere Nachweis sticht den älteren, und der
//     alte holt die getauschte Nummer NICHT per Replay zurück. Dazu der monotone
//     Stempel — eine zurückgestellte Uhr des Gründers darf den Tausch nicht
//     aussperren.
//   • Anzeige fail-closed: ohne gültigen Nachweis zeigt ein Mitglied gar keine
//     Kennung, nie einen Wert aus dem unsignierten Sync.
//   • Transport: der Sync trägt den NACHWEIS und kein blankes `alId`-Feld —
//     das Fehlen am echten Payload an ein Mitglied gemessen (1584), damit jede
//     Schreibweise eines Aufweichens auffällt, nicht nur eine.
//   • HÖCHSTALTER (2943bp „E LOW 13", Test 3041j / Review 3040 T4): ein
//     EINGEHENDER Nachweis älter als SPACE_AL_ID_GRANT_MAX_AGE_MS (180 Tage)
//     wird abgelehnt (179 Tage → an, 181 → ab); ein schon GESPEICHERTER bleibt
//     auch jenseits davon stehen und wird weiter gelesen; der Gründer
//     unterschreibt neu ab SPACE_AL_ID_GRANT_RENEW_AFTER_MS (90 Tage):
//     spaceAlIdGrantIsCurrent bei 89 Tagen → aktuell, 91 → nicht, ohne
//     issued_at → nicht.
//
// Läuft als:  npx tsx tests/space-al-id-grant.smoke.mjs

// ── Browser-Globals + localStorage-Shim (vor den Imports) ────────────────────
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
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

import { readFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const src = (rel) => readFileSync(path.join(root, rel), "utf8");

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createRoleDelegation, verifyRoleDelegation } = await import("../src/app/lib/space-role-signature.ts");
const { spaceDeathCanonical } = await import("../src/app/lib/space-death.ts");
const {
  spaceAlIdCanonical, createSpaceAlIdGrant, verifySpaceAlIdGrant,
  spaceAlIdGrantIsCurrent, spaceAlIdForDisplay, resolveIncomingSpaceAlIdGrant,
  normalizeSpaceAlId, FUTURE_TOLERANCE_MS,
  SPACE_AL_ID_GRANT_MAX_AGE_MS, SPACE_AL_ID_GRANT_RENEW_AFTER_MS,
} = await import("../src/app/lib/space-al-id-grant.ts");

let failed = 0;
function ok(cond, msg) { if (cond) { console.log(`✓ ${msg}`); } else { failed++; console.error(`✗ ${msg}`); } }

// ── Identitäten: Gründer, Bevollmächtigter, Angreifer, Mitglied ──────────────
async function makeIdentity() {
  const idPair = await generateIdentityKeyPair();
  const { publicKeyJwk: idPub, privateKeyJwk: idPriv } = await exportKeyPairAsJWK(idPair);
  const deviceId = await deriveDeviceIdFromJwk(idPub); // self-zertifizierend
  const acctPair = await generateIdentityKeyPair();
  const { publicKeyJwk: acctPub, privateKeyJwk: acctPriv } = await exportKeyPairAsJWK(acctPair);
  return { deviceId, idPub, idPriv, acctPub, acctPriv };
}

async function signAs(id) {
  store.set("aregoland_identity", JSON.stringify({
    deviceId: id.deviceId, publicKeyJwk: id.idPub, privateKeyJwk: id.idPriv, keyType: "jwk",
    displayName: "T", createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.set("aregoland_account_key", JSON.stringify({
    publicKeyJwk: id.acctPub, privateKeyJwk: id.acctPriv, createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.delete("aregoland_account_key_cert");
  const cert = await ensureAccountKeyCert({ allowTouch: false }); // Software → touch-frei
  if (!cert) throw new Error("cert-setup-failed");
}

const founder = await makeIdentity();
const newFounder = await makeIdentity();
const delegate = await makeIdentity();
const attacker = await makeIdentity();
const member = await makeIdentity();
const SPACE = "space-1107";
const OTHER_SPACE = "space-fremd";
const AL_ID = "AL-H-10042";
const AL_ID_NEU = "AL-H-10777";   // nach dem Zwangstausch
const T0 = Date.parse("2026-08-12T12:00:00.000Z");

// ── 1) Kanonische Form ───────────────────────────────────────────────────────
console.log("\n── Kanonische Form ──");
const base = { space_id: SPACE, founder_id: founder.deviceId, issued_at: T0, al_id: AL_ID };
ok(spaceAlIdCanonical(base) === spaceAlIdCanonical({ ...base }),
  "gleiche Aussage → gleiche Bytes");
ok(spaceAlIdCanonical(base) !== spaceAlIdCanonical({ ...base, al_id: AL_ID_NEU }),
  "andere Kennung → andere Bytes");
ok(spaceAlIdCanonical(base) !== spaceAlIdCanonical({ ...base, issued_at: T0 + 1 }),
  "anderer Zeitpunkt → andere Bytes");
ok(spaceAlIdCanonical(base) !== spaceAlIdCanonical({ ...base, space_id: OTHER_SPACE }),
  "anderes Haus → andere Bytes");
ok(spaceAlIdCanonical(base) !== spaceAlIdCanonical({ ...base, founder_id: attacker.deviceId }),
  "anderer Gründer → andere Bytes");
ok(spaceAlIdCanonical(base).startsWith("space-al-id|"),
  "eigenes Präfix — keine Verwechslung mit den anderen Nachweisen derselben Kette");
ok(spaceAlIdCanonical(base) !== spaceDeathCanonical({ space_id: SPACE, founder_id: founder.deviceId, died_at: T0 }),
  "Todesnachricht und Kennungs-Nachweis sind nie derselbe String (Cross-Protocol)");

// ── 2) Form der Kennung ──────────────────────────────────────────────────────
console.log("\n── Form der Kennung ──");
ok(normalizeSpaceAlId(" AL-H-10042 ") === AL_ID, "Leerraum wird getrimmt");
ok(normalizeSpaceAlId("AL-10042") === "AL-10042", "die Personen-Form bleibt zugelassen (eine Prüfung für beide)");
ok(normalizeSpaceAlId("") === null, "leer → keine Kennung");
// 1431g: Was wir von Hand vergeben, trägt jede Vorsilbe oder keine
// (`Aregoland`, `ST-Lisa`). Fiele so eine Kennung hier durch, wäre ihr Träger
// halb unsichtbar — dieselbe stille Lücke wie 1342dx und 1342em.
ok(normalizeSpaceAlId("Aregoland") === "Aregoland", "ohne Präfix → durch (Kennung von Hand, 1431g)");
ok(normalizeSpaceAlId("ST-Lisa") === "ST-Lisa", "fremde Vorsilbe → durch");
ok(normalizeSpaceAlId("1") === "1", "ein einzelnes Zeichen → durch");
ok(normalizeSpaceAlId("AL-H-" + "X".repeat(32)).length === 37, "die längste Form von vor 1431g passt (37)");
ok(normalizeSpaceAlId("AL-H-" + "X".repeat(33)) === null,
  "über 37 Zeichen → ab (ohne Deckel schöbe ein Absender beliebig lange Zeichenketten in den Speicher jedes Mitglieds)");
ok(normalizeSpaceAlId("AL-H-BÖSE|X") === null, "Sonderzeichen → ab");
ok(normalizeSpaceAlId(42) === null, "Zahl statt Zeichenkette → ab");
// 1342dx: Ein Gutschein darf Bindestriche im Kern mitbringen (`AL-ST26-7`).
// Fielen die hier durch, wäre ihr Besitzer halb unsichtbar: sein geteiltes
// Profil käme beim Kontakt ohne Kennung an und sein Haus-Nachweis ließe sich
// nicht mehr beglaubigen — beide hängen an genau dieser einen Prüfung.
ok(normalizeSpaceAlId("AL-ST26-7") === "AL-ST26-7", "Bindestrich im Kern → durch (Gutschein-AL-ID, 1342dx)");
ok(normalizeSpaceAlId("AL-H-ST26-7") === "AL-H-ST26-7", "und bei einer Haus-Kennung genauso");
ok(normalizeSpaceAlId("AL--7") === null, "zwei Bindestriche hintereinander → ab");
ok(normalizeSpaceAlId("AL-7-") === null, "Bindestrich am Ende → ab");
ok(normalizeSpaceAlId("AL-") === null, "Bindestrich ohne Kern → ab");
ok(normalizeSpaceAlId("-AL") === null, "Bindestrich am Anfang → ab");
// Der Deckel bleibt der eigentliche Zweck und zählt die ganze Kennung MIT
// Bindestrichen (seit 1431g die ganze, nicht mehr nur den Kern).
ok(normalizeSpaceAlId("AL-" + "A-".repeat(17) + "A") === null,
  "über 37 Zeichen → ab, auch wenn die Länge aus Bindestrichen kommt");
// 1342em: Und dasselbe für die europäischen Zeichen (`AL-ST26-München`) —
// dieselbe halbe Unsichtbarkeit, wenn sie hier durchfielen.
ok(normalizeSpaceAlId("AL-ST26-München") === "AL-ST26-München",
  "Zeichen im Kern → durch (Gutschein-AL-ID, 1342em)");
ok(normalizeSpaceAlId("AL-H-Škoda") === "AL-H-Škoda", "und bei einer Haus-Kennung genauso");
ok(normalizeSpaceAlId("AL-Straße") === "AL-Straße", "auch ein ß");
// Zusammengesetzt geschrieben: ein zerlegtes `Ü` (`U` + zwei Punkte) muss
// hereinkommen und danach EIN Zeichen sein — sonst käme dieselbe Kennung in zwei
// Schreibweisen im Speicher an und sähe wie zwei verschiedene aus.
ok(normalizeSpaceAlId("AL-M" + "U\u0308" + "NCHEN") === "AL-MÜNCHEN",
  "zerlegtes Ü wird zusammengesetzt");
// Die harte Grenze: nur die lateinische Schrift. Das kyrillische `А` ist vom
// lateinischen nicht zu unterscheiden — käme es durch, sähe eine fremde Kennung
// im Speicher jedes Mitglieds aus wie unsere.
ok(normalizeSpaceAlId("AL-\u0410REGO") === null, "kyrillisches А → ab");
ok(normalizeSpaceAlId("AL-\u0391REGO") === null, "griechisches Α → ab");
ok(normalizeSpaceAlId("AL-\u4E2D\u6587") === null, "chinesisch → ab");
// Der Deckel zählt die Zeichen einzeln, nicht ihre Bytes.
ok(normalizeSpaceAlId("AL-" + "Ü".repeat(34)) === "AL-" + "Ü".repeat(34),
  "37 Zeichen mit Zeichen → durch");
ok(normalizeSpaceAlId("AL-" + "Ü".repeat(35)) === null, "38 → ab");

// ── 3) Gründer-Nachweis ──────────────────────────────────────────────────────
console.log("\n── Nachweis ──");
await signAs(founder);
const grant = await createSpaceAlIdGrant({ spaceId: SPACE, alId: AL_ID, founderId: founder.deviceId, issuedAt: T0 });
ok(!!grant, "der Gründer kann die Kennung beglaubigen");
ok(grant.space_id === SPACE && grant.al_id === AL_ID && grant.founder_id === founder.deviceId && grant.issued_at === T0,
  "der Nachweis trägt Haus, Kennung, Gründer und Zeitpunkt");
ok(await verifySpaceAlIdGrant(grant, { spaceId: SPACE, founderId: founder.deviceId, now: T0 }),
  "echter Nachweis wird angenommen");
ok(!(await verifySpaceAlIdGrant(grant, { spaceId: SPACE, founderId: attacker.deviceId, now: T0 })),
  "gegen einen anderen erwarteten Gründer → ab");
ok(!(await verifySpaceAlIdGrant(grant, { spaceId: OTHER_SPACE, founderId: founder.deviceId, now: T0 })),
  "für ein anderes Haus → ab (kein Umhängen auf ein fremdes Haus)");
ok(!(await verifySpaceAlIdGrant(grant, { spaceId: SPACE, founderId: undefined, now: T0 })),
  "ohne lokal bekannten Gründer → ab (fail-closed)");
ok(!(await verifySpaceAlIdGrant({ ...grant, al_id: AL_ID_NEU }, { spaceId: SPACE, founderId: founder.deviceId, now: T0 })),
  "verbogene Kennung bricht die Unterschrift — der Kern des Ganzen");
ok(!(await verifySpaceAlIdGrant({ ...grant, issued_at: T0 + 5000 }, { spaceId: SPACE, founderId: founder.deviceId, now: T0 + 5000 })),
  "verbogener Zeitpunkt bricht die Unterschrift — ein Nachweis lässt sich nicht neuer machen");
ok(!(await verifySpaceAlIdGrant({ ...grant, account_signature: "" }, { spaceId: SPACE, founderId: founder.deviceId, now: T0 })),
  "ohne Unterschrift → ab");
ok(!(await verifySpaceAlIdGrant(undefined, { spaceId: SPACE, founderId: founder.deviceId, now: T0 })),
  "gar kein Nachweis → ab (unsigniert ist keine Kennung)");
ok(!(await verifySpaceAlIdGrant({ ...grant, issued_at: T0 + FUTURE_TOLERANCE_MS + 1000 }, { spaceId: SPACE, founderId: founder.deviceId, now: T0 })),
  "Stempel weit in der Zukunft → ab (sonst überstimmte er jede spätere echte Beglaubigung)");
{
  // Der Angreifer schreibt die öffentlichen Teile ab und hängt seine eigene
  // Unterschrift dran — die Kette geht dann gegen SEINE Geräte-ID auf.
  await signAs(attacker);
  const forged = await createSpaceAlIdGrant({ spaceId: SPACE, alId: AL_ID, founderId: attacker.deviceId, issuedAt: T0 });
  ok(!(await verifySpaceAlIdGrant({ ...forged, founder_id: founder.deviceId }, { spaceId: SPACE, founderId: founder.deviceId, now: T0 })),
    "abgeschriebener Nachweis mit fremder Unterschrift → ab");
  ok(!(await createSpaceAlIdGrant({ spaceId: SPACE, alId: AL_ID, founderId: founder.deviceId, issuedAt: T0 })),
    "wer nicht der Gründer ist, bekommt gar keinen Nachweis ausgestellt (fail-closed statt wertlosem Papier)");
}
{
  await signAs(founder);
  ok(!(await createSpaceAlIdGrant({ spaceId: SPACE, alId: "kein al-id!", founderId: founder.deviceId, issuedAt: T0 })),
    "eine unbrauchbare Kennung wird gar nicht erst unterschrieben");
}

// ── 4) KEIN Vollmacht-Pfad ───────────────────────────────────────────────────
console.log("\n── Kein Vollmacht-Pfad ──");
await signAs(founder);
const delegation = await createRoleDelegation({
  spaceId: SPACE, delegateDeviceId: delegate.deviceId, allowTouch: false, now: T0,
});
ok(!!delegation && await verifyRoleDelegation(delegation, { spaceId: SPACE, founderId: founder.deviceId }),
  "der Gründer hat dem Bevollmächtigten eine gültige Rollen-Vollmacht ausgestellt");
await signAs(delegate);
const delegateGrant = await createSpaceAlIdGrant({ spaceId: SPACE, alId: AL_ID, founderId: delegate.deviceId, issuedAt: T0 });
ok(!(await verifySpaceAlIdGrant(delegateGrant, { spaceId: SPACE, founderId: founder.deviceId, now: T0 })),
  "der Bevollmächtigte kann die Kennung NICHT beglaubigen — er kennt sie gar nicht, sein Nachweis trüge eine erfundene");

// ── 5) Zwangstausch (2.1.19): der neuere sticht, der alte kommt nicht zurück ─
console.log("\n── Zwangstausch ──");
await signAs(founder);
const grantNeu = await createSpaceAlIdGrant({
  spaceId: SPACE, alId: AL_ID_NEU, founderId: founder.deviceId,
  issuedAt: T0 + 60_000, previousIssuedAt: grant.issued_at,
});
ok(!!grantNeu && grantNeu.issued_at > grant.issued_at, "der Nachweis nach dem Tausch ist echt jünger");
{
  const r = await resolveIncomingSpaceAlIdGrant({
    spaceId: SPACE, founderId: founder.deviceId,
    localGrant: grant, incomingGrant: grantNeu, now: T0 + 60_000,
  });
  ok(r.via === "incoming" && r.alIdGrant?.al_id === AL_ID_NEU, "der neuere Nachweis sticht den älteren");
}
{
  // DER Replay-Fall: der alte, ECHTE Nachweis wird nach dem Tausch erneut
  // eingespielt. Er darf die getauschte Nummer nicht zurückholen.
  const r = await resolveIncomingSpaceAlIdGrant({
    spaceId: SPACE, founderId: founder.deviceId,
    localGrant: grantNeu, incomingGrant: grant, now: T0 + 120_000,
  });
  ok(r.via === "local" && r.alIdGrant?.al_id === AL_ID_NEU,
    "der alte Nachweis holt die getauschte Kennung NICHT per Replay zurück");
}
{
  const r = await resolveIncomingSpaceAlIdGrant({
    spaceId: SPACE, founderId: founder.deviceId,
    localGrant: grantNeu, incomingGrant: grantNeu, now: T0 + 120_000,
  });
  ok(r.via === "local", "derselbe Stempel sagt nichts Neues — der lokale Stand bleibt unangetastet");
}
{
  // Uhr des Gründers zurückgestellt: ohne den monotonen Stempel bekäme der neue
  // Nachweis eine ÄLTERE Zahl und verlöre gegen den alten — der Tausch käme bei
  // keinem Mitglied an.
  const rueck = await createSpaceAlIdGrant({
    spaceId: SPACE, alId: AL_ID_NEU, founderId: founder.deviceId,
    issuedAt: T0 - 90_000, previousIssuedAt: grant.issued_at,
  });
  ok(!!rueck && rueck.issued_at === grant.issued_at + 1,
    "zurückgestellte Uhr: der neue Stempel liegt trotzdem über dem alten (monoton)");
  const r = await resolveIncomingSpaceAlIdGrant({
    spaceId: SPACE, founderId: founder.deviceId,
    localGrant: grant, incomingGrant: rueck, now: T0 + 60_000,
  });
  ok(r.via === "incoming" && r.alIdGrant?.al_id === AL_ID_NEU,
    "…und kommt damit trotzdem durch");
}

// ── 6) Empfangs-Gate ─────────────────────────────────────────────────────────
console.log("\n── Empfangs-Gate ──");
{
  const r = await resolveIncomingSpaceAlIdGrant({
    spaceId: SPACE, founderId: founder.deviceId,
    localGrant: undefined, incomingGrant: grant, now: T0,
  });
  ok(r.via === "incoming" && r.alIdGrant?.al_id === AL_ID, "erster Nachweis kommt an (frisches Mitglied)");
}
{
  const r = await resolveIncomingSpaceAlIdGrant({
    spaceId: SPACE, founderId: founder.deviceId,
    localGrant: undefined, incomingGrant: { ...grant, al_id: AL_ID_NEU }, now: T0,
  });
  ok(r.via === "local" && !r.alIdGrant,
    "verbogener eingehender Nachweis ändert nichts — und hinterlässt nichts (fail-closed)");
}
{
  const r = await resolveIncomingSpaceAlIdGrant({
    spaceId: SPACE, founderId: founder.deviceId,
    localGrant: undefined, incomingGrant: undefined, now: T0,
  });
  ok(r.via === "local" && !r.alIdGrant, "gar kein Nachweis → gar keine Kennung");
}
{
  // Nach einer Gründer-Übergabe trägt der lokale Nachweis den ALTEN Gründer. Er
  // fällt weg, bis der neue Gründer beglaubigt — kein Nachhall des alten.
  const r = await resolveIncomingSpaceAlIdGrant({
    spaceId: SPACE, founderId: newFounder.deviceId,
    localGrant: grant, incomingGrant: undefined, now: T0,
  });
  ok(r.via === "local" && !r.alIdGrant,
    "nach dem Gründer-Wechsel fällt der Nachweis des alten Gründers weg");
}

// ── 7) Anzeige — fail-closed ─────────────────────────────────────────────────
console.log("\n── Anzeige ──");
const spaceOfFounder = { id: SPACE, founderId: founder.deviceId, alId: AL_ID, alIdGrant: grant };
ok(spaceAlIdForDisplay(spaceOfFounder, founder.deviceId) === AL_ID,
  "der Gründer sieht seine Kennung (aus der eigenen Anker-Antwort)");
ok(spaceAlIdForDisplay({ id: SPACE, founderId: founder.deviceId, alId: AL_ID }, member.deviceId) === null,
  "ein Mitglied sieht KEINE Kennung, solange kein Nachweis da ist — auch wenn ein Wert am Haus klebt");
ok(spaceAlIdForDisplay({ id: SPACE, founderId: founder.deviceId, alIdGrant: grant }, member.deviceId) === AL_ID,
  "mit Nachweis sieht das Mitglied sie");
ok(spaceAlIdForDisplay({ id: OTHER_SPACE, founderId: founder.deviceId, alIdGrant: grant }, member.deviceId) === null,
  "ein Nachweis für ein anderes Haus zählt nicht");
ok(spaceAlIdForDisplay({ id: SPACE, founderId: newFounder.deviceId, alIdGrant: grant }, member.deviceId) === null,
  "ein Nachweis vom abgelösten Gründer zählt nicht");
ok(spaceAlIdForDisplay({ id: SPACE, founderId: founder.deviceId, alIdGrant: { ...grant, al_id: "quatsch!" } }, member.deviceId) === null,
  "eine unbrauchbare Kennung im Nachweis wird nicht angezeigt");
ok(spaceAlIdForDisplay(null, member.deviceId) === null && spaceAlIdForDisplay(undefined, undefined) === null,
  "kein Haus → keine Kennung");

console.log("\n── Nachbeglaubigung ──");
// 3041j: `now` fest auf T0 — mit der Wanduhr kippte diese Zeile, sobald T0
// älter als die 90-Tage-Erneuerung ist (ab Mitte November 2026).
ok(spaceAlIdGrantIsCurrent(spaceOfFounder, T0), "passender Nachweis → nichts zu tun");
ok(!spaceAlIdGrantIsCurrent({ ...spaceOfFounder, alId: AL_ID_NEU }),
  "nach dem Zwangstausch passt der Nachweis nicht mehr → neu unterschreiben");
ok(!spaceAlIdGrantIsCurrent({ ...spaceOfFounder, founderId: newFounder.deviceId }),
  "nach dem Gründer-Wechsel passt er nicht mehr → neu unterschreiben");
ok(!spaceAlIdGrantIsCurrent({ id: SPACE, founderId: founder.deviceId, alId: AL_ID }),
  "Bestands-Haus ohne Nachweis → unterschreiben");
ok(!spaceAlIdGrantIsCurrent({ id: SPACE, founderId: founder.deviceId, alIdGrant: grant }),
  "ohne Kennung am Haus gibt es nichts zu beglaubigen");

// ── 7b) Höchstalter (2943bp „E LOW 13"; Test 3041j, Review 3040 T4) ────────
// Ein alter, echt unterschriebener Nachweis (z.B. für eine längst getauschte
// Kennung) ließ sich ewig weiterreichen. Ein EINGEHENDER älter als 180 Tage
// wird abgelehnt; der Gründer unterschreibt nach 90 Tagen neu. Ein schon
// GESPEICHERTER läuft bewusst NICHT ab — sonst verlöre das Haus seinen Namen,
// nur weil der Gründer eine Weile nicht online war.
console.log("\n── Höchstalter ──");
{
  const DAY = 24 * 60 * 60 * 1000;
  ok(SPACE_AL_ID_GRANT_MAX_AGE_MS === 180 * DAY && SPACE_AL_ID_GRANT_RENEW_AFTER_MS === 90 * DAY,
    "Konstanten: Höchstalter 180 Tage, Erneuerung nach 90 Tagen");
  const exp = { spaceId: SPACE, founderId: founder.deviceId };
  ok(await verifySpaceAlIdGrant(grant, { ...exp, now: T0 + 179 * DAY }),
    "eingehender Nachweis, 179 Tage alt → angenommen");
  ok(!(await verifySpaceAlIdGrant(grant, { ...exp, now: T0 + 181 * DAY })),
    "eingehender Nachweis, 181 Tage alt → abgelehnt (kein Weiterreichen alter Nachweise)");
  {
    const r = await resolveIncomingSpaceAlIdGrant({
      spaceId: SPACE, founderId: founder.deviceId,
      localGrant: undefined, incomingGrant: grant, now: T0 + 179 * DAY,
    });
    ok(r.via === "incoming" && r.alIdGrant?.al_id === AL_ID,
      "Empfangs-Gate: 179 Tage → übernommen");
  }
  {
    const r = await resolveIncomingSpaceAlIdGrant({
      spaceId: SPACE, founderId: founder.deviceId,
      localGrant: undefined, incomingGrant: grant, now: T0 + 181 * DAY,
    });
    ok(r.via === "local" && !r.alIdGrant,
      "Empfangs-Gate: 181 Tage → nicht übernommen, nichts hinterlassen");
  }
  {
    // Gespeichert vor langer Zeit, jetzt 181+ Tage alt: bleibt stehen.
    const r = await resolveIncomingSpaceAlIdGrant({
      spaceId: SPACE, founderId: founder.deviceId,
      localGrant: grant, incomingGrant: undefined, now: T0 + 400 * DAY,
    });
    ok(r.via === "local" && r.alIdGrant === grant,
      "schon gespeicherter Nachweis, 400 Tage alt → bleibt stehen (läuft bewusst nicht ab)");
    const r2 = await resolveIncomingSpaceAlIdGrant({
      spaceId: SPACE, founderId: founder.deviceId,
      localGrant: grant, incomingGrant: grant, now: T0 + 181 * DAY,
    });
    ok(r2.via === "local" && r2.alIdGrant === grant,
      "…auch wenn derselbe alte Nachweis erneut eingeht");
    ok(spaceAlIdForDisplay({ id: SPACE, founderId: founder.deviceId, alIdGrant: grant }, member.deviceId) === AL_ID,
      "…und das Mitglied liest die Kennung weiter");
  }
  ok(spaceAlIdGrantIsCurrent(spaceOfFounder, T0 + 89 * DAY),
    "Gründer-Nachweis 89 Tage alt → aktuell, nichts zu tun");
  ok(!spaceAlIdGrantIsCurrent(spaceOfFounder, T0 + 91 * DAY),
    "Gründer-Nachweis 91 Tage alt → nicht aktuell, neu unterschreiben");
  {
    const { issued_at: _drop, ...noStamp } = grant;
    ok(!spaceAlIdGrantIsCurrent({ ...spaceOfFounder, alIdGrant: noStamp }, T0),
      "Nachweis ohne issued_at → nicht aktuell");
  }
}

// ── 8) Transport — Quell-Prüfung ─────────────────────────────────────────────
console.log("\n── Transport ──");
{
  // 4007a: the payload is put together in the core (`payload.rs`, `fn build`).
  const core = src("core/src/cards/house/sync/payload.rs");
  const payloadBlock = core.slice(core.indexOf("fn build("));
  ok(/\["customRoles", "roleMatrix", "alIdGrant"\]/.test(payloadBlock),
    "buildSyncPayload trägt den NACHWEIS mit");
}
{
  // 1584: Am VERHALTEN gemessen, nicht an einer Schreibweise. Die frühere
  // Quell-Regex fing `alId: space.alId,` — aber nicht
  // `...(space.alId ? { alId: space.alId } : {})`, und damit lief der rohe
  // Wert an jedes Mitglied, während alle sechs Haus-Tests grün blieben
  // (gemessen 1584c, F3). Darum hier der echte Payload an ein MITGLIED — ein
  // Fremder taugt nicht, ihn hält die Gast-Positivliste schon aus einem
  // anderen Grund ab. Und der Wert liegt am Haus, sonst gäbe es nichts zu
  // verlieren.
  const { buildSyncPayload } = await import("../src/app/lib/spaces-domain.ts");
  const at = "2026-08-01T00:00:00.000Z";
  const house = {
    id: SPACE, name: "Haus", description: "", template: "family", color: "#000000",
    founderId: founder.deviceId, alId: AL_ID, alIdGrant: grant,
    members: [
      { deviceId: founder.deviceId, displayName: "Gründer", role: "founder", joinedAt: at },
      { deviceId: member.deviceId, displayName: "Mitglied", role: "member", joinedAt: at },
    ],
    channels: [], rooms: [], posts: [], createdAt: at,
  };
  const toMember = buildSyncPayload(house, member.deviceId);
  ok(JSON.stringify(toMember?.alIdGrant) === JSON.stringify(grant) && toMember.members.some((m) => m.deviceId === member.deviceId),
    "Gegenprobe: das Mitglied bekommt einen vollen Sync mit Nachweis — und am Haus klebt die Kennung roh");
  ok(!!toMember && !("alId" in toMember),
    "…und KEIN blankes `alId`-Feld — der Empfänger soll gar keinen ungedeckten Wert vorfinden");
}
{
  const api = src("src/app/lib/spaces-api.ts");
  const wire = api.slice(api.indexOf("export interface SpaceSyncPayload"), api.indexOf("export interface SpaceSyncPayload") + 8000);
  ok(/alIdGrant\?:/.test(wire), "die Wire-Form kennt den Nachweis");
  ok(!/^\s*alId\?:\s*string/m.test(wire), "…und kein blankes `alId`");
}
{
  const inbox = src("src/app/hooks/use-inbox-listener.ts");
  ok(/resolveIncomingSpaceAlIdGrant\(/.test(inbox),
    "der Empfangs-Pfad lässt jeden eingehenden Nachweis durch das Gate");
  // 3901u: die Antwort auf `space_sync_request` ist der Haus-Sync selbst
  // (`buildSyncPayload`, oben mit Nachweis geprüft), keine Abschrift mehr.
  ok(/answerSpaceSyncRequest\(msg\.requester_id/.test(inbox)
    && /buildSyncPayload\(space, requesterId\)/.test(src("src/app/lib/space-sync-answer.ts")),
    "die Antwort auf `space_sync_request` trägt ihn ebenfalls (frisch beigetretenes Gerät)");
  ok(/alIdChanged1107/.test(inbox),
    "er läuft am Versions-Gate vorbei — sonst käme ein still beglaubigter Nachweis nie an");
}
{
  const screen = src("src/app/components/SpacesScreen.tsx");
  ok(/maintainSpaceAlIdGrant\(sp\.id\)/.test(screen),
    "der Gründer beglaubigt bei jeder Haus-Änderung nach (Bestand, Gründer-Wechsel, Zwangstausch)");
  ok(/const houseAlId = spaceAlIdForDisplay\(selectedSpace, identity\?\.deviceId\)/.test(screen),
    "die Anzeige liest über die eine fail-closed-Stelle, nicht roh `alId`");
  // Die Kennung steht in der Haus-Info der ÜBERSICHT — dem Ersten, was beim
  // Öffnen des Hauses aufgeht und das einzige, was auch ein Mitglied ohne
  // `viewSettings` erreicht. Rutscht sie zurück in die Einstellungen, sieht sie
  // nur noch, wer sie ohnehin schon sah, und niemand kann sein Haus benennen.
  const infoBlock = screen.slice(screen.indexOf("{/* Space-Info */}"), screen.indexOf("{/* ── Buchbare Termine"));
  ok(infoBlock.includes("{t('spaces.houseAlIdLabel')}") && infoBlock.includes("{houseAlId}"),
    "sie steht in der Haus-Info der Übersicht — die erreicht JEDES Mitglied");
  // Als Überschrift GENAU EINMAL. (Der Treffer in der Suche trägt die Kennung
  // eines fremden Hauses aus dem Verzeichnis und nur als `aria-label` — der
  // zählt hier nicht mit.)
  ok((screen.match(/>\{t\('spaces\.houseAlIdLabel'\)\}</g) ?? []).length === 1,
    "…und nur dort: kein zweiter Block, der dem Gründer dasselbe noch einmal sagt (P13)");
}

console.log(failed === 0 ? "\n✅ Alle Prüfungen bestanden" : `\n❌ ${failed} Prüfung(en) fehlgeschlagen`);
process.exit(failed === 0 ? 0 : 1);
