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

import { hausIdentity } from '@/app/lib/identities/haus-identity';

import { loadSpaces, memberHasDevice } from "@/app/lib/spaces-domain";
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
import { ensureAccountKeyCert, verifyAccountKeyChain } from "@/app/lib/account-key-cert";
import { signWithAccountKey } from "@/app/lib/account-key";
import {
  wrapFolderKeyForRecipient,
  unwrapFolderKey,
  type FolderKey,
} from "@/app/lib/space-cloud-folder-key";
import {
  accountIdFromAccountKey,
  createSpaceDownloadEntitlement,
  resolveSpaceDownloadSigner,
  verifySpaceDownloadEntitlement,
  type SpaceDownloadEntitlement,
} from "@/app/lib/space-download-signature";
import {
  readSpaceRecord,
  type SpaceIndexDownloadRecord,
} from "@/app/lib/space-cloud-index-sync";
import { placeLocal, readLocal, type LocalKey, type LocalPlacement, localKey } from "@/app/lib/local-store";
import { isFounderSender } from "@/app/lib/founder-acting";

/**
 * Der Eintrag aus dem Wolke-Index — direkt gelesen, NICHT über `space-downloads`.
 * Sonst entstünde ein Import-Ring (dort wird dieses Modul gebraucht, um den
 * Eintrags-Schlüssel beim Ablegen der Bytes zu sichern), und ein Ring bricht in
 * ESM nicht sichtbar, sondern als leerer Wert im Modul-Rumpf.
 */
function getSpaceDownload(entryId: string): SpaceIndexDownloadRecord | undefined {
  return readSpaceRecord<SpaceIndexDownloadRecord>('download', entryId);
}

/** UI-Reaktivität: feuert, wenn eine Berechtigung eingetroffen oder weg ist. */
export const ENTITLEMENTS_CHANGED_EVENT = 'aregoland-space-download-entitlements-changed';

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

/**
 * Obergrenze je Topf — NUR für die Töpfe, deren Inhalt sich neu holen lässt
 * (gehaltene Berechtigungen kommen mit der nächsten Anfrage wieder, gelernte
 * Konto-Schlüssel mit der nächsten Anfrage des Mitglieds). Ein Haus mit sehr
 * vielen Einträgen läuft sonst in den localStorage-Deckel; dort fällt lieber der
 * älteste Eintrag heraus.
 *
 * Die Eintrags-Schlüssel und der Merker des Ausstellers sind davon AUSGENOMMEN:
 * es gibt sie nur hier, und ein herausgefallener Schlüssel hieße, dass für
 * diese Datei nie wieder eine Berechtigung entsteht.
 */
const MAX_PER_STORE = 2000;

/** Töpfe ohne zweite Quelle: werden nie gekappt und nie über Unlesbares geschrieben. */
const IRREPLACEABLE = new Set<string>([KEYS_STORE, LEDGER_STORE]);

/**
 * Lesen über das Nachhol-Brett (`readLocal`): was der volle Speicher abgelehnt
 * hat, ist trotzdem der gemeinte Stand. `intact: false` heißt: es liegt etwas
 * da, das sich nicht als Liste lesen lässt.
 */
function readStore<T>(key: string): { rows: T[]; intact: boolean } {
  const raw = readLocal(key);
  if (!raw) return { rows: [], intact: true };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return { rows: [], intact: false };
    // Eine kaputte Zeile (kein Objekt) fällt weg, statt jeden Filter darunter
    // mit einem Zugriff auf `null` zu werfen.
    return { rows: parsed.filter((r): r is T => !!r && typeof r === 'object'), intact: true };
  } catch {
    return { rows: [], intact: false };
  }
}

function safeRead<T>(key: string): T[] {
  return readStore<T>(key).rows;
}

/**
 * Schreiben. `'refused'`: der Topf ist unersetzlich und liegt unlesbar da —
 * dann wird NICHT darüber geschrieben, sonst wäre aus einem Lesefehler ein
 * endgültiger Verlust geworden (alle Schlüssel weg, nur weil einmal etwas nicht
 * zu lesen war). Sonst sagt die Rückgabe, wo der Stand liegt.
 */
