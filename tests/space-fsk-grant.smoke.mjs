// Aufgabe 1151 — die FSK-Stufe eines Hauses im Voll-Sync.
//
// Sie reiste als blankes Feld (`fsk`, seit 1140 zusätzlich die Menge
// `fskLevels`) und wurde beim Empfänger ROH übernommen: kein Wert-Check (der
// Konto-Pfad nimmt nur `[0,6,12,16,18]`, der Haus-Pfad nahm auch eine
// Zeichenkette oder ein Objekt) und keine Autorität (Rollen, Rechte-Matrix und
// Kennung haben an genau dieser Stelle eigene Gates, die Stufe nicht). Jedes
// Mitglied konnte allen anderen eine beliebige Stufe unterschieben — bei einer
// Kinderschutz-Angabe (R1) darf das nicht schwächer stehen als die Rechte-Matrix.
//
// Der Test fährt den ECHTEN Modul-Code und sichert ab:
//   • Kanonische Form: eigenes Präfix (kein Umdeuten einer Unterschrift aus
//     einem der anderen Verfahren derselben Kette), jede Änderung → andere Bytes.
//   • WERT-CHECK: nur die gültigen Stufen, aufsteigend und doppelfrei. Alles
//     andere — Zeichenkette, Objekt, Zwischenstufe, Riesen-Liste — fällt durch,
//     wird nie unterschrieben und nie angenommen.
//   • Nachweis: der Gründer unterschreibt, der Empfänger prüft. Fremder
//     Unterzeichner (AUCH einer mit gültiger Rollen-Vollmacht — es gibt hier
//     bewusst KEINEN Vollmacht-Pfad), fremdes Haus, verbogene Menge, verbogener
//     Zeitpunkt, unbekannter Gründer, Stempel aus der Zukunft → fail-closed ab.
//   • Freigabe und Entzug: der neuere Nachweis sticht den älteren, und der alte
//     holt eine zurückgenommene Freigabe NICHT per Replay zurück. Dazu der
//     monotone Stempel — eine zurückgestellte Uhr des Gründers darf eine frische
//     Freigabe nicht aussperren.
//   • Bestandsschutz: ohne gültigen Nachweis bleibt der lokale Stand stehen —
//     ein stilles Zurücksetzen wäre selbst ein Hebel.
//   • Transport: der Nachweis reist in BEIDEN Sende-Wegen mit und läuft beim
//     Empfänger am Versions-Gate vorbei — als Quell-Prüfung, damit ein
//     Aufweichen auffällt statt still zu regressieren.
//
// Läuft als:  npx tsx tests/space-fsk-grant.smoke.mjs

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
const { spaceAlIdCanonical } = await import("../src/app/lib/space-al-id-grant.ts");
const {
  spaceFskCanonical, canonicalFskLevels, createSpaceFskGrant, verifySpaceFskGrant,
  spaceFskGrantIsCurrent, resolveIncomingSpaceFskGrant, grantableFskLevels, FUTURE_TOLERANCE_MS,
} = await import("../src/app/lib/space-fsk-grant.ts");

let failed = 0;
function ok(cond, msg) { if (cond) { console.log(`✓ ${msg}`); } else { failed++; console.error(`✗ ${msg}`); } }

// ── Identitäten: Gründer, Nachfolger, Bevollmächtigter, Angreifer ────────────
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
const SPACE = "space-1151";
const OTHER_SPACE = "space-fremd";
const STRENG = [18];              // der Standard: nur Erwachsene
const FREIGEGEBEN = [6, 12, 16, 18];  // nach einer Hand-Freigabe „ab 6"
const T0 = Date.parse("2026-08-13T12:00:00.000Z");

// ── 1) Kanonische Form ───────────────────────────────────────────────────────
console.log("\n── Kanonische Form ──");
const base = { space_id: SPACE, founder_id: founder.deviceId, issued_at: T0, levels: STRENG };
ok(spaceFskCanonical(base) === spaceFskCanonical({ ...base }),
  "gleiche Aussage → gleiche Bytes");
ok(spaceFskCanonical(base) !== spaceFskCanonical({ ...base, levels: FREIGEGEBEN }),
  "andere Menge → andere Bytes");
ok(spaceFskCanonical(base) !== spaceFskCanonical({ ...base, issued_at: T0 + 1 }),
  "anderer Zeitpunkt → andere Bytes");
