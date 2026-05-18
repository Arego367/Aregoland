// SSH-Style-Pairing (Card 6.73):
// 1. Daemon generiert Token (32 Byte Random) + ECDSA-Keypair beim Erststart.
// 2. Daemon ruft POST /space-node/announce auf, der Server legt einen
//    pending-Claim mit Token + Public-Key an.
// 3. Daemon zeigt den Token in der Konsole — der Gründer klebt ihn in die
//    Aregoland-App ein (Haus-Einstellungen → Knoten → Hinzufügen).
// 4. UI ruft POST /space-node/claim mit space_id + scoped_rooms + label —
//    der Server vergibt eine Node.id und bindet den pending-Claim an den
//    Space.
// 5. Daemon pollt GET /space-node/announce-status?token=... bis Status
//    'claimed' kommt — danach kennt der Daemon seine Node.id und persistiert
//    sie. Polling läuft maximal die Token-TTL (10 min) lang, danach
//    Neu-Pairing.

import { generatePairingToken, importPrivateKey, signWithKey } from './identity.js';

const TOKEN_TTL_MS = 10 * 60 * 1000;

export async function runPairing({ serverUrl, publicKeyJwk, privateKeyJwk, proposedLabel, pollMs, log }) {
  const token = generatePairingToken();
  // Auth (Aufgabe 1220b, Audit 1218 Befund B): Signatur über
  // `announce|<token>|<timestamp>` mit dem Daemon-Identity-Key, damit der
  // Server bestätigen kann, dass der Pubkey im Body wirklich zum Antragsteller
  // gehört. Skew muss serverseitig ±60 s sein.
  const privateKey = await importPrivateKey(privateKeyJwk);
  const timestamp = Date.now();
  const signature = await signWithKey(privateKey, `announce|${token}|${timestamp}`);
  const announceRes = await fetch(`${serverUrl}/space-node/announce`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      token,
      public_key: publicKeyJwk,
      label: proposedLabel,
      signature,
      timestamp,
    }),
  });
  if (!announceRes.ok) {
    const txt = await announceRes.text();
    throw new Error(`announce fehlgeschlagen (HTTP ${announceRes.status}): ${txt}`);
  }
  log('');
  log('═══════════════════════════════════════════════════════════════════════');
  log('  Pairing-Token für die Aregoland-App (10 Minuten gültig):');
  log('');
  log(`    ${token}`);
  log('');
  log('  In der App: Haus-Einstellungen → Knoten → Hinzufügen → Token einfügen,');
  log('  Räume wählen, Label eintragen. Sobald der Gründer bestätigt, geht');
  log('  der Daemon online.');
  log('═══════════════════════════════════════════════════════════════════════');
  log('');

  const deadline = Date.now() + TOKEN_TTL_MS;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, pollMs));
    let res;
    try {
      res = await fetch(`${serverUrl}/space-node/announce-status?token=${encodeURIComponent(token)}`);
    } catch (err) {
      log(`[pairing] Polling-Fehler (wird erneut versucht): ${err.message}`);
      continue;
    }
    if (!res.ok) {
      log(`[pairing] Polling unerwarteter HTTP ${res.status}`);
      continue;
    }
    const status = await res.json();
    if (status.status === 'claimed') {
      log(`[pairing] Knoten erfolgreich gebunden: ${status.node.id} (Space ${status.node.space_id})`);
      return status.node;
    }
    if (status.status === 'expired') {
      throw new Error('Pairing-Token abgelaufen — Daemon neu starten');
    }
    if (status.status === 'unknown') {
      throw new Error('Pairing-Token vom Server nicht gefunden — Daemon neu starten');
    }
    // pending — weiter pollen
  }
  throw new Error('Pairing-Token abgelaufen, niemand hat eingeklebt — Daemon neu starten');
}
