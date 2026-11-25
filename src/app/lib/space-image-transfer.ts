/**
 * Haus-Bilder (Icon + Custom-Emoji-Bündel) über den Objekt-Speicher statt
 * inline im Raum-Sync.
 *
 * Vorher reisten Icon-dataURL und alle Emoji-dataURLs als Base64 in JEDEM
 * `buildSyncPayload` mit — an jeden Empfänger einzeln, bei jedem Sync. Ein
 * Alltags-Haus (Icon + 5 Emojis) trug damit ~110 KB Bilder pro Sync; bis zur
 * Rohr-Reparatur (Sync-Größengrenze) kam so ein Sync gar nicht erst an.
 *
 * Jetzt gilt dasselbe Muster wie beim Aufgaben-Nachweis (room-task-attachments):
 * Die Bytes liegen clientseitig AES-GCM-256-verschlüsselt im Haus-Anhang-Speicher
 * (Weg A/B) — nur Verweis + Schlüssel + IV reisen im Sync
 * (`spaceImages`-Feld, Datenmodell in space-image-refs.ts). Der Server sieht
 * weder Klartext noch Schlüssel und führt keinen Index.
 *
 * Empfänger-Seite: `ensureSpaceImagesLoaded` lädt einen Stand GENAU EINMAL
 * nach (Ref-Vergleich über den storageKey) und schreibt ihn in die
 * BESTEHENDEN lokalen Stores (Appearance-localStorage bzw. Emoji-Store) — die
 * gesamte Render-Logik bleibt unangetastet, localStorage ist der Cache.
 * Fehlversuche (keine Brücke online, Netz) lassen den Loaded-Merker stehen,
 * sodass der nächste Anstoß (Sync, Haus-Liste-Mount) erneut versucht — mit
 * wachsendem Abstand pro storageKey (in-memory). Ein Stand, der dauerhaft
 * scheitert (Entschlüsselung, Größen-Deckel, verworfener Inhalt), wird als
 * `iconFailedKey`/`emojiFailedKey` vermerkt und erst mit einer neuen Ref
 * wieder versucht.
 *
 * Löschen: Beim Ersetzen/Entfernen wird das alte Objekt NUR gelöscht, wenn
 * dieses Gerät es selbst hochgeladen hat (`ownKeys` im Ref-Store). Eine per
 * Sync empfangene Ref ist vom Sender bestimmt und wird nie gelöscht (sonst
 * könnte sie ein fremdes Haus-Objekt treffen); deren Bytes bleiben als Waise.
 *
 * OHNE eigenen Speicher (3475): Aregoland speichert nichts von Häusern. Hat das
 * Haus keinen Anhang-Speicher, lehnt der Upload ab (HouseStorageMissingError),
 * bevor etwas gespeichert ist — die Oberfläche fragt `spaceHasAttachmentStorage`
 * schon vor dem Bild-Wählen. Eine Alt-Ref ohne `provider` lag im früheren
 * Plattform-Eimer: sie gilt als dauerhaft nicht ladbar (kein Hängen), und der
 * Gründer lädt sein lokales Bild neu hoch, sobald das Haus einen Speicher hat.
 *
 * Emojis reisen als EIN Bündel-Objekt (JSON aller Emojis, verschlüsselt):
 * der Picker zeigt immer alle auf einmal, und pro Objekt kostet der Relay-Weg
 * (Weg B) einen Brücken-Handshake — 200 Einzelabrufe wären unbrauchbar.
 */

import {
  generateKey,
  exportKeyB64,
  importKeyB64,
  encryptBlob,
  decryptBlob,
  bytesToBase64,
  base64ToBytes,
  HouseStorageMissingError,
  AttachmentBridgeUnavailableError,
} from '@/app/lib/room-task-attachments';
import {
  uploadAttachmentDirect,
  downloadAttachmentDirect,
  deleteAttachmentDirect,
  spaceHasAttachmentStorage,
} from '@/app/lib/space-attachment-transfer';
import {
  APPEARANCE_IMAGE_MAX_CHARS,
  loadAppearance,
  saveAppearance,
} from '@/app/lib/spaces-domain';
import { notifySpacesChanged } from '@/app/lib/spaces-events';
import {
  sanitizeCustomEmojis,
  replaceCustomEmojis,
  loadCustomEmojis,
  type SpaceCustomEmoji,
} from '@/app/lib/space-custom-emojis';
import {
  rememberOwnImageKey,
  forgetOwnImageKey,
  readSpaceImageRefsText,
  writeSpaceImageRefsText,
  type SpaceImageRef,
  type SpaceEmojiBundleRef,
} from '@/app/lib/space-image-refs';
import { houseRoles, houseText as T } from '@/app/lib/core/house-core';