ok(spaceFskCanonical(base) !== spaceFskCanonical({ ...base, space_id: OTHER_SPACE }),
  "anderes Haus → andere Bytes");
ok(spaceFskCanonical(base) !== spaceFskCanonical({ ...base, founder_id: attacker.deviceId }),
  "anderer Gründer → andere Bytes");
ok(spaceFskCanonical(base).startsWith("space-fsk|"),
  "eigenes Präfix — keine Verwechslung mit den anderen Nachweisen derselben Kette");
ok(spaceFskCanonical(base) !== spaceAlIdCanonical({ space_id: SPACE, founder_id: founder.deviceId, issued_at: T0, al_id: "AL-H-18" }),
  "Kennungs- und Stufen-Nachweis sind nie derselbe String (Cross-Protocol)");

// ── 2) Wert-Check ────────────────────────────────────────────────────────────
console.log("\n── Wert-Check ──");
ok(canonicalFskLevels([6, 12, 16, 18]).join(",") === "6,12,16,18", "gültige Menge kommt durch");
ok(canonicalFskLevels([18, 6, 12, 16]).join(",") === "6,12,16,18", "unsortiert → aufsteigend (eine Aussage, eine Form)");
ok(canonicalFskLevels([6, 6, 6]).join(",") === "6", "Doppelte fallen weg");
ok(canonicalFskLevels(6).join(",") === "6,12,16,18", "die Alt-Form (Einzelwert) wird zur geschlossenen Menge");
ok(canonicalFskLevels([7, 13]) === null, "Zwischenstufen gibt es nicht → ab");
ok(canonicalFskLevels("18") === null, "Zeichenkette → ab");
ok(canonicalFskLevels({ toString: () => "18" }) === null,
  "Objekt → ab (genau der Wert, der in der Haus-Einstellung gerendert wurde und React zerriss)");
ok(canonicalFskLevels(null) === null && canonicalFskLevels(undefined) === null, "leer → ab");
ok(canonicalFskLevels([]) === null, "leere Menge → ab (fail-closed, S10)");
ok(canonicalFskLevels(new Array(500).fill(18)) === null,
  "Riesen-Liste → ab (eine Menge hat höchstens fünf Einträge)");
ok(grantableFskLevels({ fsk: 6 }).join(",") === "6,12,16,18",
  "die Ableitung für den Nachweis: Einzelwert → geschlossene Menge");
ok(grantableFskLevels({ fsk: 18, fskLevels: FREIGEGEBEN }).join(",") === "6,12,16,18",
  "…die ausdrückliche Menge schlägt den Einzelwert");
ok(grantableFskLevels({ fsk: { boese: 1 } }).join(",") === "18",
  "…und ein Unsinns-Rest fällt auf die strengste Stufe statt auf die leere Menge (die unterschriebe niemand)");

// ── 3) Gründer-Nachweis ──────────────────────────────────────────────────────
console.log("\n── Nachweis ──");
await signAs(founder);
const grant = await createSpaceFskGrant({ spaceId: SPACE, levels: STRENG, founderId: founder.deviceId, issuedAt: T0 });
ok(!!grant, "der Gründer kann die Stufe beglaubigen");
ok(grant.space_id === SPACE && grant.levels.join(",") === "18" && grant.founder_id === founder.deviceId && grant.issued_at === T0,
  "der Nachweis trägt Haus, Menge, Gründer und Zeitpunkt");
ok(await verifySpaceFskGrant(grant, { spaceId: SPACE, founderId: founder.deviceId, now: T0 }),
  "echter Nachweis wird angenommen");
ok(!(await verifySpaceFskGrant(grant, { spaceId: SPACE, founderId: attacker.deviceId, now: T0 })),
  "gegen einen anderen erwarteten Gründer → ab");
ok(!(await verifySpaceFskGrant(grant, { spaceId: OTHER_SPACE, founderId: founder.deviceId, now: T0 })),
  "für ein anderes Haus → ab (kein Umhängen der Freigabe eines fremden Hauses)");
ok(!(await verifySpaceFskGrant(grant, { spaceId: SPACE, founderId: undefined, now: T0 })),
  "ohne lokal bekannten Gründer → ab (fail-closed)");
ok(!(await verifySpaceFskGrant({ ...grant, levels: FREIGEGEBEN }, { spaceId: SPACE, founderId: founder.deviceId, now: T0 })),
  "verbogene Menge bricht die Unterschrift — der Kern des Ganzen");