function safeWrite(key: LocalKey, list: unknown[]): LocalPlacement | 'refused' {
  if (IRREPLACEABLE.has(key) && !readStore(key).intact) {
    console.error('[space-download-entitlements] store unreadable, not overwritten', key);
    return 'refused';
  }
  const capped = !IRREPLACEABLE.has(key) && list.length > MAX_PER_STORE
    ? list.slice(list.length - MAX_PER_STORE)
    : list;
  return placeLocal(key, JSON.stringify(capped));
}

/** Liegt der Stand irgendwo, wo `readLocal` ihn wiederfindet? */
function landed(result: LocalPlacement | 'refused'): boolean {
  return result === 'stored' || result === 'shelved';
}

/** Der Schlüssel einer gebundenen Datei ließ sich auf diesem Gerät nicht ablegen. */
export class DownloadKeyNotStoredError extends Error {
  constructor() {
    super('space_download_key_not_stored');
    this.name = 'DownloadKeyNotStoredError';
  }
}

function dispatchChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(ENTITLEMENTS_CHANGED_EVENT));
}

function nowIso(): string { return new Date().toISOString(); }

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

// ── 1) Eintrags-Schlüssel beim Aussteller ────────────────────────────────────

interface StoredEntryKey {
  spaceId: string;
  entryId: string;
  keyId: string;
  /** Rohes AES-256-Material, base64. Liegt wie der Konto-Schlüssel lokal. */
  keyB64: string;
  createdAt: string;
}

/**
 * Den Schlüssel eines gebundenen Eintrags lokal ablegen (nur beim Aussteller).
 * Wirft {@link DownloadKeyNotStoredError}, wenn er danach nicht wieder lesbar
 * wäre — dann darf die Datei gar nicht erst hochgehen.
 */
export function storeDownloadEntryKey(spaceId: string, entryId: string, key: FolderKey): void {
  const all = safeRead<StoredEntryKey>(KEYS_STORE).filter(
    (k) => !(k.spaceId === spaceId && k.entryId === entryId && k.keyId === key.keyId),
  );
  all.push({
    spaceId, entryId, keyId: key.keyId,
    keyB64: b64Encode(key.keyBytes), createdAt: nowIso(),
  });
  if (!landed(safeWrite(KEYS_STORE, all))) throw new DownloadKeyNotStoredError();
}

/** Den abgelegten Schlüssel eines Eintrags, oder `null`. */
export function loadDownloadEntryKey(spaceId: string, entryId: string, keyId?: string): FolderKey | null {
  const hits = safeRead<StoredEntryKey>(KEYS_STORE).filter(
    (k) => k.spaceId === spaceId && k.entryId === entryId && (!keyId || k.keyId === keyId),
  );
  const best = hits.sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))[0];
  if (!best) return null;
  try {
    return { keyId: best.keyId, keyBytes: b64Decode(best.keyB64) };
  } catch {
    return null;
  }
}

/**
 * Zu welchen Einträgen dieses Hauses hier Schlüssel-Material liegt — Schlüssel,
 * Merker oder gehaltene Berechtigung. Grundlage des Nachräumens nach einer
 * Löschung, die ein anderes Gerät gemacht hat.
 */
export function listDownloadEntryIdsWithLocalMaterial(spaceId: string): string[] {
  const ids = new Set<string>();
  for (const k of safeRead<StoredEntryKey>(KEYS_STORE)) if (k.spaceId === spaceId && k.entryId) ids.add(k.entryId);
  for (const l of safeRead<LedgerEntry>(LEDGER_STORE)) if (l.spaceId === spaceId && l.entryId) ids.add(l.entryId);
  for (const e of safeRead<SpaceDownloadEntitlement>(HELD_STORE)) {
    if (e.space_id === spaceId && e.entry_id) ids.add(e.entry_id);
  }
  return Array.from(ids);
}

