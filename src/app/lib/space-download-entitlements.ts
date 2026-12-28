/**
 * Aregoland — Berechtigungen für gebundene Download-Einträge (Card 6.94).
 *
 * Ein gebundener Eintrag (`access: 'bound'`) liegt verschlüsselt im Speicher des
 * Hauses. Öffnen kann ihn nur, wer eine vom Haus unterschriebene Berechtigung
 * auf sein KONTO hat — kein Geräte-Merkmal (**Vorgabe des Deckblatts**). Dieses
 * Modul hält drei Dinge zusammen:
 *
 *  1. **Die Ablage des Eintrags-Schlüssels beim Aussteller.** Wer eine gebundene
 *     Datei einstellt, erzeugt ihren Schlüssel; ohne ihn könnte er später keine
 *     weitere Berechtigung mehr ausstellen. Er liegt in einem EIGENEN Topf —
 *     ausdrücklich NICHT im Ordner-Schlüssel-Cache der Haus-Wolke: aus dem
 *     verteilt `redistributeFolderKeysToMember` beim Beitritt alles raum-weite
 *     an jedes neue Mitglied, und ein Eintrags-Schlüssel gehört genau NICHT
 *     dorthin (er ist die Bindung selbst).
 *
 *  2. **Der Merker des Ausstellers**, wer berechtigt ist. Ein Gründer wählt
 *     Menschen aus, keine Konto-Fingerabdrücke — der Merker führt deshalb beides:
 *     das Mitglied, das gemeint war, und (sobald bekannt) die Konto-Kennung.
 *     Wechselt jemand das Gerät, greift die Konto-Kennung weiter.
 *
 *  3. **Die Zustellung P2P** über die Haus-Sync, wie die Ordner-Schlüssel (418f)
 *     und die Verwalter-Nachweise (418w). Kein Server hält Berechtigungen oder
 *     Schlüssel-Blobs vor (**S2**); wer offline war, holt sie beim nächsten
 *     Öffnen mit einer Anfrage nach.
 *
 * WARUM DIE BERECHTIGUNG NICHT IM INDEX WANDERT: der Wolke-Index geht als
 * Schnappschuss an ALLE Mitglieder. Eine Berechtigungs-Liste dort hieße, dass
 * jedes Mitglied sieht, wer was hat — bei einer Bibliothek (1081) wäre das eine
 * Personen-Liste, die niemand bestellt hat. Die Berechtigung geht darum 1:1 an
 * ihr Konto, so wie ein Ordner-Schlüssel 1:1 an seinen Leser geht.
 *
 * ENTZUG: wie bei den Vollmachten (6.76) über das AUSSTELLEN, nicht über einen
 * Widerruf — aus dem Merker gestrichen heißt: keine neue Berechtigung mehr.
 * Eine schon zugestellte gilt weiter, solange ihr `expires_at` es hergibt. Der
 * Regelfall ist `null` (unbefristet): wer etwas bekommen hat, soll es behalten;
 * ein Ablauf, der jemandem sein Werkzeug wieder wegnimmt, wäre das Gegenteil von
 * dem, wofür es Aregoland gibt. Wer trotzdem befristen will, gibt eine Frist an.
 */

/*
 * 4015c: the pots, the ledger, the held entitlements and every decision of
 * handing out, asking, answering, taking in and opening run on the core
 * (`core/src/cards/house/download_grants.rs`, card 6 6.141 part 8c, start
 * module). This file answers what only the web has — card 10's records, the
 * wrapping and unwrapping of a key, the account key and its lineage, the
 * asker's chain, the signing steps (`roleRules`) — and sends what the core
 * says and tells the screen.
 */

import { hausIdentity } from '@/app/lib/identities/haus-identity';

import { sendSpaceSync } from "@/app/lib/spaces-api";
import { ensureAccountKey, findOwnAccountKeyByFingerprint, getAccountKeyLineage, getAccountPublicKeyJwk } from "@/app/lib/account-key";
import { furtherIdentityOfDevice } from "@/app/lib/identities/keys";
import {
  absorbAccountKeySuccessions,
  isAccountKeyContested,
  isAccountKeyRetired,
  judgeAccountKeyAgainstPin,
  type AccountKeySuccession,
} from "@/app/lib/account-key-lineage";
import { verifyAccountKeyChain } from "@/app/lib/account-key-cert";
import {
  wrapFolderKeyForRecipient,
  unwrapFolderKey,
  type FolderKey,
} from "@/app/lib/space-cloud-folder-key";
import { type SpaceDownloadEntitlement } from "@/app/lib/space-download-signature";
import { readSpaceRecord } from "@/app/lib/space-cloud-index-sync";
import { localKey } from "@/app/lib/local-store";
import { roleRules } from "@/app/lib/space-role-signature";
import { houseRoles, houseRolesAct, houseRolesAsync, houseText as T, type HouseSyncRules } from "@/app/lib/core/house-core";