// 4015g: the transfer's decisions run on the core (`core/src/cards/house/
// house_images.rs`, card 6 6.141 part 8g, start module) — the ref an upload
// makes, the entry after an upload or a drop and which old object goes, whether
// to delete, what is due, an old platform ref, the size cap on the bytes, what
// is taken, marked failed or superseded, the retry gap and the founder's
// re-upload. The AES, the bytes, the transport, the in-flight guard and the
// back-off map stay here.

/** Ask the core with the ref store's current text. */
function refsAsk<T>(op: string, args: Record<string, string | undefined>): T {
  return houseRoles<T>(op, { raw: T(readSpaceImageRefsText()), ...args });
}

/** Schlüssel-Namensraum im Haus-Speicher (Weg A/B). */
export const SPACE_IMAGE_STORAGE_PREFIX = 'space-images';

// The house-storage transport. Only a smoke swaps it (setImageTransportForTests):
// the real one needs a bridge's storage secret.
const directTransport = {
  upload: uploadAttachmentDirect,
  download: downloadAttachmentDirect,
  delete: deleteAttachmentDirect,
};
let transport = directTransport;

export function setImageTransportForTests(next: typeof directTransport | null): void {
  transport = next ?? directTransport;
}

// ── Upload (Setzer-Seite: Gründer/Admin setzt Icon, lädt Emoji hoch) ────────

async function uploadEncryptedBlob(
  spaceId: string,
  plaintext: Blob,
  mime: string,
  uploadedBy: string,
): Promise<SpaceImageRef> {
  // 3475: no house storage → nothing is encrypted or stored anywhere.
  if (!spaceHasAttachmentStorage(spaceId)) throw new HouseStorageMissingError();
  const imageId = crypto.randomUUID();
  const key = await generateKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await encryptBlob(plaintext, key, iv);

  // Weg A/B: client-direkt in den Haus-Anhang-Speicher (kein Byte über den Server).
  const direct = await transport.upload({
    spaceId,
    storageKey: houseRoles<string>('imgStorageKey', { spaceId: T(spaceId), imageId: T(imageId) }),
    encrypted: new Blob([ciphertext], { type: 'application/octet-stream' }),
    contentType: 'application/octet-stream',
    requesterDeviceId: uploadedBy,
  });
  // Storage set up, but no bridge reachable — nothing is stored elsewhere.
  if (!direct) throw new AttachmentBridgeUnavailableError();
  // Local record: only keys in here may ever be deleted by this device.
  rememberOwnImageKey(spaceId, direct.storageKey);

  return houseRoles<SpaceImageRef>('imgRef', {
    direct: T({ storageKey: direct.storageKey, provider: direct.provider, folderId: direct.folderId }),
    keyB64: T(await exportKeyB64(key)), ivB64: T(bytesToBase64(iv)), size: T(ciphertext.byteLength),
    mime: T(mime), uploadedBy: T(uploadedBy),
  });
}

/**
 * Icon-dataURL verschlüsselt hochladen und die neue Ref im Ref-Store
 * verankern (inkl. `iconLoadedKey` — der Setzer hat das Bild ja lokal).
 * Die alte Icon-Ref wird best-effort aus dem Speicher gelöscht (wie beim
 * Ersetzen eines Aufgaben-Nachweises; scheitert das, bleibt eine Waise —
 * die Referenz darauf ist weg).
 */
