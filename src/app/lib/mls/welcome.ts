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

import { houseRoles, houseText as T } from '@/app/lib/core/house-core';
import { logDiag, shortId } from '@/app/lib/diagnostics';
import { welcomeHoldAdd, welcomeHoldExpired, welcomeJoinGate, welcomeTakeGate, welcomeVerdictAct } from './welcome-hold';
/*
 * 4018a: the Welcome's form and its sender's verdict are the core's (`core/src/cards/house/mls_group.rs`, card 6 6.141 part 11,
 * start module); the hold, the join, the Signal store and the MLS state stay here.
 */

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
  return houseRoles<boolean>('isMlsWelcomeInner', { value: T(value) });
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
// 5986e: the hold's time and size, and what each verdict leads to, are the core's (`welcome-hold.ts`).

type SenderVerdict = 'founder' | 'not-founder' | 'unknown-space';

/**
 * The switch and its commits run on the device acting for the founder
 * (`shouldRunSwitch`, 3510ac: any founder device, one at a time) — so the
 * sender is the founder device or a sibling in the founder's member entry
 * (`isFounderSender`, the account-signed device proof checked on the way in).
 */
export async function judgeWelcomeSender(spaceId: string, senderDeviceId: string): Promise<SenderVerdict> { // exported as a test seam (3510ac)
  const { readLocal } = await import('@/app/lib/local-store');
  return houseRoles<SenderVerdict>('welcomeSenderVerdict', { spacesText: T(readLocal(SPACES_KEY) ?? undefined), spaceId: T(spaceId), senderDeviceId: T(senderDeviceId) });
}

interface HeldWelcome { inner: MlsWelcomeInner; myDeviceId: string; senderDeviceId: string; until: number }
const held: HeldWelcome[] = [];
let unsubscribeHeld: (() => void) | null = null;

async function holdUntilHouseKnown(item: Omit<HeldWelcome, 'until'>): Promise<void> {
  const plan = welcomeHoldAdd(held.map((h) => [h.inner.spaceId, h.senderDeviceId]), item.inner.spaceId, item.senderDeviceId, Date.now());
  if (plan.replace >= 0) held.splice(plan.replace, 1);
  held.push({ ...item, until: plan.until });
  held.splice(0, plan.shift);
  if (unsubscribeHeld) return;
  const { subscribeSpacesChanged } = await import('@/app/lib/spaces-events');
  unsubscribeHeld = subscribeSpacesChanged(() => { void retryHeld(); });
}

async function retryHeld(): Promise<void> {
  const now = Date.now();
  const due = held.splice(0, held.length);
  for (const h of due) {
    if (welcomeHoldExpired(h.until, now)) continue;
    const act = welcomeVerdictAct(await judgeWelcomeSender(h.inner.spaceId, h.senderDeviceId), true);
    if (act === 'hold') { held.push(h); continue; }
    if (act === 'join') await joinWelcome(h.inner, h.myDeviceId);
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
  if (!welcomeTakeGate({ shapeOk: isMlsWelcomeInner(inner), from: 'pair', senderDeviceId })) return false;
  try {
    const act = welcomeVerdictAct(await judgeWelcomeSender(inner.spaceId, senderDeviceId), false);
    if (act === 'ignore') {
      console.warn('[mls/welcome] welcome from a non-founder ignored', inner.spaceId);
      return false;
    }
    if (act === 'hold') {
      await holdUntilHouseKnown({ inner, myDeviceId, senderDeviceId });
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
  const shapeOk = isMlsWelcomeInner(inner);
  if (!welcomeTakeGate({ shapeOk, from: 'node', innerSpaceId: shapeOk ? inner.spaceId : undefined, spaceId }) || !shapeOk) return false;
  return joinWelcome(inner, myDeviceId);
}

async function joinWelcome(inner: MlsWelcomeInner, myDeviceId: string): Promise<boolean> {
  try {
    const signal = await import('@/app/lib/signal');
    // 3301 (H2): the group runs on the store of the identity this device is in
    // that Haus — and only that identity may take the Welcome.
    const { hausSignalScope, hausDeviceId } = await import('@/app/lib/identities/haus-identity');
    if (welcomeJoinGate({ at: 'identity', myDeviceId, houseDeviceId: hausDeviceId(inner.spaceId) }) === 'other-identity') {
      console.warn('[mls/welcome] welcome for another identity of this device ignored', inner.spaceId);
      return false;
    }
    const { registrationId } = await signal.initializeSignal(hausSignalScope(inner.spaceId));
    // Dynamischer Import bricht den statischen Zyklus index ↔ group-manager.
    const { joinFromWelcome, hasGroupForSpace } = await import('./group-manager');
    // Idempotent: schon Mitglied (Welcome doppelt zugestellt / veraltete Epoch)
    // → kein zweiter Beitritt, kein zweiter PrivateKeyPackage-Konsum. Ein
    // bestehender State wird nie durch ein Welcome ersetzt.
    if (welcomeJoinGate({ at: 'group', hasGroup: await hasGroupForSpace(inner.spaceId, registrationId) }) === 'held') return true;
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
    // 7095: said where it can be read — a build carries no console lines.
    logDiag('connection', 'mls:welcome-failed', `house=${shortId(inner.spaceId)} ${err instanceof Error ? err.message.slice(0, 80) : ''}`);
    return false;
  }
}
