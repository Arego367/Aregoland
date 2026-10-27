// Mitlaufendes SHA-256 (Aufgabe 1215a) — derselbe Wert wie der eingebaute.
//
// Der Sinn dieser Sorte: Der Inhalt-Hash des Regals steht im Datensatz und im
// Siegel des Hauses. Er darf sich nicht ändern, nur weil eine Datei jetzt
// stückweise gelesen wird. Also wird hier gegen `crypto.subtle.digest`
// gerechnet — bei jeder Länge, die an einer Blockgrenze interessant ist, und
// mit beliebig zerschnittener Eingabe.
//
// Läuft als:  npx tsx tests/sha256-stream.smoke.mjs

const { Sha256Stream, sha256HexOfBlob } = await import("../src/app/lib/sha256-stream.ts");
// 3835aj: the running hash and the range rules are the core's — its cards module stands first.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

let failed = 0;
function ok(cond, msg) { if (cond) { console.log(`✓ ${msg}`); } else { failed++; console.error(`✗ ${msg}`); } }

function hex(buf) {
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function builtin(bytes) {
  return hex(await crypto.subtle.digest("SHA-256", bytes));
}

// ── 1) Bekannte Werte ───────────────────────────────────────────────────────
{
  const leer = new Sha256Stream().digestHex();
  ok(leer === "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    "die leere Eingabe ergibt den bekannten Wert");
  const abc = new Sha256Stream().update(new TextEncoder().encode("abc")).digestHex();
  ok(abc === "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    "„abc\" ergibt den bekannten Wert");
}

// ── 2) Jede Länge rund um die Blockgrenzen ─────────────────────────────────
{
  let alle = true;
  for (const n of [0, 1, 55, 56, 57, 63, 64, 65, 119, 120, 121, 127, 128, 129, 1000, 4096, 100000]) {
    const bytes = new Uint8Array(n);
    for (let i = 0; i < n; i++) bytes[i] = (i * 31 + 7) & 0xff;
    const mit = new Sha256Stream().update(bytes).digestHex();
    if (mit !== await builtin(bytes)) { alle = false; console.error(`  Länge ${n} weicht ab`); }
  }
  ok(alle, "jede Länge rund um die 64-Byte-Blöcke stimmt mit dem eingebauten überein");
}

// ── 3) Beliebig zerschnitten = derselbe Wert ───────────────────────────────
{
  const n = 300_000;
  const bytes = new Uint8Array(n);
  for (let i = 0; i < n; i++) bytes[i] = (i * 17 + 3) & 0xff;
  const soll = await builtin(bytes);
  let alle = true;
  for (const teile of [[1], [7], [63], [64], [65], [1, 2, 3, 100, 9999], [n]]) {
    const s = new Sha256Stream();
    let off = 0, k = 0;
    while (off < n) {
      const len = Math.min(teile[k % teile.length], n - off);
      s.update(bytes.subarray(off, off + len));
      off += len; k++;
    }
    if (s.digestHex() !== soll) { alle = false; console.error(`  Schnitt ${teile} weicht ab`); }
  }
  ok(alle, "wie die Bytes zerschnitten ankommen, ändert den Wert nicht");
}

// ── 4) Der Blob-Weg — beide Zweige liefern denselben Wert ──────────────────
{
  const klein = new Uint8Array(1024).fill(9);
  const kleinBlob = new Blob([klein]);
  ok(await sha256HexOfBlob(kleinBlob) === await builtin(klein),
    "kleine Datei (eingebauter Weg) stimmt");

  // Über der Ein-Aufruf-Grenze (8 MiB) → mitlaufender Weg.
  const gross = new Uint8Array(9 * 1024 * 1024);
  for (let i = 0; i < gross.length; i += 4093) gross[i] = i & 0xff;
  const grossBlob = new Blob([gross]);
  const soll = await builtin(gross);
  ok(await sha256HexOfBlob(grossBlob) === soll,
    "große Datei (mitlaufender Weg) liefert denselben Wert wie der eingebaute");

  let letzte = 0;
  await sha256HexOfBlob(grossBlob, { onProgress: (read, total) => { letzte = read / total; } });
  ok(letzte >= 1, "und meldet dabei Fortschritt bis zum Ende");
}

// ── 5) Ein verbrauchter Rechner gibt keinen zweiten Wert heraus ───────────
{
  const s = new Sha256Stream().update(new TextEncoder().encode("x"));
  s.digestHex();
  let err = null;
  try { s.digestHex(); } catch (e) { err = e; }
  ok(err instanceof Error, "ein zweiter Abschluss wirft, statt einen halben Wert zu liefern");
  let err2 = null;
  try { s.update(new Uint8Array(1)); } catch (e) { err2 = e; }
  ok(err2 instanceof Error, "und nachträglich nachschieben geht auch nicht");
}

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
