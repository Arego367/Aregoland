// Test-Helfer: legt die GRÜNDER-ANKER-Zeile eines Hauses an (`space_subscriptions`).
//
// Warum es den seit Deckblatt 1273 (Schritt R) braucht: `POST /space-node/claim`
// nimmt einen Knoten nur noch vom GRÜNDER des genannten Hauses an. Wer der ist,
// liest der Server aus dem Anker bzw. dem Verzeichnis-Eintrag (`getSpaceFounderId`).
// Vorher stand die Haus-Kennung im Claim auf blosse Behauptung — ein Fremder band
// seinen Knoten an ein fremdes Haus und bekam dessen Verkehr.
//
// Prüfläufe, die einen Knoten setzen, müssen ihr Haus also erst verankern — genau
// wie die App es tut (`initSpaceSubscription` läuft bei der Gründung UND bei jedem
// Öffnen eines eigenen Hauses). Ein Gründer, der sein Haus nie verankert hat, ist
// in der App kein normaler Zustand, sondern der Rest eines fehlgeschlagenen
// Aufrufs.
//
// BEDINGUNG: die Gründer-Identität muss VOR dem Server-Start feststehen und in
// `AREGOLAND_ACCOUNT_FSK` mit einer ausreichenden Stufe stehen — der Anker-Weg
// hat einen Alters-Riegel (`space:create`). Ohne die Stufe kommt 403, und der
// Prüflauf wäre rot aus einem Grund, der mit seinem Gegenstand nichts zu tun hat.

export async function signiere(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
}

/**
 * Verankert `spaceId` auf `gruenderId`. Wirft mit klarem Text, wenn der Server
 * ablehnt — ein still übergangener Fehlschlag würde erst viel später als
 * unerklärliches `403` beim Knoten-Binden auftauchen.
 */
export async function verankereHaus(base, spaceId, gruenderId, { privateKey, publicKeyJwk }) {
  const timestamp = Date.now();
  const res = await fetch(`${base}/spaces/${encodeURIComponent(spaceId)}/subscription`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      gruender_id: gruenderId, timestamp,
      signature: await signiere(privateKey, `space-sub-init|${spaceId}|${gruenderId}|${timestamp}`),
      gruender_public_key_jwk: publicKeyJwk,
    }),
  });
  if (res.status !== 200) {
    const text = await res.text().catch(() => '');
    throw new Error(`Gründer-Anker für ${spaceId} nicht angelegt (${res.status}): ${text}`);
  }
}
