// Aufgabe 1061 — Entsperr-Geheimnis.
//
// Vier Dinge stehen hier auf dem Spiel:
//
//  1) DER SERVER DARF DIE TÜR NICHT AUFMACHEN. Bis 1061 war der Entsperr-Wert
//     der `eudi_hash` — der liegt im Klartext beim Server (`user_auth`,
//     `eudi_identity_link`). Sobald ein eigenes Geheimnis da ist, muss der Anker
//     abgewiesen werden. Genau das ist der ganze Zweck der Aufgabe: fällt dieser
//     Test, kennt der Server wieder einen Wert, der aufsperrt.
//
//  2) NIEMAND SPERRT SICH AUS. Die harte Bedingung aus 1061a. Ein Bestandsgerät
//     hat noch kein Geheimnis und sein Mensch kennt nur den alten Anker — solange
//     nichts Eigenes da ist, MUSS der Anker weiter öffnen.
//
//  3) ABTIPPEN DARF NICHT AN SCHREIBWEISE SCHEITERN. Der Wert wird von Hand
//     abgeschrieben und wieder eingetippt. Groß/klein, Leerzeichen, Bindestriche:
//     alles egal. Sonst steht jemand vor seinem eigenen Gerät und kommt nicht
//     rein, obwohl er den richtigen Zettel in der Hand hält.
//
//  4) DAS GEHEIMNIS IST NICHT DER NEST-NACHWEIS. Beide sehen gleich aus (gleiche
//     Schreibweise, `readable-secret.ts`) — sie dürfen nie derselbe WERT sein.
//     Sonst kostet ein Blick über die Schulter beim Aufsperren das ganze Konto.
//
// Lauf:  npx tsx tests/unlock-secret.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

// ── Minimal-Browser: localStorage + window ───────────────────────────────────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
};
const listeners = new Map();
globalThis.window = {
  localStorage: globalThis.localStorage,
  addEventListener: (t, f) => listeners.set(t, [...(listeners.get(t) ?? []), f]),
  removeEventListener: () => {},
  dispatchEvent: (ev) => { for (const f of listeners.get(ev.type) ?? []) f(ev); return true; },
};
globalThis.Event = class Event { constructor(type) { this.type = type; } };
Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true });

const {
  UNLOCK_SECRET_EVENT,
  getUnlockSecret,
  setUnlockSecret,
  generateUnlockSecret,
  formatUnlockSecret,
  verifyUnlockInput,
  isUnlockOnLegacyAnchor,
} = await import("../src/app/auth/unlock-secret.ts");
const { generateSelfEudiProofValue, normalizeEudiProofValue } =
  await import("../src/app/auth/eudi-recovery.ts");

const ANCHOR = "a".repeat(64); // so sieht ein eudi_hash aus: 64 Zeichen hex

// ── 1. Bestandsgerät: nur der alte Anker ─────────────────────────────────────
store.set("aregoland_eudi_hash", ANCHOR);

ok("frisches Gerät hat kein eigenes Geheimnis", getUnlockSecret() === null);
ok("frisches Gerät läuft auf dem alten Anker", isUnlockOnLegacyAnchor() === true);
ok("Übergang: der Anker sperrt auf", verifyUnlockInput(ANCHOR) === true);
ok("Übergang: Rand-Leerzeichen stören nicht", verifyUnlockInput("  " + ANCHOR + " ") === true);
ok("Übergang: irgendein Wert sperrt nicht auf", verifyUnlockInput("b".repeat(64)) === false);
ok("leere Eingabe sperrt nie auf", verifyUnlockInput("") === false);
ok("nur Leerzeichen sperrt nie auf", verifyUnlockInput("   ") === false);

// ── 2. Ein eigenes Geheimnis schließt die Anker-Tür ──────────────────────────
let changed = 0;
window.addEventListener(UNLOCK_SECRET_EVENT, () => { changed++; });