/** Beim Entfernen eines Eintrags: sein Schlüssel und sein Merker gehen mit. */
export function forgetDownloadEntry(spaceId: string, entryId: string): void {
  safeWrite(KEYS_STORE, safeRead<StoredEntryKey>(KEYS_STORE)
    .filter((k) => !(k.spaceId === spaceId && k.entryId === entryId)));
  safeWrite(LEDGER_STORE, safeRead<LedgerEntry>(LEDGER_STORE)
    .filter((l) => !(l.spaceId === spaceId && l.entryId === entryId)));
  safeWrite(HELD_STORE, safeRead<SpaceDownloadEntitlement>(HELD_STORE)
    .filter((e) => !(e.space_id === spaceId && e.entry_id === entryId)));
  dispatchChanged();
}

// ── 2) Merker des Ausstellers: wer ist berechtigt ────────────────────────────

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

/**
 * Jemanden für einen Eintrag berechtigen (Merker). Die eigentliche Zustellung
 * folgt sofort, wenn die Konto-Kennung schon bekannt ist, sonst bei der nächsten
 * Anfrage des Berechtigten — genau wie ein Ordner-Schlüssel, dessen Empfänger
 * noch nie online war.
 */
export function grantDownloadAccess(args: {
  spaceId: string;
  entryId: string;
  memberDeviceId: string;
  accountId?: string | null;
  expiresAt?: string | null;
}): boolean {
  const all = safeRead<LedgerEntry>(LEDGER_STORE);
  const idx = all.findIndex((l) => l.spaceId === args.spaceId && l.entryId === args.entryId
    && l.memberDeviceId === args.memberDeviceId);
  const next: LedgerEntry = {
    spaceId: args.spaceId,
    entryId: args.entryId,
    memberDeviceId: args.memberDeviceId,
    accountId: args.accountId ?? (idx >= 0 ? all[idx].accountId : null),
    grantedAt: idx >= 0 ? all[idx].grantedAt : nowIso(),
    expiresAt: args.expiresAt ?? null,
  };
  if (idx >= 0) all[idx] = next; else all.push(next);
  const ok = landed(safeWrite(LEDGER_STORE, all));
  dispatchChanged();
  return ok;
}

/**
 * Die Berechtigung wieder herausnehmen. Wirkt für KÜNFTIGE Zustellungen —
 * dasselbe „Recht entziehen wirkt für künftige Daten" wie bei den
 * Ordner-Schlüsseln. Wer den Eintrag schon geöffnet hat, hat ihn.
 */
export function revokeDownloadAccess(spaceId: string, entryId: string, memberDeviceId: string): boolean {
  const ok = landed(safeWrite(LEDGER_STORE, safeRead<LedgerEntry>(LEDGER_STORE)
    .filter((l) => !(l.spaceId === spaceId && l.entryId === entryId && l.memberDeviceId === memberDeviceId))));
  dispatchChanged();
  return ok;
}

/** Wer ist für diesen Eintrag im Merker? (Aussteller-Sicht, für die Oberfläche.) */
export function listDownloadGrants(spaceId: string, entryId: string): LedgerEntry[] {
  return safeRead<LedgerEntry>(LEDGER_STORE)
    .filter((l) => l.spaceId === spaceId && l.entryId === entryId);
}

// ── 3) Gehaltene Berechtigungen (Empfänger-Seite) ────────────────────────────

/** Alle Berechtigungen, die MEIN Konto in diesem Haus hält. */
export function listHeldEntitlements(spaceId: string): SpaceDownloadEntitlement[] {
  return safeRead<SpaceDownloadEntitlement>(HELD_STORE).filter((e) => e.space_id === spaceId);
}

/**
 * Die gehaltene Berechtigung für genau einen Eintrag, oder `null`. Mit `keyId`
 * nur eine, die auf DIESE Schlüssel-Generation lautet — eine ältere öffnet die
 * aktuelle Fassung nicht.
 */
export function loadHeldEntitlement(
  spaceId: string,
  entryId: string,
  keyId?: string | null,
): SpaceDownloadEntitlement | null {
  const hits = safeRead<SpaceDownloadEntitlement>(HELD_STORE)
    .filter((e) => e.space_id === spaceId && e.entry_id === entryId && (!keyId || e.key_id === keyId));
  return hits.sort((a, b) => (b.granted_at ?? '').localeCompare(a.granted_at ?? ''))[0] ?? null;
}