export async function uploadSpaceIcon(
  spaceId: string,
  dataUrl: string,
  uploadedBy: string,
): Promise<SpaceImageRef> {
  const { bytes, mime } = dataUrlToBytes(dataUrl);
  const ref = await uploadEncryptedBlob(spaceId, new Blob([bytes as BufferSource]), mime, uploadedBy);
  const up = refsAsk<{ text: string; ref: SpaceImageRef; old?: SpaceImageRef }>('imgUploaded', { spaceId: T(spaceId), kind: T('icon'), ref: T(ref) });
  writeSpaceImageRefsText(up.text);
  if (up.old) void deleteSpaceImage(spaceId, up.old);
  return ref;
}

/** Icon-Ref entfernen (Icon auf Emoji-Icon gewechselt / Haus-Bild weg). */
export function dropSpaceIconRef(spaceId: string) {
  // The old object goes first, the entry is written after — in this order (an
  // old platform ref's key is forgotten before the write, which keeps it).
  const drop = refsAsk<{ text: string; old: SpaceImageRef } | null>('imgDropped', { spaceId: T(spaceId), kind: T('icon') });
  if (!drop) return;
  void deleteSpaceImage(spaceId, drop.old);
  writeSpaceImageRefsText(drop.text);
}

/**
 * Das komplette Emoji-Bündel des Hauses (alle Emojis inkl. imageData als
 * JSON) verschlüsselt hochladen — wird nach JEDER Emoji-Änderung neu gebaut
 * (Voll-Ersatz, wie der Sync-Mechanismus `replaceCustomEmojis` es ohnehin
 * vorgibt). Leere Liste → Aufrufer nutzt stattdessen `dropEmojiBundleRef`.
 */
export async function uploadEmojiBundle(
  spaceId: string,
  emojis: SpaceCustomEmoji[],
  uploadedBy: string,
): Promise<SpaceEmojiBundleRef> {
  const json = JSON.stringify(emojis);
  const ref = await uploadEncryptedBlob(
    spaceId,
    new Blob([json], { type: 'application/json' }),
    'application/json',
    uploadedBy,
  );
  const up = refsAsk<{ text: string; ref: SpaceEmojiBundleRef; old?: SpaceImageRef }>('imgUploaded', {
    spaceId: T(spaceId), kind: T('emoji'), ref: T(ref), count: T(emojis.length),
  });
  writeSpaceImageRefsText(up.text);
  if (up.old) void deleteSpaceImage(spaceId, up.old);
  return up.ref;
}

/** Bündel-Ref entfernen (letztes Emoji gelöscht). */
export function dropEmojiBundleRef(spaceId: string) {
  const drop = refsAsk<{ text: string; old: SpaceImageRef } | null>('imgDropped', { spaceId: T(spaceId), kind: T('emoji') });
  if (!drop) return;
  void deleteSpaceImage(spaceId, drop.old);
  writeSpaceImageRefsText(drop.text);
}

/**
 * Altes Objekt best-effort räumen — direkt (Brücke). Eine Alt-Ref ohne
 * `provider` lag im früheren Plattform-Eimer: dort ist nichts mehr zu löschen.
 * Only keys THIS device uploaded (local `ownKeys` record): a ref received via
 * sync is sender-controlled and is never deleted, it may point at any object
 * of the house. Its bytes stay as an orphan.
 */
async function deleteSpaceImage(spaceId: string, ref: SpaceImageRef) {
  const plan = refsAsk<'skip' | 'delete' | 'forget'>('imgDeletePlan', { spaceId: T(spaceId), ref: T(ref) });
  if (plan === 'skip') return;
  try {
    if (plan === 'delete' && ref.provider) {
      const done = await transport.delete({
        spaceId, provider: ref.provider, storageKey: ref.storageKey, folderId: ref.folderId,
      });
      if (!done) return; // kein Direkt-Adapter hier — Merker behalten, Waise bleibt
    }
    forgetOwnImageKey(spaceId, ref.storageKey);
  } catch { /* Best-Effort — Referenz ist weg, verwaiste Bytes sind verschmerzbar */ }
}

/**
 * A failure that will repeat for this exact ref (bad key/iv, size cap,
 * rejected content). Marked per storageKey and not retried until the ref changes.
 */
