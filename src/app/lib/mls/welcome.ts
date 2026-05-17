// 1216: MLS-Welcome-Verteilung über bestehende 1:1-libsignal-Sessions.
//
// Eine MLS-Welcome-Nachricht (RFC 9420 §12.4) wird genau an die neuen
// Group-Mitglieder zugestellt — sie enthält die Group-Secrets, mit denen
// das neue Mitglied seinen MLS-State initialisieren kann. Transport in
// Aregoland: derselbe Pfad wie bei den Sender-Keys (1175c) — pro Empfänger
// genau eine libsignal-Session, Server (`POST /mls/welcome-relay`) ist
// Relay, Online-Push per WS, Offline-Buffer im Inbox-Channel.

const SIGNALING_BASE_URL =
  (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';

const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

/** Inhalt des Welcome-Envelopes — wird per libsignal-Session verschlüsselt
 *  und über `/mls/welcome-relay` an den Empfänger transportiert. */
export interface MlsWelcomeInner {
  v: 1;
  spaceId: string;
  /** Wire-Form `mls_welcome` (Base64 von `encodeMlsMessage`). */
  welcome: string;
  /** Wire-Form `mls_key_package` des eigenen Leafs (Base64). Damit weiß der
   *  Empfänger, welches PrivateKeyPackage er aus seinem Bag konsumieren muss. */
  ownKeyPackage: string;
  /** TLS-Encoded RatchetTree (Base64). Wird mitgeschickt, damit der Joiner
   *  ohne Server-Extra-Endpoint die volle Group rekonstruieren kann. */
  ratchetTree: string;
  /** Group-Epoch zum Zeitpunkt des Welcomes (für Diagnose). */
  epoch: number;
}

export interface MlsWelcomeEnvelope {
  sender_aregoland_id: string;
  target_aregoland_id: string;
  target_device_id: number;
  space_id: string;
  /** libsignal-Ciphertext über JSON.stringify(MlsWelcomeInner). */
  signal_message: { type: number; body: string };
}

async function loadSignal() {
  return import('@/app/lib/signal');
}

/** Verteilt ein Welcome an genau einen Empfänger-Gerät-Endpoint. Wenn keine
 *  libsignal-Session offen ist, wird sie via X3DH aufgebaut; gelingt das
 *  nicht (Empfänger hat noch kein Pre-Key-Bundle), gibt die Funktion
 *  `'no_session'` zurück und der Aufrufer kann später erneut versuchen. */
export async function deliverWelcomeToDevice(args: {
  myAregolandId: string;
  targetAregolandId: string;
  targetDeviceId: number;
  spaceId: string;
  inner: MlsWelcomeInner;
}): Promise<'delivered' | 'queued' | 'no_session' | 'failed'> {
  let signal: Awaited<ReturnType<typeof loadSignal>>;
  try {
    signal = await loadSignal();
  } catch {
    return 'failed';
  }
  const identity = await signal.initializeSignal();
  const deviceIdParam = Math.max(1, args.targetDeviceId | 0);
  const hasOpen = await signal.hasSignalSession(identity.store, args.targetAregolandId, deviceIdParam);
  let session = signal.getSessionCipher(identity.store, args.targetAregolandId, deviceIdParam);
  if (!hasOpen) {
    const built = await signal.establishSession(identity.store, args.targetAregolandId, deviceIdParam);
    if (!built) return 'no_session';
    session = built;
  }
  const innerJson = JSON.stringify(args.inner);
  let signalMessage: { type: number; body: string };
  try {
    signalMessage = await signal.signalEncrypt(session, innerJson);
  } catch {
    return 'failed';
  }
  const envelope: MlsWelcomeEnvelope = {
    sender_aregoland_id: args.myAregolandId,
    target_aregoland_id: args.targetAregolandId,
    target_device_id: deviceIdParam,
    space_id: args.spaceId,
    signal_message: signalMessage,
  };
  try {
    const res = await fetch(`${SIGNALING_BASE_URL}/mls/welcome-relay`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ target_user_id: args.targetAregolandId, payload: envelope }),
    });
    if (!res.ok) return 'failed';
    const json = await res.json();
    return json?.delivered ? 'delivered' : 'queued';
  } catch {
    return 'failed';
  }
}

/** Verarbeitet einen vom Server gepushten Welcome-Envelope. Liefert das
 *  dekodierte Inner zurück oder `null`, wenn nicht entschlüsselbar (Envelope
 *  für anderes Gerät / Session-Reset / korrupt). */
export async function handleIncomingWelcome(
  envelope: MlsWelcomeEnvelope,
  myAregolandId: string,
): Promise<MlsWelcomeInner | null> {
  if (envelope.target_aregoland_id !== myAregolandId) return null;
  if (!envelope.signal_message) return null;
  try {
    const signal = await loadSignal();
    const identity = await signal.initializeSignal();
    const session = signal.getSessionCipher(identity.store, envelope.sender_aregoland_id, 1);
    const json = await signal.signalDecrypt(session, envelope.signal_message);
    const inner = JSON.parse(json) as MlsWelcomeInner;
    if (inner?.v !== 1 || typeof inner.welcome !== 'string') return null;
    return inner;
  } catch (err) {
    console.warn('[mls/welcome] incoming envelope nicht entschluesselbar', err);
    return null;
  }
}