function storeHeldEntitlement(ent: SpaceDownloadEntitlement): void {
  const all = safeRead<SpaceDownloadEntitlement>(HELD_STORE);
  const idx = all.findIndex((e) => e.space_id === ent.space_id && e.entry_id === ent.entry_id
    && e.account_id === ent.account_id);
  // Eine später eintreffende ÄLTERE Berechtigung darf die neuere nicht ersetzen
  // (verspätete Zustellung, gleicher Schutz wie `cacheDelegation`).
  if (idx >= 0 && (Date.parse(all[idx].granted_at) || 0) >= (Date.parse(ent.granted_at) || 0)) return;
  if (idx >= 0) all[idx] = ent; else all.push(ent);
  safeWrite(HELD_STORE, all);
  dispatchChanged();
}

/**
 * Den Eintrags-Schlüssel aus MEINER Berechtigung auspacken. `null` heißt: keine
 * Berechtigung, sie passt nicht (Haus/Eintrag/Konto), sie ist abgelaufen oder
 * das Auspacken ist gescheitert. Der Aufrufer sagt dann ehrlich „du kannst das
 * nicht öffnen", statt einen kaputten Download zu starten.
 */
export async function loadMyDownloadKey(
  spaceId: string,
  entryId: string,
  /**
   * Die Schlüssel-Generation, die der Datensatz nennt (`entryKeyId`). Eine
   * Berechtigung auf eine ANDERE Generation öffnet diese Fassung nicht — dann
   * `null` statt eines Schlüssels, an dem das Aufmachen scheitert und der
   * Aufrufer die (heile) Ablage als „falsche Bytes" wegwirft.
   */
  expectedKeyId?: string | null,
): Promise<FolderKey | null> {
  const ent = loadHeldEntitlement(spaceId, entryId, expectedKeyId);
  if (!ent) return null;
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space?.founderId) return null;
  const account = await ensureAccountKey();
  if (!account?.privateKeyJwk) return null;
  // 1843: Die Freigabe kann noch auf einen ABGELÖSTEN eigenen Konto-Schlüssel
  // lauten — gekauft vor dem Entfernen eines Geräts. Dann öffnet sie dessen
  // privater Teil, der genau dafür auf diesem Gerät liegen geblieben ist.
  // Unterschrieben wird damit nichts.
  const own = await findOwnAccountKeyByFingerprint(ent.account_id);
  if (!own) return null;
  const ok = await verifySpaceDownloadEntitlement(ent, {
    spaceId,
    founderId: space.founderId,
    entryId,
    accountId: ent.account_id,
    knownDelegations: (space as { roleDelegations?: never[] }).roleDelegations ?? [],
    grandfathered: true,
  });
  if (!ok) return null;
  try {
    const key = await unwrapFolderKey(ent.wrapped_key, own.privateKeyJwk, ent.account_id);
    if (expectedKeyId && key.keyId !== expectedKeyId) return null;
    return key;
  } catch {
    return null;
  }
}

// ── Draht-Format ─────────────────────────────────────────────────────────────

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
  return !!payload && typeof payload === 'object'
    && (payload as { kind?: unknown }).kind === 'space-download-grant';
}

/** Signier-String der Anfrage — eigenes Präfix, wie überall in dieser Kette. */
function requestCanonical(spaceId: string, accountId: string, ts: string): string {
  return `space-download-req|${spaceId}|${accountId}|${ts}`;
}

// ── Zustellen ────────────────────────────────────────────────────────────────

export interface DistributeEntitlementResult {
  delivered: string[];
  /** Berechtigte, deren Konto-Kennung noch nicht bekannt ist — sie holen selbst. */
  pendingAccountUnknown: string[];
}

/**
 * Für alle im Merker Berechtigten eines Eintrags eine Berechtigung ausstellen
 * und zustellen. Wer noch keine bekannte Konto-Kennung hat, bleibt liegen und
 * bekommt sie mit seiner eigenen Anfrage — kein harter Fehler (dieselbe Regel
 * wie `skippedNoKey` bei den Ordner-Schlüsseln).
 */