class PermanentImageError extends Error {
  constructor(msg: string) { super(msg); this.name = 'PermanentImageError'; }
}

// ── Download + Entschlüsselung (Empfänger-Seite) ────────────────────────────

async function downloadEncryptedBlob(
  spaceId: string,
  ref: SpaceImageRef,
  viewerDeviceId: string,
  kind: 'icon' | 'emoji',
): Promise<ArrayBuffer | null> {
  // Old ref from the former platform bucket: gone for good — marked, never retried.
  if (houseRoles<string>('imgFetchPlan', { ref: T(ref) }) === 'gone' || !ref.provider) {
    throw new PermanentImageError('space-image: platform storage is gone');
  }
  // Haus-Speicher: Weg A (Brücke direkt) oder Weg B (Relay über Brücke).
  // Keine Brücke online → null; der nächste ensure-Lauf versucht es erneut.
  const blob = await transport.download({
    spaceId,
    provider: ref.provider,
    storageKey: ref.storageKey,
    mimeType: 'application/octet-stream',
    size: ref.size,
    requesterDeviceId: viewerDeviceId,
    folderId: ref.folderId,
  });
  if (!blob) return null;
  // Böswillige Ref könnte eine kleine size deklarieren und ein großes Objekt
  // dahinterlegen — die tatsächliche Länge gegen den harten Deckel prüfen.
  if (houseRoles<boolean>('imgTooBig', { size: T(blob.size), kind: T(kind) })) {
    throw new PermanentImageError(`space-image blob exceeds cap (${blob.size}, ${kind})`);
  }
  const ciphertext = await blob.arrayBuffer();
  try {
    const key = await importKeyB64(ref.keyB64);
    const iv = base64ToBytes(ref.ivB64);
    return await decryptBlob(ciphertext, key, iv);
  } catch (err) {
    // Wrong key/iv or tampered bytes: the same ref fails the same way next time.
    throw new PermanentImageError(`space-image decrypt failed: ${String(err)}`);
  }
}

// ── dataURL-Helfer ──────────────────────────────────────────────────────────

function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; mime: string } {
  const m = /^data:([^;,]+);base64,(.*)$/.exec(dataUrl);
  if (!m) throw new Error('space-image: not a base64 dataURL');
  return { bytes: base64ToBytes(m[2]), mime: m[1] };
}

function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

// ── Nachladen in die lokalen Stores ─────────────────────────────────────────

// In-flight-Guard: pro Haus höchstens EIN laufender Nachlade-Vorgang —
// SpacesScreen-Mount, Spaces-Änderung und Sync-Empfang können sich überlappen.
// A call that arrives while a run is in flight sets `rerun`: the running pass
// may have read the refs before the newer ref landed, so it runs once more
// afterwards instead of dropping the newer state until the next sync.
const inflight = new Map<string, Promise<void>>();
const rerun = new Set<string>();

// Transient failures (no bridge, network): retry with a growing gap per
// storageKey (1 min, doubling, max 1 h) instead of on every sync. In memory
// only — an app restart tries again at once.
// (1 min, doubling, at most 1 h — on the core.)
const backoff = new Map<string, { failures: number; notBefore: number }>();

function mayTry(storageKey: string): boolean {
  return houseRoles<boolean>('imgMayTry', { notBefore: T(backoff.get(storageKey)?.notBefore ?? null), now: T(Date.now()) });
}

function noteTransientFailure(storageKey: string) {
  backoff.set(storageKey, houseRoles<{ failures: number; notBefore: number }>('imgBackoff', {
    failures: T(backoff.get(storageKey)?.failures ?? null), now: T(Date.now()),
  }));
}

/** A failed load: rejected content is marked for good, anything else waits in the backoff (on the core). */
function noteFailure(spaceId: string, kind: 'icon' | 'emoji', storageKey: string, err: unknown) {
  const what = houseRoles<'markFailed' | 'backoff'>('imgFailure', { kind: T(err instanceof PermanentImageError ? 'permanent' : 'transient') });
  if (what === 'markFailed') markFailed(spaceId, kind, storageKey);
  else noteTransientFailure(storageKey);
}