/**
 * The wire of this module (4015c): every grant and request goes out here, so a
 * test can record what would be sent instead of sending it.
 */
export const grantTransport = {
  send: (to: string, msg: { space_id: string }, opts?: { still?: boolean }): Promise<unknown> => sendSpaceSync(to, msg, opts),
};

/** UI-Reaktivität: feuert, wenn eine Berechtigung eingetroffen oder weg ist. */
export const ENTITLEMENTS_CHANGED_EVENT = 'aregoland-space-download-entitlements-changed';

// The pots — read and written by the core; declared here for their doors.
const KEYS_STORE = localKey("aregoland_space_download_keys", {
  stays: "secret",
  why: "Roher Schlüssel eines gebundenen Eintrags, der nur beim ausstellenden Gerät liegt.",
});
const LEDGER_STORE = localKey("aregoland_space_download_grants", {
  stays: "unserved",
  why: "Wer berechtigt ist, merkt sich nur das ausstellende Gerät; seine anderen Geräte wissen es nicht.",
});
const HELD_STORE = localKey("aregoland_space_download_entitlements", {
  travels: "sender",
  how: "Der Aussteller stellt die unterschriebene Berechtigung zu; jedes Gerät fragt beim Öffnen selbst nach.",
});
const ACCOUNT_KEYS_STORE = localKey("aregoland_space_download_account_keys", {
  stays: "cache",
  why: "Gelernte Konto-Schlüssel von Mitgliedern, aus der nächsten Anfrage neu lernbar.",
});
void KEYS_STORE;
void LEDGER_STORE;
void HELD_STORE;
void ACCOUNT_KEYS_STORE;

/** Der Schlüssel einer gebundenen Datei ließ sich auf diesem Gerät nicht ablegen. */
export class DownloadKeyNotStoredError extends Error {
  constructor() {
    super('space_download_key_not_stored');
    this.name = 'DownloadKeyNotStoredError';
  }
}

/** What an op of the core answers beside its value: the screen's events and the packets to send. */
interface Done<R> {
  ret?: R;
  events: number;
  send: Array<[string, { space_id: string }]>;
}

/** `still` (7182): what goes out wakes nobody. */
function after<R>(done: Done<R>, still = false): R {
  for (let i = 0; i < done.events; i++) {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(ENTITLEMENTS_CHANGED_EVENT));
  }
  for (const [to, msg] of done.send) grantTransport.send(to, msg, still ? { still: true } : undefined).catch(() => {});
  return done.ret as R;
}