export async function distributeDownloadEntitlements(
  spaceId: string,
  entryId: string,
): Promise<DistributeEntitlementResult> {
  const out: DistributeEntitlementResult = { delivered: [], pendingAccountUnknown: [] };
  const me = hausIdentity(spaceId)?.deviceId ?? '';
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!me || !space?.founderId) return out;
  const signer = await resolveSpaceDownloadSigner({
    spaceId, founderId: space.founderId,
    roleDelegations: (space as { roleDelegations?: unknown }).roleDelegations,
    myDeviceId: me,
  });
  if (!signer.allowed) return out;
  const entry = getSpaceDownload(entryId);
  if (!entry || entry.spaceId !== spaceId || entry.access !== 'bound') return out;
  const key = loadDownloadEntryKey(spaceId, entryId, entry.entryKeyId ?? undefined);
  if (!key) return out;   // Schlüssel liegt nicht hier — nichts auszustellen.

  for (const grant of listDownloadGrants(spaceId, entryId)) {
    if (!grant.accountId) { out.pendingAccountUnknown.push(grant.memberDeviceId); continue; }
    const pub = loadKnownAccountKey(spaceId, grant.accountId);
    if (!pub) { out.pendingAccountUnknown.push(grant.memberDeviceId); continue; }
    // 1843: Nie auf einen ABGELÖSTEN Konto-Schlüssel verpacken — den hält auch das
    // entfernte Gerät — und nie auf einen, um den gestritten wird (dessen
    // Gegen-Wechsel könnte er sein). Das Konto fragt unter seinem neuen
    // Schlüssel selbst an.
    if (await accountKeyUnusable(pub)) { out.pendingAccountUnknown.push(grant.memberDeviceId); continue; }
    const ent = await mintEntitlement({
      spaceId, entryId, founderId: space.founderId, key,
      accountId: grant.accountId, accountPublicKeyJwk: pub,
      expiresAt: grant.expiresAt, delegation: signer.delegation,
    });
    if (!ent) continue;
    sendSpaceSync(grant.memberDeviceId, {
      kind: 'space-download-grant', op: 'grant', space_id: spaceId, entitlement: ent, ts: nowIso(),
    } satisfies SpaceDownloadGrantMessage).catch(() => {});
    out.delivered.push(grant.memberDeviceId);
  }
  return out;
}

/** Ein Artefakt bauen: Schlüssel fürs Konto wrappen, dann unterschreiben. */
async function mintEntitlement(args: {
  spaceId: string;
  entryId: string;
  founderId: string;
  key: FolderKey;
  accountId: string;
  accountPublicKeyJwk: JsonWebKey;
  expiresAt: string | null;
  delegation: Parameters<typeof createSpaceDownloadEntitlement>[0]['delegation'];
}): Promise<SpaceDownloadEntitlement | null> {
  try {
    const wrapped = await wrapFolderKeyForRecipient(args.key, args.accountId, args.accountPublicKeyJwk);
    return await createSpaceDownloadEntitlement({
      spaceId: args.spaceId,
      entryId: args.entryId,
      accountId: args.accountId,
      accountPublicKeyJwk: args.accountPublicKeyJwk,
      keyId: args.key.keyId,
      wrappedKey: wrapped,
      expiresAt: args.expiresAt,
      founderId: args.founderId,
      delegation: args.delegation,
    });
  } catch {
    return null;
  }
}

// ── Gelernte Konto-Schlüssel ─────────────────────────────────────────────────
//
// Ein Haus-Mitglied ist nicht zwangsläufig ein Kontakt — sein Konto-Schlüssel
// steht also nirgends im Roster. Gelernt wird er dort, wo er authentisch
// belegt ankommt: in der eigenen Anfrage des Mitglieds, deren Kette gegen die
// authentifizierte Absender-Geräte-Id aufgeht. Das ist derselbe Beleg, auf dem
// jeder Nachweis dieser Kette steht (834) — geraten wird nichts.