/** Mark a ref as failed for good — only while it is still the current ref. */
function markFailed(spaceId: string, kind: 'icon' | 'emoji', storageKey: string) {
  writeSpaceImageRefsText(refsAsk<string | null>('imgMarkFailed', { spaceId: T(spaceId), kind: T(kind), storageKey: T(storageKey) }));
}

/**
 * A loaded state against the store now: superseded, taken or rejected for good;
 * `text` is the store with the loaded mark, written by the caller once the
 * bytes are in their store.
 */
function take(spaceId: string, kind: 'icon' | 'emoji', ref: SpaceImageRef, dataUrlLength?: number): { result: 'superseded' | 'taken' | 'rejected'; text?: string } {
  return refsAsk('imgTake', {
    spaceId: T(spaceId), kind: T(kind), storageKey: T(ref.storageKey), mime: T(ref.mime), dataUrlLength: T(dataUrlLength),
  });
}

/** One pass over icon + bundle. Returns true if a ref was superseded meanwhile. */
async function loadImagesOnce(spaceId: string, viewerDeviceId: string): Promise<boolean> {
  let superseded = false;
  const icon = refsAsk<SpaceImageRef | null>('imgDue', { spaceId: T(spaceId), kind: T('icon') });

  if (icon && mayTry(icon.storageKey)) {
    try {
      const plain = await downloadEncryptedBlob(spaceId, icon, viewerDeviceId, 'icon');
      if (!plain) {
        noteTransientFailure(icon.storageKey);
      } else {
        const dataUrl = bytesToDataUrl(new Uint8Array(plain), icon.mime);
        // Ref-Eintrag frisch lesen — der Store kann sich während des Downloads
        // geändert haben (neuer Sync mit neuer/entfernter Ref). NUR schreiben,
        // wenn die geladene Ref noch die aktuelle ist: sonst schriebe ein
        // langsamer i1-Download ein längst durch i2 ersetztes (oder ganz
        // entferntes) Bild zurück. Bei Nicht-Übereinstimmung: neuer Durchlauf.
        // Annahme-Grenzen wie beim Inline-Empfang (sanitizeAppearance):
        // nur image/* in begrenzter Größe (APPEARANCE_IMAGE_MAX_CHARS, auf dem Kern).
        const got = take(spaceId, 'icon', icon, dataUrl.length);
        if (got.result === 'superseded') {
          superseded = true;
        } else if (got.result === 'taken') {
          const app = loadAppearance(spaceId);
          saveAppearance(spaceId, { ...app, icon: { type: 'image', value: dataUrl } });
          writeSpaceImageRefsText(got.text ?? null);
          backoff.delete(icon.storageKey);
          // Appearance hat kein eigenes Changed-Event — die Haus-Liste hängt
          // am Spaces-Event; feuern, damit das Icon sofort erscheint.
          notifySpacesChanged();
        } else {
          // Rejected content does not change on the next download.
          markFailed(spaceId, 'icon', icon.storageKey);
        }
        void APPEARANCE_IMAGE_MAX_CHARS;
      }
    } catch (err) {
      noteFailure(spaceId, 'icon', icon.storageKey, err);
      console.warn('[space-image] Icon-Nachladen fehlgeschlagen:', err);
    }
  }

  const bundle = refsAsk<SpaceEmojiBundleRef | null>('imgDue', { spaceId: T(spaceId), kind: T('emoji') });
  if (bundle && mayTry(bundle.storageKey)) {
    try {
      const plain = await downloadEncryptedBlob(spaceId, bundle, viewerDeviceId, 'emoji');
      if (!plain) {
        noteTransientFailure(bundle.storageKey);
      } else {
        let list: unknown;
        try { list = JSON.parse(new TextDecoder().decode(plain)); }
        catch { throw new PermanentImageError('space-image: emoji bundle is not JSON'); }
        // Wie beim Icon: nur übernehmen, wenn die geladene Bündel-Ref noch die
        // aktuelle ist (sonst ersetzte ein veralteter Stand die frischeren Emojis).
        const got = take(spaceId, 'emoji', bundle);
        if (got.result === 'superseded') {
          superseded = true;
        } else {
          // Härtung wie beim Inline-Empfang: Shortcode/Mime/Größe, Anzahl gekappt.
          replaceCustomEmojis(spaceId, sanitizeCustomEmojis(list, spaceId));
          writeSpaceImageRefsText(got.text ?? null);
          backoff.delete(bundle.storageKey);
        }
      }
    } catch (err) {
      noteFailure(spaceId, 'emoji', bundle.storageKey, err);
      console.warn('[space-image] Emoji-Bündel-Nachladen fehlgeschlagen:', err);
    }
  }
  return superseded;
}