const secret = generateUnlockSecret();
ok("gewürfelter Wert hat 120 Bit (24 Zeichen)", secret.length === 24);
ok("gewürfelter Wert nutzt nur das abtippbare Alphabet",
  [...secret].every((c) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789".includes(c)));
ok("Würfeln allein schreibt nichts fest", getUnlockSecret() === null);
ok("zwei Würfe sind nicht derselbe Wert", generateUnlockSecret() !== generateUnlockSecret());

setUnlockSecret(secret);
ok("Geheimnis liegt jetzt vor", getUnlockSecret() === secret);
ok("Gerät läuft nicht mehr auf dem Anker", isUnlockOnLegacyAnchor() === false);
ok("die Geräte werden benachrichtigt", changed === 1);
ok("Geheimnis überlebt den Neustart (liegt im Speicher)",
  store.get("aregoland_unlock_secret") === secret);

// DER KERN DER AUFGABE: Der Wert, den der Server kennt, macht nichts mehr auf.
ok("der Server-Anker sperrt NICHT mehr auf", verifyUnlockInput(ANCHOR) === false);
ok("das eigene Geheimnis sperrt auf", verifyUnlockInput(secret) === true);

// ── 3. Abtippen: Schreibweise ist egal ───────────────────────────────────────
ok("kleingeschrieben sperrt auf", verifyUnlockInput(secret.toLowerCase()) === true);
ok("in Vierer-Gruppen sperrt auf", verifyUnlockInput(formatUnlockSecret(secret)) === true);
ok("mit Leerzeichen sperrt auf",
  verifyUnlockInput(formatUnlockSecret(secret).replace(/-/g, " ")) === true);
ok("Anzeige-Form hat 5 Trenner", formatUnlockSecret(secret).split("-").length === 6);
ok("ein falsches Zeichen sperrt nicht auf",
  verifyUnlockInput(secret.slice(0, 23) + (secret[23] === "A" ? "B" : "A")) === false);
ok("ein zu kurzer Wert sperrt nicht auf", verifyUnlockInput(secret.slice(0, 23)) === false);

// ── 4. Abgleich von einem eigenen Gerät ──────────────────────────────────────
const fromSibling = generateUnlockSecret();
setUnlockSecret(fromSibling);
ok("übernommener Wert gilt", verifyUnlockInput(fromSibling) === true);
ok("der ersetzte Wert gilt nicht mehr", verifyUnlockInput(secret) === false);
ok("Übernahme meldet sich", changed === 2);

changed = 0;
setUnlockSecret(fromSibling);
ok("derselbe Wert nochmal löst keine Runde aus", changed === 0);
setUnlockSecret(formatUnlockSecret(fromSibling));
ok("derselbe Wert in Anzeige-Form ebenfalls nicht", changed === 0);

setUnlockSecret("");
ok("ein leerer Wert überschreibt nichts", getUnlockSecret() === fromSibling);
setUnlockSecret(null);
ok("kein-String überschreibt nichts", getUnlockSecret() === fromSibling);
setUnlockSecret(42);
ok("eine Zahl überschreibt nichts", getUnlockSecret() === fromSibling);

// ── 5. Nicht derselbe Wert wie der Nest-Nachweis ─────────────────────────────
// Gleiche Schreibweise, getrennte Werte. Der Nachweis holt das ganze Konto auf
// ein fremdes Gerät — das Entsperr-Geheimnis macht nur eine Sperre auf.
const proof = generateSelfEudiProofValue();
ok("Nest-Nachweis hat dieselbe Schreibweise",
  proof.length === 24 && normalizeEudiProofValue(proof, "self") === proof);
ok("Nest-Nachweis sperrt NICHT auf", verifyUnlockInput(proof) === false);
ok("das Entsperr-Geheimnis liegt nicht im Nachweis-Fach",
  store.get("aregoland_eudi_recovery_proof") === undefined);

// ── 6. Der Anker bleibt liegen — er ist kein Türöffner, aber der Treffpunkt ──
ok("der Konto-Anker wurde nicht angerührt",
  store.get("aregoland_eudi_hash") === ANCHOR);

// ── 7. Kein Anker, kein Geheimnis: es geht gar nichts ────────────────────────
// Auch wichtig: ein geräumter Speicher (Profil-Wechsel, Konto-Wipe) darf keinen
// Wert im Arbeitsspeicher zurücklassen, der weiter Türen aufmacht.
store.clear();
ok("geräumter Speicher: kein Geheimnis mehr", getUnlockSecret() === null);
ok("geräumter Speicher: das alte Geheimnis sperrt nicht mehr auf",
  verifyUnlockInput(fromSibling) === false);
ok("leerer Speicher: nichts sperrt auf", verifyUnlockInput("egal") === false);
ok("leerer Speicher: der Anker-Wert sperrt nicht auf", verifyUnlockInput(ANCHOR) === false);

console.log(failed === 0 ? "\nAlles grün." : `\n${failed} Prüfung(en) rot.`);
process.exit(failed === 0 ? 0 : 1);