const ACCOUNT_KEYS_STORE = localKey("aregoland_space_download_account_keys", {
  stays: "cache",
  why: "Gelernte Konto-Schlüssel von Mitgliedern, aus der nächsten Anfrage neu lernbar.",
});

interface KnownAccountKey {
  spaceId: string;
  accountId: string;
  deviceId: string;
  publicKeyJwk: JsonWebKey;
  learnedAt: string;
}

function loadKnownAccountKey(spaceId: string, accountId: string): JsonWebKey | null {
  return safeRead<KnownAccountKey>(ACCOUNT_KEYS_STORE)
    .find((k) => k.spaceId === spaceId && k.accountId === accountId)?.publicKeyJwk ?? null;
}

/** 1843: Abgelöst oder umstritten — darauf wird nichts mehr verpackt. */
async function accountKeyUnusable(pub: JsonWebKey): Promise<boolean> {
  return await isAccountKeyRetired(pub) || await isAccountKeyContested(pub);
}

/** 1843: Dasselbe über die Kennung — unbekannt heißt nein. */
async function accountKeyIdUnusable(spaceId: string, accountId: string): Promise<boolean> {
  const pub = loadKnownAccountKey(spaceId, accountId);
  return !!pub && await accountKeyUnusable(pub);
}

function rememberAccountKey(entry: KnownAccountKey): void {
  const all = safeRead<KnownAccountKey>(ACCOUNT_KEYS_STORE);
  const idx = all.findIndex((k) => k.spaceId === entry.spaceId && k.accountId === entry.accountId);
  if (idx >= 0) all[idx] = entry; else all.push(entry);
  safeWrite(ACCOUNT_KEYS_STORE, all);
}

// ── Anfragen (Empfänger-Seite) ───────────────────────────────────────────────

/**
 * Beim Öffnen des Download-Bereichs die eigenen Berechtigungen nachfragen —
 * an den Gründer und die Verwalter-Geräte, wie der Ordner-Schlüssel-Catch-up.
 * Fire-and-forget: sind sie offline, kommt die Antwort beim nächsten Mal.
 */
export async function requestDownloadEntitlements(spaceId: string): Promise<void> {
  const space = loadSpaces().find((s) => s.id === spaceId);
  const me = hausIdentity(spaceId)?.deviceId ?? '';
  if (!space?.founderId || !me) return;
  // 3301 (H2b): the account the Haus knows me as — a profile's own key there.
  const cert = await ensureAccountKeyCert({ allowTouch: false }, me);
  const account = furtherIdentityOfDevice(me) ? null : await ensureAccountKey();
  const pub = account?.publicKeyJwk ?? getAccountPublicKeyJwk(me);
  if (!pub) return;
  const accountId = await accountIdFromAccountKey(pub);
  if (!accountId) return;
  if (!cert) return;
  const identity = hausIdentity(spaceId);
  if (!identity?.publicKeyJwk) return;
  const ts = nowIso();
  const account_signature = await signWithAccountKey(requestCanonical(spaceId, accountId, ts), me);
  if (!account_signature) return;
  const message: SpaceDownloadGrantRequestMessage = {
    kind: 'space-download-grant',
    op: 'request',
    space_id: spaceId,
    account_id: accountId,
    account_public_key_jwk: pub,
    account_key_cert: cert,
    identity_public_key_jwk: identity.publicKeyJwk,
    account_signature,
    ts,
    ...(getAccountKeyLineage(me).length ? { account_key_lineage: getAccountKeyLineage(me) } : {}),
  };
  // Die Aussteller: der Gründer und die Verwalter-Geräte. Mehr braucht es nicht
  // — nur sie halten Eintrags-Schlüssel und dürfen unterschreiben.
  const targets = new Set<string>();
  if (!isFounderSender(space, me)) targets.add(space.founderId); // 3510ab: sendSpaceSync reaches its siblings (1221)
  for (const id of listIssuerDevices(spaceId)) if (id !== me) targets.add(id);
  for (const target of targets) sendSpaceSync(target, message).catch(() => {});
}