/**
 * Sorgt dafür, dass Icon + Emojis dieses Hauses den im Ref-Store hinterlegten
 * Stand erreichen: lädt fehlende/veränderte Stände nach, entschlüsselt,
 * validiert (dieselben Annahme-Grenzen wie der frühere Inline-Empfang) und
 * schreibt in die bestehenden Stores. Still bei „keine Brücke online" — ein
 * späterer Aufruf versucht es erneut (mit wachsendem Abstand). Fire-and-forget-fähig.
 */
export function ensureSpaceImagesLoaded(spaceId: string, viewerDeviceId: string): Promise<void> {
  const running = inflight.get(spaceId);
  if (running) {
    rerun.add(spaceId);
    return running;
  }
  const p = (async () => {
    // Bounded: a ref that keeps changing under us cannot spin forever.
    for (let pass = 0; ; pass++) {
      rerun.delete(spaceId);
      const superseded = await loadImagesOnce(spaceId, viewerDeviceId);
      if (!houseRoles<boolean>('imgPassAgain', { pass: T(pass), superseded: T(superseded), rerun: T(rerun.has(spaceId)) })) break;
    }
  })().finally(() => { inflight.delete(spaceId); rerun.delete(spaceId); });
  inflight.set(spaceId, p);
  return p;
}

// Migrations-/Heilungs-Guard: pro Haus höchstens EIN laufender Upload —
// verhindert, dass der SpacesScreen-useEffect (feuert bei jeder spaces-Änderung,
// also oft) dieselben Bytes mehrfach parallel hochlädt und Waisen erzeugt.
const migrating = new Set<string>();

/**
 * Nur auf dem GRÜNDER-Gerät aufrufen: hält lokal ein Bild-Icon oder Emojis OHNE
 * ladbare Ref (Bestand von vor dem Umbau, ein früher gescheiterter Upload oder
 * eine Alt-Ref aus dem früheren Plattform-Eimer), lädt es einmalig hoch und
 * verankert die Ref — die dann mit dem nächsten Sync zu den Mitgliedern reist. Genau EIN autoritatives Gerät
 * pro Haus (der Aufrufer gated auf `founderId`), plus in-flight-Guard gegen
 * parallele Doppel-Uploads. Fire-and-forget; Fehler heilt der nächste Lauf.
 * Ohne Haus-Speicher (3475) versucht es nichts — erst wenn ein Verwalter ihn
 * einrichtet, lädt der nächste Lauf hoch.
 */
export async function migrateLocalImagesToRefs(spaceId: string, deviceId: string): Promise<void> {
  if (migrating.has(spaceId) || !spaceHasAttachmentStorage(spaceId)) return;
  const app = loadAppearance(spaceId);
  // A ref without `provider` points into the former platform bucket — not loadable.
  const need = refsAsk<{ icon: boolean; bundle: boolean }>('imgMigrateNeed', {
    spaceId: T(spaceId), iconIsImage: T(app.icon?.type === 'image'), emojiCount: T(loadCustomEmojis(spaceId).length),
  });
  const needIcon = need.icon;
  const needBundle = need.bundle;
  if (!needIcon && !needBundle) return;
  migrating.add(spaceId);
  try {
    if (needIcon && app.icon?.type === 'image') await uploadSpaceIcon(spaceId, app.icon.value, deviceId);
    if (needBundle) await uploadEmojiBundle(spaceId, loadCustomEmojis(spaceId), deviceId);
  } catch (err) {
    console.warn('[space-image] Bestands-Upload fehlgeschlagen (nächster Lauf versucht neu):', err);
  } finally {
    migrating.delete(spaceId);
  }
}
