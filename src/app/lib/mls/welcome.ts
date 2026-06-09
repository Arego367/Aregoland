// 1216 / 380a: MLS-Welcome-Zustellung direkt P2P über den 1:1-DataChannel.
//
// Eine MLS-Welcome-Nachricht (RFC 9420 §12.4) enthält die Group-Secrets, mit
// denen ein neu hinzugefügtes Mitglied seinen MLS-State initialisiert. 380a:
// das Welcome läuft NICHT mehr über einen Server-Relay (`/mls/welcome-relay`
// entfernt) — es ist Inhalt, kein Adress-Handshake, und fällt damit unter die
// 379-Regel „kein zentraler Server leitet Verkehr weiter". Stattdessen geht das
// Welcome direkt P2P über die 1:1-Pair-Room des Einladenden zum neuen Gerät
// (`sendMlsWelcome` im p2p-manager): der DataChannel verschlüsselt es E2E
// (Signal-Session bevorzugt, sonst ECDH). Ist das Gerät offline, landet das
// Welcome in der P2P-Outbox (`welcome-pending.ts`) und wird beim nächsten
// gemeinsamen Online-Fenster nachgereicht (Flush beim `connected`-Status,
// Weck-Ruf bringt den Empfänger online) — konsistent mit 379a/d.

/** Inhalt des Welcome — wird direkt über den E2E-DataChannel zugestellt. */
export interface MlsWelcomeInner {
  v: 1;
  spaceId: string;
  /** Wire-Form `mls_welcome` (Base64 von `encodeMlsMessage`). */
  welcome: string;
  /** Wire-Form `mls_key_package` des eigenen Leafs (Base64). Damit weiß der
   *  Empfänger, welches PrivateKeyPackage er aus seinem Bag konsumieren muss. */
  ownKeyPackage: string;
  /** Group-Epoch zum Zeitpunkt des Welcomes (für Diagnose). */
  epoch: number;
}

/** Plausibilitätsprüfung eines empfangenen Welcome-Inners (Wire-Struktur). */
export function isMlsWelcomeInner(value: unknown): value is MlsWelcomeInner {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<MlsWelcomeInner>;
  return (
    v.v === 1 &&
    typeof v.spaceId === 'string' && !!v.spaceId &&
    typeof v.welcome === 'string' && !!v.welcome &&
    typeof v.ownKeyPackage === 'string' && !!v.ownKeyPackage
  );
}

/** Verarbeitet ein direkt P2P empfangenes Welcome: prüft die Wire-Struktur und
 *  tritt der MLS-Gruppe bei (`joinFromWelcome`). Idempotent — ein doppelt
 *  zugestelltes oder veraltetes Welcome (State existiert schon) wird übersprungen.
 *  Liefert `true`, wenn dieses Gerät danach einen Group-State für den Raum hält. */
export async function handleIncomingWelcome(
  inner: MlsWelcomeInner,
  myDeviceId: string,
): Promise<boolean> {
  if (!isMlsWelcomeInner(inner)) return false;
  try {
    const signal = await import('@/app/lib/signal');
    const { registrationId } = await signal.initializeSignal();
    // Dynamischer Import bricht den statischen Zyklus index ↔ group-manager.
    const { joinFromWelcome, hasGroupForSpace } = await import('./group-manager');
    // Idempotent: schon Mitglied (Welcome doppelt zugestellt / veraltete Epoch)
    // → kein zweiter Beitritt, kein zweiter PrivateKeyPackage-Konsum.
    if (await hasGroupForSpace(inner.spaceId, registrationId)) return true;
    await joinFromWelcome({
      myDeviceId,
      registrationId,
      spaceId: inner.spaceId,
      welcome: inner.welcome,
      ownKeyPackage: inner.ownKeyPackage,
    });
    return true;
  } catch (err) {
    console.warn('[mls/welcome] Beitritt aus P2P-Welcome fehlgeschlagen', err);
    return false;
  }
}