/** Gründer + Bevollmächtigte, aus dem lokal bekannten Stand des Hauses. */
function listIssuerDevices(spaceId: string): string[] {
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space) return [];
  const out = new Set<string>();
  if (space.founderId) out.add(space.founderId);
  const dels = (space as { roleDelegations?: Array<{ delegate_device_id?: string }> }).roleDelegations;
  for (const d of Array.isArray(dels) ? dels : []) {
    if (d?.delegate_device_id) out.add(d.delegate_device_id);
  }
  return Array.from(out);
}

// ── Empfang ──────────────────────────────────────────────────────────────────

/**
 * Eine eingetroffene Nachricht dieses Verfahrens verarbeiten.
 *
 *  - `grant`   — Berechtigung prüfen (Kette gegen den lokal-vertrauten Gründer,
 *                Konto muss MEINS sein) und ablegen.
 *  - `request` — als Aussteller antworten: Kette des Anfragenden prüfen, sein
 *                Konto lernen, den Merker nachführen und alles ausstellen, was
 *                ihm zusteht.
 *
 * `senderDeviceId` ist die libsignal-authentifizierte Absender-Id aus dem
 * Umschlag — sie ist das einzige, was der Absender nicht behaupten kann.
 */
export async function applyIncomingSpaceDownloadGrant(
  message: SpaceDownloadGrantSyncMessage,
  envelope: { spaceId: string; senderDeviceId: string },
): Promise<void> {
  const spaceId = envelope?.spaceId ?? '';
  const sender = (envelope?.senderDeviceId ?? '').trim();
  if (!spaceId || !sender || message.space_id !== spaceId) return;
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space?.founderId) return;
  // Haus-Grenze wie im Wolke-Index: wer hier nicht Mitglied ist, ändert nichts.
  const isMember = space.founderId === sender
    || (space.members ?? []).some(m => memberHasDevice(m, sender));
  if (!isMember) return;

  if (message.op === 'grant') {
    // 3301 (H2b): the grant is for the account the Haus knows me as.
    const me = hausIdentity(spaceId)?.deviceId ?? '';
    const furtherKey = furtherIdentityOfDevice(me) ? getAccountPublicKeyJwk(me) : null;
    const account = furtherKey ? { publicKeyJwk: furtherKey } : await ensureAccountKey();
    if (!account?.publicKeyJwk) return;
    const myAccountId = await accountIdFromAccountKey(account.publicKeyJwk);
    if (!myAccountId) return;
    const ok = await verifySpaceDownloadEntitlement(message.entitlement, {
      spaceId,
      founderId: space.founderId,
      accountId: myAccountId,
      knownDelegations: (space as { roleDelegations?: never[] }).roleDelegations ?? [],
    });
    if (!ok) return;
    storeHeldEntitlement(message.entitlement);
    return;
  }

  if (message.op === 'request') {
    await respondToEntitlementRequest(message, spaceId, sender);
  }
}

/**
 * Aussteller-Seite der Anfrage. Antwortet NUR mit dem, was im eigenen Merker
 * steht — nicht mit dem, was der Anfragende behauptet. Das ist dieselbe Regel
 * wie bei den Verwalter-Nachweisen (`respondToDelegationRequest`): der Merker
 * ist die Bedingung, die auch der Entzug trifft; nach ihr zu antworten macht den
 * Entzug über die Anfrage unaushebelbar.
 */