function b64Encode(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function b64Decode(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** A key as the core holds it, back as a `FolderKey` (`null` when it does not decode). */
function folderKey(k: { keyId: string; keyB64: string } | null | undefined): FolderKey | null {
  if (!k) return null;
  try {
    return { keyId: k.keyId, keyBytes: b64Decode(k.keyB64) };
  } catch {
    return null;
  }
}

const json = (v: unknown) => (v === undefined || v === null ? null : JSON.stringify(v));

/** What only the web has, answered for the core. */
const RULES: HouseSyncRules = {
  ...roleRules,
  record: (kind: string, id: string) => T(readSpaceRecord(kind as never, id)) ?? null,
  wrap: async (keyId: string, keyB64: string, accountId: string, pub: JsonWebKey) => {
    try {
      return await wrapFolderKeyForRecipient({ keyId, keyBytes: b64Decode(keyB64) }, accountId, pub);
    } catch {
      return null;
    }
  },
  unusable: async (pub: JsonWebKey) => await isAccountKeyRetired(pub) || await isAccountKeyContested(pub),
  successor: async (pinned: string, pub: JsonWebKey, lineage: AccountKeySuccession[] | undefined) =>
    (await judgeAccountKeyAgainstPin(pinned, pub, lineage)) === "successor",
  absorb: async (lineage: unknown, sender: string) => { await absorbAccountKeySuccessions(lineage, sender); return null; },
  requestChain: (sender: string, identity: JsonWebKey, account: JsonWebKey, cert: string, payload: string, sig: string) =>
    verifyAccountKeyChain({ senderDeviceId: sender, identityPublicKeyJwk: identity, accountKeyJwk: account, accountKeyCert: cert, payload, accountSignature: sig }),
  // 3301 (H2b): the account the Haus knows me as — a profile's own key there.
  myAccount: async (me: string) => {
    const furtherKey = furtherIdentityOfDevice(me) ? getAccountPublicKeyJwk(me) : null;
    return json(furtherKey ?? (await ensureAccountKey())?.publicKeyJwk);
  },
  requestAccount: async (me: string) => {
    const account = furtherIdentityOfDevice(me) ? null : await ensureAccountKey();
    return json(account?.publicKeyJwk ?? getAccountPublicKeyJwk(me));
  },
  lineage: (me: string) => getAccountKeyLineage(me),
  ownAccount: async () => !!(await ensureAccountKey())?.privateKeyJwk,
  // 1843: the entitlement may still name a RETIRED own account key — its private half stayed here for this.
  ownKey: async (accountId: string) => !!(await findOwnAccountKeyByFingerprint(accountId)),
  unwrap: async (wrapped: string, accountId: string) => {
    try {
      const own = await findOwnAccountKeyByFingerprint(accountId);
      if (!own) return null;
      const key = await unwrapFolderKey(wrapped, own.privateKeyJwk, accountId);
      return { keyId: key.keyId, keyB64: b64Encode(key.keyBytes) };
    } catch {
      return null;
    }
  },
};

const ask = <R>(op: string, args: Record<string, string | undefined>): R => houseRoles<Done<R>>(op, args, RULES).ret as R;
const act = <R>(op: string, args: Record<string, string | undefined>): R => after(houseRolesAct<Done<R>>(op, args, RULES));
const me = (spaceId: string) => T(hausIdentity(spaceId)?.deviceId ?? '');

// ── 1) the issuer's entry keys ───────────────────────────────────────────────

/**
 * Lay the key of a bound entry down here (the issuer only). Throws
 * {@link DownloadKeyNotStoredError} when it would not read back — then the
 * file must not go up at all.
 */
export function storeDownloadEntryKey(spaceId: string, entryId: string, key: FolderKey): void {
  if (!act<boolean>('storeDownloadEntryKey', { spaceId: T(spaceId), entryId: T(entryId), keyId: T(key.keyId), keyB64: T(b64Encode(key.keyBytes)) })) {
    throw new DownloadKeyNotStoredError();
  }
}

/** The stored key of an entry (the newest, or of the generation `keyId`), or `null`. */
export function loadDownloadEntryKey(spaceId: string, entryId: string, keyId?: string): FolderKey | null {
  return folderKey(ask('loadDownloadEntryKey', { spaceId: T(spaceId), entryId: T(entryId), keyId: T(keyId) }));
}

/** The entries of this house with key material here — key, ledger or held entitlement. */
export function listDownloadEntryIdsWithLocalMaterial(spaceId: string): string[] {
  return ask('listDownloadEntryIdsWithLocalMaterial', { spaceId: T(spaceId) });
}

/** On removing an entry: its key, its ledger and what is held go with it. */
export function forgetDownloadEntry(spaceId: string, entryId: string): void {
  act('forgetDownloadEntry', { spaceId: T(spaceId), entryId: T(entryId) });
}

// ── 2) the issuer's ledger ───────────────────────────────────────────────────

interface LedgerEntry {
  spaceId: string;
  entryId: string;
  /** Das Mitglied, das gemeint war (so wählt der Gründer aus). */
  memberDeviceId: string;
  /** Die Konto-Kennung, sobald sie bekannt ist — sie überlebt den Geräte-Wechsel. */
  accountId: string | null;
  grantedAt: string;
  expiresAt: string | null;
}

/** Entitle someone for an entry (the ledger); handing out follows once the account is known. */
export function grantDownloadAccess(args: {
  spaceId: string;
  entryId: string;
  memberDeviceId: string;
  accountId?: string | null;
  expiresAt?: string | null;
}): boolean {
  return act('grantDownloadAccess', { args: T(args) });
}

/** Take the entitlement out again — for what is handed out NEXT. */
export function revokeDownloadAccess(spaceId: string, entryId: string, memberDeviceId: string): boolean {
  return act('revokeDownloadAccess', { spaceId: T(spaceId), entryId: T(entryId), memberDeviceId: T(memberDeviceId) });
}

/** Who stands in the ledger for this entry (the issuer's view, for the screen). */
export function listDownloadGrants(spaceId: string, entryId: string): LedgerEntry[] {
  return ask('listDownloadGrants', { spaceId: T(spaceId), entryId: T(entryId) });
}

// ── 3) held entitlements ─────────────────────────────────────────────────────

/** Every entitlement MY account holds in this house. */
export function listHeldEntitlements(spaceId: string): SpaceDownloadEntitlement[] {
  return ask('listHeldEntitlements', { spaceId: T(spaceId) });
}

/** The held entitlement for one entry (with `keyId`: only of THAT generation), or `null`. */
export function loadHeldEntitlement(
  spaceId: string,
  entryId: string,
  keyId?: string | null,
): SpaceDownloadEntitlement | null {
  return ask('loadHeldEntitlement', { spaceId: T(spaceId), entryId: T(entryId), keyId: T(keyId) });
}

/**
 * Unpack the entry key from MY entitlement. `null`: none held, it does not fit,
 * it ran out, or unpacking failed — the caller then says honestly „you cannot
 * open this".
 */
export async function loadMyDownloadKey(
  spaceId: string,
  entryId: string,
  /** The key generation the record names (`entryKeyId`); another one opens nothing. */
  expectedKeyId?: string | null,
): Promise<FolderKey | null> {
  const done = await houseRolesAsync<Done<{ keyId: string; keyB64: string } | null>>('loadMyDownloadKey', { spaceId: T(spaceId), entryId: T(entryId), expectedKeyId: T(expectedKeyId) }, RULES);
  return folderKey(done.ret);
}

// ── the wire ─────────────────────────────────────────────────────────────────

/** Zustellung: ein unterschriebenes Artefakt an genau ein Konto. */
export interface SpaceDownloadGrantMessage {
  kind: 'space-download-grant';
  op: 'grant';
  space_id: string;
  entitlement: SpaceDownloadEntitlement;
  ts: string;
}

/**
 * Catch-up-Anfrage: „ich bin dieses Konto, gib mir meine Berechtigungen".
 * Sie trägt den öffentlichen Konto-Schlüssel MIT Beglaubigung und eine
 * Unterschrift darüber — der Aussteller prüft die Kette gegen die
 * authentifizierte Absender-Geräte-Id und weiß danach sicher, welches Konto
 * hinter diesem Gerät steht. Ohne diese Bindung könnte ein Mitglied ein fremdes
 * Konto behaupten; die Antwort wäre zwar für dessen Schlüssel gewrappt und damit
 * unlesbar, aber der Merker würde eine falsche Konto-Kennung lernen.
 */
export interface SpaceDownloadGrantRequestMessage {
  kind: 'space-download-grant';
  op: 'request';
  space_id: string;
  account_id: string;
  account_public_key_jwk: JsonWebKey;
  account_key_cert: string;
  identity_public_key_jwk: JsonWebKey;
  account_signature: string;
  ts: string;
  /**
   * 1843: Die Nachfolge-Kette des Konto-Schlüssels, außerhalb der Unterschrift.
   * Mit ihr erkennt der Aussteller, dass ein Konto, das er unter einer ALTEN
   * Kennung berechtigt hat, jetzt unter dieser anfragt.
   */
  account_key_lineage?: AccountKeySuccession[];
}

export type SpaceDownloadGrantSyncMessage =
  | SpaceDownloadGrantMessage
  | SpaceDownloadGrantRequestMessage;

/** True, wenn ein entschlüsselter Sync-Payload zu diesem Verfahren gehört. */
export function isSpaceDownloadGrantMessage(payload: unknown): payload is SpaceDownloadGrantSyncMessage {
  return ask('isSpaceDownloadGrantMessage', { payload: T(payload) });
}

// ── handing out ──────────────────────────────────────────────────────────────

export interface DistributeEntitlementResult {
  delivered: string[];
  /** Berechtigte, deren Konto-Kennung noch nicht bekannt ist — sie holen selbst. */
  pendingAccountUnknown: string[];
}

/**
 * Hand an entitlement to everyone in the ledger of an entry. Whose account is
 * not known yet waits and gets it with his own request.
 */
export async function distributeDownloadEntitlements(
  spaceId: string,
  entryId: string,
): Promise<DistributeEntitlementResult> {
  return after(await houseRolesAsync<Done<DistributeEntitlementResult>>('distributeDownloadEntitlements', { spaceId: T(spaceId), entryId: T(entryId), me: me(spaceId) }, RULES));
}

// ── asking ───────────────────────────────────────────────────────────────────

/**
 * On opening the download area, ask for my own entitlements — of the founder
 * and the delegates. Fire-and-forget: offline ones answer next time. `still`
 * (7182): the ask wakes nobody.
 */
export async function requestDownloadEntitlements(spaceId: string, opts: { still?: boolean } = {}): Promise<void> {
  after(await houseRolesAsync<Done<undefined>>('requestDownloadEntitlements', { spaceId: T(spaceId), me: me(spaceId) }, RULES), opts.still);
}

// ── receiving ────────────────────────────────────────────────────────────────

/**
 * Take an incoming message of this kind: a `grant` is checked and held, a
 * `request` is answered as issuer. `senderDeviceId` is the envelope's
 * authenticated sender — the one thing the sender cannot claim.
 */
export async function applyIncomingSpaceDownloadGrant(
  message: SpaceDownloadGrantSyncMessage,
  envelope: { spaceId: string; senderDeviceId: string },
): Promise<void> {
  const spaceId = typeof envelope?.spaceId === 'string' ? envelope.spaceId : '';
  // Only an ask is answered here, and whoever asked is awake: the copies for their further devices wake none of those (7182).
  after(await houseRolesAsync<Done<undefined>>('applyIncomingSpaceDownloadGrant', { message: T(message), envelope: T(envelope), me: me(spaceId) }, RULES, true), true);
}