ok(!(await verifySpaceFskGrant({ ...grant, issued_at: T0 + 5000 }, { spaceId: SPACE, founderId: founder.deviceId, now: T0 + 5000 })),
  "verbogener Zeitpunkt bricht die Unterschrift — ein Nachweis lässt sich nicht neuer machen");
ok(!(await verifySpaceFskGrant({ ...grant, account_signature: "" }, { spaceId: SPACE, founderId: founder.deviceId, now: T0 })),
  "ohne Unterschrift → ab");
ok(!(await verifySpaceFskGrant(undefined, { spaceId: SPACE, founderId: founder.deviceId, now: T0 })),
  "gar kein Nachweis → ab (unsigniert ist keine Stufe)");
ok(!(await verifySpaceFskGrant({ ...grant, issued_at: T0 + FUTURE_TOLERANCE_MS + 1000 }, { spaceId: SPACE, founderId: founder.deviceId, now: T0 })),
  "Stempel weit in der Zukunft → ab (sonst überstimmte er jede spätere echte Beglaubigung)");
{
  // Eine Menge in nicht-kanonischer Form: die Unterschrift ginge über GENAU
  // diese Bytes auf, gespeichert würde aber ein unsortierter/doppelter Wert.
  await signAs(founder);
  const krumm = { space_id: SPACE, founder_id: founder.deviceId, issued_at: T0, levels: [18, 6, 6] };
  const { signWithAccountKey } = await import("../src/app/lib/account-key.ts");
  const { getAccountPublicKeyJwk } = await import("../src/app/lib/account-key.ts");
  const cert = await ensureAccountKeyCert({ allowTouch: false });
  const echtUnterschrieben = {
    v: 1, ...krumm,
    founder_identity_public_key_jwk: founder.idPub,
    founder_account_key_jwk: getAccountPublicKeyJwk(),
    founder_account_key_cert: cert,
    account_signature: await signWithAccountKey(spaceFskCanonical(krumm)),
  };
  ok(!(await verifySpaceFskGrant(echtUnterschrieben, { spaceId: SPACE, founderId: founder.deviceId, now: T0 })),
    "eine ECHT unterschriebene, aber nicht kanonische Menge → ab (sonst landete sie so im Speicher)");
}
{
  // Der Angreifer schreibt die öffentlichen Teile ab und hängt seine eigene
  // Unterschrift dran — die Kette geht dann gegen SEINE Geräte-ID auf.
  await signAs(attacker);
  const forged = await createSpaceFskGrant({ spaceId: SPACE, levels: [0, 6, 12, 16, 18], founderId: attacker.deviceId, issuedAt: T0 });
  ok(!(await verifySpaceFskGrant({ ...forged, founder_id: founder.deviceId }, { spaceId: SPACE, founderId: founder.deviceId, now: T0 })),
    "abgeschriebener Nachweis mit fremder Unterschrift → ab (kein Aufreißen eines Hauses für Kinder)");
  ok(!(await createSpaceFskGrant({ spaceId: SPACE, levels: STRENG, founderId: founder.deviceId, issuedAt: T0 })),
    "wer nicht der Gründer ist, bekommt gar keinen Nachweis ausgestellt (fail-closed statt wertlosem Papier)");
}
{
  await signAs(founder);
  ok(!(await createSpaceFskGrant({ spaceId: SPACE, levels: "kinderfrei", founderId: founder.deviceId, issuedAt: T0 })),
    "eine unbrauchbare Menge wird gar nicht erst unterschrieben");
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
const delegateGrant = await createSpaceFskGrant({ spaceId: SPACE, levels: FREIGEGEBEN, founderId: delegate.deviceId, issuedAt: T0 });
ok(!(await verifySpaceFskGrant(delegateGrant, { spaceId: SPACE, founderId: founder.deviceId, now: T0 })),
  "der Bevollmächtigte kann die Stufe NICHT beglaubigen — Rollen verwalten heißt nicht, das Haus für Kinder öffnen");

// ── 5) Freigabe und Entzug: der neuere sticht, der alte kommt nicht zurück ───
console.log("\n── Freigabe und Entzug ──");
await signAs(founder);
const grantFrei = await createSpaceFskGrant({
  spaceId: SPACE, levels: FREIGEGEBEN, founderId: founder.deviceId,
  issuedAt: T0 + 60_000, previousIssuedAt: grant.issued_at,
});
ok(!!grantFrei && grantFrei.issued_at > grant.issued_at, "der Nachweis nach der Freigabe ist echt jünger");
{
  const r = await resolveIncomingSpaceFskGrant({
    spaceId: SPACE, founderId: founder.deviceId,
    localGrant: grant, incomingGrant: grantFrei, now: T0 + 60_000,
  });
  ok(r.via === "incoming" && r.fskGrant?.levels.join(",") === "6,12,16,18", "der neuere Nachweis sticht den älteren");
}
{
  // DER Replay-Fall in die andere Richtung: nach dem ENTZUG einer Freigabe wird
  // der alte, ECHTE Nachweis erneut eingespielt. Er darf das Haus nicht wieder
  // für Kinder aufmachen.
  const grantEntzug = await createSpaceFskGrant({
    spaceId: SPACE, levels: STRENG, founderId: founder.deviceId,
    issuedAt: T0 + 120_000, previousIssuedAt: grantFrei.issued_at,
  });
  const r = await resolveIncomingSpaceFskGrant({
    spaceId: SPACE, founderId: founder.deviceId,
    localGrant: grantEntzug, incomingGrant: grantFrei, now: T0 + 180_000,
  });
  ok(r.via === "local" && r.fskGrant?.levels.join(",") === "18",
    "der alte Nachweis holt eine entzogene Freigabe NICHT per Replay zurück");
}
{
  const r = await resolveIncomingSpaceFskGrant({
    spaceId: SPACE, founderId: founder.deviceId,
    localGrant: grantFrei, incomingGrant: grantFrei, now: T0 + 120_000,
  });
  ok(r.via === "local", "derselbe Stempel sagt nichts Neues — der lokale Stand bleibt unangetastet");
}
{
  // Uhr des Gründers zurückgestellt: ohne den monotonen Stempel bekäme der neue
  // Nachweis eine ÄLTERE Zahl und verlöre gegen den alten — die Freigabe käme
  // bei keinem Mitglied an.
  const rueck = await createSpaceFskGrant({
    spaceId: SPACE, levels: FREIGEGEBEN, founderId: founder.deviceId,
    issuedAt: T0 - 90_000, previousIssuedAt: grant.issued_at,
  });
  ok(!!rueck && rueck.issued_at === grant.issued_at + 1,
    "zurückgestellte Uhr: der neue Stempel liegt trotzdem über dem alten (monoton)");
  const r = await resolveIncomingSpaceFskGrant({
    spaceId: SPACE, founderId: founder.deviceId,
    localGrant: grant, incomingGrant: rueck, now: T0 + 60_000,
  });
  ok(r.via === "incoming" && r.fskGrant?.levels.join(",") === "6,12,16,18", "…und kommt damit trotzdem durch");
}

// ── 6) Empfangs-Gate ─────────────────────────────────────────────────────────
console.log("\n── Empfangs-Gate ──");
{
  const r = await resolveIncomingSpaceFskGrant({
    spaceId: SPACE, founderId: founder.deviceId,
    localGrant: undefined, incomingGrant: grantFrei, now: T0 + 60_000,
  });
  ok(r.via === "incoming" && r.fskGrant?.levels.join(",") === "6,12,16,18",
    "erster Nachweis kommt an (frisch beigetretenes Mitglied)");
}
{
  const r = await resolveIncomingSpaceFskGrant({
    spaceId: SPACE, founderId: founder.deviceId,
    localGrant: grant, incomingGrant: { ...grantFrei, levels: [0, 6, 12, 16, 18] }, now: T0 + 60_000,
  });
  ok(r.via === "local" && r.fskGrant?.levels.join(",") === "18",
    "verbogener eingehender Nachweis ändert nichts — der lokale Stand bleibt (Bestandsschutz)");
}
{
  const r = await resolveIncomingSpaceFskGrant({
    spaceId: SPACE, founderId: founder.deviceId,
    localGrant: grant, incomingGrant: undefined, now: T0,
  });
  ok(r.via === "local" && r.fskGrant?.levels.join(",") === "18",
    "gar kein eingehender Nachweis → der lokale bleibt stehen (ein stilles Zurücksetzen wäre selbst ein Hebel)");
}
{
  // Nach einer Gründer-Übergabe trägt der lokale Nachweis den ALTEN Gründer. Er
  // fällt weg, bis der neue Gründer beglaubigt.
  const r = await resolveIncomingSpaceFskGrant({
    spaceId: SPACE, founderId: newFounder.deviceId,
    localGrant: grant, incomingGrant: undefined, now: T0,
  });
  ok(r.via === "local" && !r.fskGrant,
    "nach dem Gründer-Wechsel fällt der Nachweis des alten Gründers weg");
}

// ── 7) Nachbeglaubigung beim Gründer ─────────────────────────────────────────
console.log("\n── Nachbeglaubigung ──");
ok(spaceFskGrantIsCurrent({ id: SPACE, founderId: founder.deviceId, fsk: 18, fskGrant: grant }),
  "passender Nachweis → nichts zu tun");
ok(spaceFskGrantIsCurrent({ id: SPACE, founderId: founder.deviceId, fsk: 6, fskLevels: FREIGEGEBEN, fskGrant: grantFrei }),
  "…auch mit ausdrücklicher Menge");
ok(!spaceFskGrantIsCurrent({ id: SPACE, founderId: founder.deviceId, fsk: 6, fskLevels: FREIGEGEBEN, fskGrant: grant }),
  "nach der Freigabe passt der alte Nachweis nicht mehr → neu unterschreiben");
ok(!spaceFskGrantIsCurrent({ id: SPACE, founderId: newFounder.deviceId, fsk: 18, fskGrant: grant }),
  "nach dem Gründer-Wechsel passt er nicht mehr → neu unterschreiben");
ok(!spaceFskGrantIsCurrent({ id: SPACE, founderId: founder.deviceId, fsk: 18 }),
  "Bestands-Haus ohne Nachweis → unterschreiben (auch der Standard 18 wird beglaubigt)");
ok(!spaceFskGrantIsCurrent({ id: OTHER_SPACE, founderId: founder.deviceId, fsk: 18, fskGrant: grant }),
  "ein Nachweis für ein anderes Haus zählt nicht");

// ── 8) Transport — Quell-Prüfung ─────────────────────────────────────────────
console.log("\n── Transport ──");
{
  const domain = src("src/app/lib/spaces-domain.ts");
  const payloadBlock = domain.slice(domain.indexOf("export function buildSyncPayload"));
  ok(/fskGrant:\s*space\.fskGrant/.test(payloadBlock),
    "buildSyncPayload trägt den NACHWEIS mit — ohne ihn bliebe jedes Mitglied auf der strengsten Stufe");
}
{
  const api = src("src/app/lib/spaces-api.ts");
  const wire = api.slice(api.indexOf("export interface SpaceSyncPayload"), api.indexOf("export interface SpaceSyncPayload") + 12000);
  ok(/fskGrant\?:/.test(wire), "die Wire-Form kennt den Nachweis");
}
{
  const inbox = src("src/app/hooks/use-inbox-listener.ts");
  ok(/resolveIncomingSpaceFskGrant\(/.test(inbox),
    "der Empfangs-Pfad lässt jeden eingehenden Nachweis durch das Gate");
  // DIE Regression, um die es geht: die rohe Übernahme darf nicht zurückkommen.
  ok(!/fsk:\s*msg\.fsk/.test(inbox),
    "der Empfänger übernimmt `msg.fsk` NICHT mehr roh — genau das war der Befund");
  ok(!/normalizeFskLevels\(msg\.fskLevels\)/.test(inbox),
    "…und auch die Menge nicht mehr ungedeckt");
  ok(/fskGrant:\s*space\.fskGrant/.test(inbox),
    "die Antwort auf `space_sync_request` trägt ihn ebenfalls (frisch beigetretenes Gerät)");
  ok(/fskChanged1151/.test(inbox),
    "er läuft am Versions-Gate vorbei — sonst käme eine still beglaubigte Freigabe nie an");
}
{
  const screen = src("src/app/components/SpacesScreen.tsx");
  ok(/maintainSpaceFskGrant\(sp\.id\)/.test(screen),
    "der Gründer beglaubigt bei jeder Haus-Änderung nach (Bestand, Freigabe, Entzug, Gründer-Wechsel)");
}

console.log(failed === 0 ? "\n✅ Alle Prüfungen bestanden" : `\n❌ ${failed} Prüfung(en) fehlgeschlagen`);
process.exit(failed === 0 ? 0 : 1);