async function respondToEntitlementRequest(
  message: SpaceDownloadGrantRequestMessage,
  spaceId: string,
  sender: string,
): Promise<void> {
  const me = hausIdentity(spaceId)?.deviceId ?? '';
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!me || !space?.founderId) return;
  const signer = await resolveSpaceDownloadSigner({
    spaceId, founderId: space.founderId,
    roleDelegations: (space as { roleDelegations?: unknown }).roleDelegations,
    myDeviceId: me,
  });
  if (!signer.allowed) return;   // Ich stelle nichts aus → ich antworte nicht.

  // Die Kette: hasht die Absender-Geräte-Id auf ihren Identitäts-Schlüssel,
  // beglaubigt der den mitgeschickten Konto-Schlüssel, und hat genau der die
  // Anfrage unterschrieben? Erst danach glauben wir „Gerät X = Konto K".
  if (typeof message.account_id !== 'string' || !message.account_id) return;
  if ((await accountIdFromAccountKey(message.account_public_key_jwk)) !== message.account_id) return;
  // 1843: erst die Kette lernen — dann fällt eine Anfrage unter einem abgelösten
  // Schlüssel in der Kette durch, und ein Nachfolger wird unten erkannt.
  await absorbAccountKeySuccessions(message.account_key_lineage, sender);
  const chainOk = await verifyAccountKeyChain({
    senderDeviceId: sender,
    identityPublicKeyJwk: message.identity_public_key_jwk,
    accountKeyJwk: message.account_public_key_jwk,
    accountKeyCert: message.account_key_cert,
    payload: requestCanonical(spaceId, message.account_id, message.ts),
    accountSignature: message.account_signature,
  });
  if (!chainOk) return;
  rememberAccountKey({
    spaceId, accountId: message.account_id, deviceId: sender,
    publicKeyJwk: message.account_public_key_jwk, learnedAt: nowIso(),
  });

  // Alles, was diesem Konto (oder diesem Gerät) laut Merker zusteht. Der Merker
  // wird dabei auf die Konto-Kennung nachgeführt — ab dann greift er auch nach
  // einem Geräte-Wechsel.
  const mine: LedgerEntry[] = [];
  for (const l of safeRead<LedgerEntry>(LEDGER_STORE)) {
    if (l.spaceId !== spaceId) continue;
    const bySelf = l.memberDeviceId === sender;
    // 1843: berechtigt unter einer ALTEN Konto-Kennung, deren EINZIGER Nachfolger
    // jetzt anfragt. Mehrdeutig (ein entferntes Gerät hat selbst gewechselt) →
    // nichts: dann fragt das Mitglieds-Gerät selbst, und das trifft zu.
    const successor = !!l.accountId && l.accountId !== message.account_id
      && await judgeAccountKeyAgainstPin(l.accountId, message.account_public_key_jwk, message.account_key_lineage) === "successor";
    if (l.accountId !== message.account_id && !bySelf && !successor) continue;
    mine.push(l);
    // Der Merker folgt dem Konto auf die neue Kennung: als eindeutiger Nachfolger —
    // oder wenn das Mitglieds-Gerät SELBST fragt und die gemerkte Kennung
    // abgelöst oder umstritten ist (dann gilt, was das Mitglied jetzt vorzeigt).
    const stale = bySelf && !!l.accountId && l.accountId !== message.account_id
      && await accountKeyIdUnusable(spaceId, l.accountId);
    if (successor || stale) {
      grantDownloadAccess({
        spaceId, entryId: l.entryId, memberDeviceId: l.memberDeviceId,
        accountId: message.account_id, expiresAt: l.expiresAt,
      });
    }
  }
  if (!mine.length) return;
  for (const grant of mine) {
    if (!grant.accountId) {
      grantDownloadAccess({
        spaceId, entryId: grant.entryId, memberDeviceId: grant.memberDeviceId,
        accountId: message.account_id, expiresAt: grant.expiresAt,
      });
    }
    const entry = getSpaceDownload(grant.entryId);
    if (!entry || entry.spaceId !== spaceId || entry.access !== 'bound') continue;
    const key = loadDownloadEntryKey(spaceId, grant.entryId, entry.entryKeyId ?? undefined);
    if (!key) continue;
    const ent = await mintEntitlement({
      spaceId, entryId: grant.entryId, founderId: space.founderId, key,
      accountId: message.account_id, accountPublicKeyJwk: message.account_public_key_jwk,
      expiresAt: grant.expiresAt, delegation: signer.delegation,
    });
    if (!ent) continue;
    sendSpaceSync(sender, {
      kind: 'space-download-grant', op: 'grant', space_id: spaceId, entitlement: ent, ts: nowIso(),
    } satisfies SpaceDownloadGrantMessage).catch(() => {});
  }
}
