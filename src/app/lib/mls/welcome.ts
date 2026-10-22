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

// ── Sender binding ─────────────────────────────────────────────────────────
//
// A welcome plants the MLS state of a house on this device, and a held state
// makes every later welcome a no-op (`hasGroupForSpace`). So it is taken only
// from the one who runs the switch: the house's FOUNDER device (`auto-switch.ts`
// runs only where `founderId === myDeviceId`). The sender comes
// from the pair room the welcome arrived on, never from the packet.
//
// A new device may hear the welcome before the house itself has arrived (two
// separate paths). Then there is nothing to check against yet — the welcome is
// held in memory and judged when the house list changes, for a limited time.

const SPACES_KEY = 'aregoland_spaces';
const HOLD_MS = 10 * 60 * 1000;
const HOLD_MAX = 20;

type SenderVerdict = 'founder' | 'not-founder' | 'unknown-space';

/**
 * The switch and its commits run on the device acting for the founder
 * (`shouldRunSwitch`, 3510ac: any founder device, one at a time) — so the
 * sender is the founder device or a sibling in the founder's member entry
 * (`isFounderSender`, the account-signed device proof checked on the way in).
 */
export async function judgeWelcomeSender(spaceId: string, senderDeviceId: string): Promise<SenderVerdict> { // exported as a test seam (3510ac)
  const { readLocal } = await import('@/app/lib/local-store');
  const { isFounderSender } = await import('@/app/lib/founder-acting');
  let spaces: unknown;
  try { spaces = JSON.parse(readLocal(SPACES_KEY) ?? '[]'); } catch { spaces = []; }
  const space = Array.isArray(spaces)
    ? (spaces as Array<{ id?: string; founderId?: string; members?: [] }>).find((s) => s && s.id === spaceId)
    : undefined;
  if (!space) return 'unknown-space';
  return isFounderSender(space, senderDeviceId) ? 'founder' : 'not-founder';
}

interface HeldWelcome { inner: MlsWelcomeInner; myDeviceId: string; senderDeviceId: string; until: number }
const held: HeldWelcome[] = [];
let unsubscribeHeld: (() => void) | null = null;

async function holdUntilHouseKnown(item: HeldWelcome): Promise<void> {
  const dup = held.findIndex((h) => h.inner.spaceId === item.inner.spaceId && h.senderDeviceId === item.senderDeviceId);
  if (dup >= 0) held.splice(dup, 1);
  held.push(item);
  while (held.length > HOLD_MAX) held.shift();
  if (unsubscribeHeld) return;
  const { subscribeSpacesChanged } = await import('@/app/lib/spaces-events');
  unsubscribeHeld = subscribeSpacesChanged(() => { void retryHeld(); });
}

async function retryHeld(): Promise<void> {
  const now = Date.now();
  const due = held.splice(0, held.length);
  for (const h of due) {
    if (h.until < now) continue;
    const verdict = await judgeWelcomeSender(h.inner.spaceId, h.senderDeviceId);
    if (verdict === 'unknown-space') { held.push(h); continue; }
    if (verdict === 'founder') await joinWelcome(h.inner, h.myDeviceId);
    else console.warn('[mls/welcome] welcome from a non-founder ignored', h.inner.spaceId);
  }
  if (held.length === 0 && unsubscribeHeld) { unsubscribeHeld(); unsubscribeHeld = null; }
}

/** Verarbeitet ein direkt P2P empfangenes Welcome: prüft die Wire-Struktur und
 *  den Absender (nur der Gründer des Hauses, siehe oben) und tritt der
 *  MLS-Gruppe bei (`joinFromWelcome`). Idempotent — ein doppelt
 *  zugestelltes oder veraltetes Welcome (State existiert schon) wird übersprungen.
 *  Liefert `true`, wenn dieses Gerät danach einen Group-State für den Raum hält.
 *  Kennt dieses Gerät das Haus noch nicht, wird das Welcome zurückgehalten
 *  (Rückgabe `false`) und beim Eintreffen des Hauses erneut geprüft. */
export async function handleIncomingWelcome(
  inner: MlsWelcomeInner,
  myDeviceId: string,
  senderDeviceId: string,
): Promise<boolean> {
  if (!isMlsWelcomeInner(inner) || !senderDeviceId) return false;
  try {
    const verdict = await judgeWelcomeSender(inner.spaceId, senderDeviceId);
    if (verdict === 'not-founder') {
      console.warn('[mls/welcome] welcome from a non-founder ignored', inner.spaceId);
      return false;
    }
    if (verdict === 'unknown-space') {
      await holdUntilHouseKnown({ inner, myDeviceId, senderDeviceId, until: Date.now() + HOLD_MS });
      return false;
    }
  } catch (err) {
    console.warn('[mls/welcome] sender check failed', err);
    return false;
  }
  return joinWelcome(inner, myDeviceId);
}

/**
 * 3510dd: a Welcome from the house's node (its Olm line, kind
 * `mls_welcome_from_node`) — the node commits the group's membership while no
 * founder device is on. The caller (node-member-line.ts) opened it only from
 * the house's node with an active grant; here the shape and the house.
 */
export async function joinWelcomeFromHouseNode(inner: unknown, spaceId: string, myDeviceId: string): Promise<boolean> {
  if (!isMlsWelcomeInner(inner) || inner.spaceId !== spaceId) return false;
  return joinWelcome(inner, myDeviceId);
}

async function joinWelcome(inner: MlsWelcomeInner, myDeviceId: string): Promise<boolean> {
  try {
    const signal = await import('@/app/lib/signal');
    // 3301 (H2): the group runs on the store of the identity this device is in
    // that Haus — and only that identity may take the Welcome.
    const { hausSignalScope, hausDeviceId } = await import('@/app/lib/identities/haus-identity');
    if (myDeviceId !== hausDeviceId(inner.spaceId)) {
      console.warn('[mls/welcome] welcome for another identity of this device ignored', inner.spaceId);
      return false;
    }
    const { registrationId } = await signal.initializeSignal(hausSignalScope(inner.spaceId));
    // Dynamischer Import bricht den statischen Zyklus index ↔ group-manager.
    const { joinFromWelcome, hasGroupForSpace } = await import('./group-manager');
    // Idempotent: schon Mitglied (Welcome doppelt zugestellt / veraltete Epoch)
    // → kein zweiter Beitritt, kein zweiter PrivateKeyPackage-Konsum. Ein
    // bestehender State wird nie durch ein Welcome ersetzt.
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
