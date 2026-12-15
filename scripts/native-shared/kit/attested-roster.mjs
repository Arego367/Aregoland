// Ein Konto mit zwei Geraeten, dessen geteilte Liste WIRKLICH beglaubigt ist —
// echte Schluessel, echte Unterschrift, echter Empfangs-Weg.
//
// ⚠️ WARUM ES DAS GIBT. Bis 1606m stand in den Laeufen ein Nachbau:
//
//     { devices: [...], updatedAt, attested: ["A1", "A2"] }
//
// also der fertige SCHLUSS, direkt in den Speicher gelegt. Das ging, weil der
// Schluss auf der Platte stand — und genau das war der dritte Eingang in den
// Beweis-Index (Befund des Testers, 1606i): wer den Speicher-Schluessel
// schreibt, musste den Beweis nicht fuehren. Seit 1606m liegt dort der BELEG,
// der Schluss entsteht fluechtig aus seiner Pruefung, und ein Nachbau ist nicht
// mehr moeglich — auch nicht fuer einen Lauf.
//
// WARUM ALS GETEILTER HELFER UND NICHT DREIMAL ABGESCHRIEBEN. Der Nachbau stand
// in sechs Laeufen; fuenf sind in 1606m umgestellt worden, der sechste
// (`task-sender-binding`) fiel erst im Deploy auf und hielt ihn fuer alle an
// (Fehler #108), der siebte (`task-approval`) lag schon rot daneben. Drei
// Abschriften derselben vierzig Zeilen waeren die naechste Fundstelle gewesen.
// Wer eine beglaubigte Liste braucht, ruft das hier — dann gibt es keinen
// Anlass, den Nachbau neu zu erfinden.
//
// VORAUSSETZUNG: `globalThis.localStorage` steht schon (die Laeufe setzen ihren
// Speicher-Ersatz vor den Importen). Der Helfer RAEUMT den Speicher — er baut
// das fremde Konto ja auf diesem Geraet nach. Also zuerst rufen, dann die
// eigene Welt setzen.
//
// Rueckgabe: { main, second, msg } — `msg` ist das Paket, das der Empfaenger
// mit `handleIncomingDeviceRoster(main.deviceId, msg)` annimmt.

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } =
  await import("../../../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../../../src/app/lib/account-key-cert.ts");
const { buildMyDeviceRosterMessage } = await import("../../../src/app/lib/device-roster-share.ts");

export async function attestedAccount(stamp = "2026-01-01T00:00:00.000Z") {
  const pair = async () => {
    const kp = await generateIdentityKeyPair();
    const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(kp);
    return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
  };
  const main = await pair(), second = await pair();
  const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const asDevice = (d, extra = {}) => localStorage.setItem("aregoland_identity", JSON.stringify({
    deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, privateKeyJwk: d.privateKeyJwk,
    keyType: "jwk", createdAt: stamp, ...extra,
  }));

  localStorage.clear();
  localStorage.setItem("aregoland_account_key", JSON.stringify({
    publicKeyJwk: acct.publicKeyJwk, privateKeyJwk: acct.privateKeyJwk, createdAt: stamp,
  }));

  // Jedes Geraet beglaubigt EINZELN: die Beglaubigung ist die Unterschrift des
  // Geraete-Schluessels ueber den Konto-Schluessel, sie kann also nur entstehen,
  // waehrend dieses Geraet das eigene ist.
  const certs = {};
  for (const d of [second, main]) {
    asDevice(d);
    localStorage.removeItem("aregoland_account_key_cert");
    certs[d.deviceId] = await ensureAccountKeyCert({ allowTouch: false });
  }
  asDevice(main, { isMainDevice: true });

  const roster = {};
  for (const [i, d] of [main, second].entries()) {
    roster[d.deviceId] = {
      deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: i === 0,
      updatedAt: stamp, accountKeyCert: certs[d.deviceId],
    };
  }
  localStorage.setItem("aregoland_account_devices", JSON.stringify(roster));
  localStorage.setItem("aregoland_account_devices_share_at", stamp);
  localStorage.removeItem("aregoland_account_devices_share_sig");

  return { main, second, msg: await buildMyDeviceRosterMessage() };
}
