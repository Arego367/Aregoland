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
 * Die Bytes liegen clientseitig AES-GCM-256-verschlüsselt im Objekt-Speicher
 * (Weg A/B in den Haus-Anhang-Speicher, sonst Plattform-Eimer über die
 * Server-signierte URL) — nur Verweis + Schlüssel + IV reisen im Sync
 * (`spaceImages`-Feld, Datenmodell in space-image-refs.ts). Der Server sieht
 * weder Klartext noch Schlüssel und führt keinen Index.
 *
 * Empfänger-Seite: `ensureSpaceImagesLoaded` lädt einen Stand GENAU EINMAL
 * nach (Ref-Vergleich über den storageKey) und schreibt ihn in die
 * BESTEHENDEN lokalen Stores (Appearance-localStorage bzw. Emoji-Store) — die
 * gesamte Render-Logik bleibt unangetastet, localStorage ist der Cache.
 * Fehlversuche (keine Brücke online, Netz) lassen den Loaded-Merker stehen,
 * sodass der nächste Anstoß (Sync, Haus-Liste-Mount) erneut versucht.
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
  getPresignedUploadUrl,
  getPresignedDownloadUrl,
  deleteFromBucket,
  resolveAttachmentUrl,
} from '@/app/lib/room-task-attachments';
import {
  uploadAttachmentDirect,
  downloadAttachmentDirect,
  deleteAttachmentDirect,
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
  loadSpaceImageRefs,
  saveSpaceImageRefs,
  MAX_ENCRYPTED_IMAGE_BYTES,
  MAX_ENCRYPTED_BUNDLE_BYTES,
  type SpaceImageRef,
  type SpaceEmojiBundleRef,
} from '@/app/lib/space-image-refs';

/** Schlüssel-Namensraum im Haus-Speicher (Weg A/B; der Plattform-Fallback
 *  mintet server-seitig einen `room-task-attachments/…`-Key — beides opak). */
export const SPACE_IMAGE_STORAGE_PREFIX = 'space-images';

// ── Upload (Setzer-Seite: Gründer/Admin setzt Icon, lädt Emoji hoch) ────────

async function uploadEncryptedBlob(
  spaceId: string,
  plaintext: Blob,
  mime: string,
  uploadedBy: string,
): Promise<SpaceImageRef> {
  const imageId = crypto.randomUUID();
  const key = await generateKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await encryptBlob(plaintext, key, iv);

  // Weg A/B: client-direkt in den Haus-Anhang-Speicher (kein Byte über den Server).
  let storageKey = `${SPACE_IMAGE_STORAGE_PREFIX}/${spaceId}/${imageId}`;
  let provider: string | undefined;
  const direct = await uploadAttachmentDirect({
    spaceId,
    storageKey,
    encrypted: new Blob([ciphertext], { type: 'application/octet-stream' }),
    contentType: 'application/octet-stream',
    requesterDeviceId: uploadedBy,
  });
  if (direct) {
    storageKey = direct.storageKey;
    provider = direct.provider;
  } else {
    // Plattform-Fallback: Server-signierte URL zum Plattform-Eimer (Modell b,
    // wie beim Aufgaben-Nachweis — bricht im Testfenster nicht).
    const presigned = await getPresignedUploadUrl(uploadedBy, spaceId, imageId, mime);
    storageKey = presigned.s3Key;
    const putRes = await fetch(resolveAttachmentUrl(presigned.url), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: ciphertext,
    });
    if (!putRes.ok) throw new Error(`space-image upload PUT failed (${putRes.status})`);
  }

  return {
    storageKey,
    provider,
    keyB64: await exportKeyB64(key),
    ivB64: bytesToBase64(iv),
    size: ciphertext.byteLength,
    mime,
    uploadedBy,
    uploadedAt: new Date().toISOString(),
  };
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
  const entry = loadSpaceImageRefs(spaceId);
  const old = entry.icon;
  saveSpaceImageRefs(spaceId, { ...entry, icon: ref, iconLoadedKey: ref.storageKey });
  if (old && old.storageKey !== ref.storageKey) {
    void deleteSpaceImage(spaceId, old, uploadedBy);
  }
  return ref;
}

/** Icon-Ref entfernen (Icon auf Emoji-Icon gewechselt / Haus-Bild weg). */
export function dropSpaceIconRef(spaceId: string, actorDeviceId: string) {
  const entry = loadSpaceImageRefs(spaceId);
  if (!entry.icon) return;
  void deleteSpaceImage(spaceId, entry.icon, actorDeviceId);
  saveSpaceImageRefs(spaceId, { ...entry, icon: undefined, iconLoadedKey: undefined });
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
  const bundleRef: SpaceEmojiBundleRef = { ...ref, count: emojis.length };
  const entry = loadSpaceImageRefs(spaceId);
  const old = entry.emojiBundle;
  saveSpaceImageRefs(spaceId, { ...entry, emojiBundle: bundleRef, emojiLoadedKey: ref.storageKey });
  if (old && old.storageKey !== ref.storageKey) {
    void deleteSpaceImage(spaceId, old, uploadedBy);
  }
  return bundleRef;
}

/** Bündel-Ref entfernen (letztes Emoji gelöscht). */
export function dropEmojiBundleRef(spaceId: string, actorDeviceId: string) {
  const entry = loadSpaceImageRefs(spaceId);
  if (!entry.emojiBundle) return;
  void deleteSpaceImage(spaceId, entry.emojiBundle, actorDeviceId);
  saveSpaceImageRefs(spaceId, { ...entry, emojiBundle: undefined, emojiLoadedKey: undefined });
}

/** Altes Objekt best-effort räumen — direkt (Brücke) oder Plattform-Delete. */
async function deleteSpaceImage(spaceId: string, ref: SpaceImageRef, actorDeviceId: string) {
  try {
    if (ref.provider) {
      await deleteAttachmentDirect({ spaceId, provider: ref.provider, storageKey: ref.storageKey });
    } else {
      await deleteFromBucket(actorDeviceId, ref.storageKey);
    }
  } catch { /* Best-Effort — Referenz ist weg, verwaiste Bytes sind verschmerzbar */ }
}

// ── Download + Entschlüsselung (Empfänger-Seite) ────────────────────────────

async function downloadEncryptedBlob(
  spaceId: string,
  ref: SpaceImageRef,
  viewerDeviceId: string,
  hardCap: number,
): Promise<ArrayBuffer | null> {
  let ciphertext: ArrayBuffer | null = null;
  if (ref.provider) {
    // Haus-Speicher: Weg A (Brücke direkt) oder Weg B (Relay über Brücke).
    // Keine Brücke online → null; der nächste ensure-Lauf versucht es erneut.
    const blob = await downloadAttachmentDirect({
      spaceId,
      provider: ref.provider,
      storageKey: ref.storageKey,
      mimeType: 'application/octet-stream',
      size: ref.size,
      requesterDeviceId: viewerDeviceId,
    });
    if (!blob) return null;
    // Böswillige Ref könnte eine kleine size deklarieren und ein großes Objekt
    // dahinterlegen — die tatsächliche Länge gegen den harten Deckel prüfen.
    if (blob.size > hardCap) throw new Error(`space-image blob exceeds cap (${blob.size} > ${hardCap})`);
    ciphertext = await blob.arrayBuffer();
  } else {
    const url = await getPresignedDownloadUrl(viewerDeviceId, ref.storageKey);
    const res = await fetch(resolveAttachmentUrl(url));
    if (!res.ok) throw new Error(`space-image download failed (${res.status})`);
    // Body als Stream mit Deckel lesen — bricht ab, sobald mehr als hardCap
    // Bytes fließen, statt ein beliebig großes Objekt in den Speicher zu ziehen
    // (ensureSpaceImagesLoaded feuert automatisch bei jedem Sync).
    ciphertext = await readCapped(res, hardCap);
  }
  const key = await importKeyB64(ref.keyB64);
  const iv = base64ToBytes(ref.ivB64);
  return decryptBlob(ciphertext, key, iv);
}

/**
 * Response-Body streamen und bei Überschreiten von `hardCap` abbrechen — so
 * puffert ein böswillig großes Objekt nicht komplett in den Speicher. Fällt auf
 * `arrayBuffer()` zurück, wenn der Body kein lesbarer Stream ist (Alt-Umgebung),
 * prüft dann wenigstens die Gesamtlänge.
 */
async function readCapped(res: Response, hardCap: number): Promise<ArrayBuffer> {
  const reader = res.body?.getReader?.();
  if (!reader) {
    const buf = await res.arrayBuffer();
    if (buf.byteLength > hardCap) throw new Error(`space-image body exceeds cap (${buf.byteLength} > ${hardCap})`);
    return buf;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > hardCap) {
        await reader.cancel();
        throw new Error(`space-image body exceeds cap (> ${hardCap})`);
      }
      chunks.push(value);
    }
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.byteLength; }
  return out.buffer;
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
const inflight = new Map<string, Promise<void>>();

/**
 * Sorgt dafür, dass Icon + Emojis dieses Hauses den im Ref-Store hinterlegten
 * Stand erreichen: lädt fehlende/veränderte Stände nach, entschlüsselt,
 * validiert (dieselben Annahme-Grenzen wie der frühere Inline-Empfang) und
 * schreibt in die bestehenden Stores. Still bei „keine Brücke online" — der
 * nächste Aufruf versucht es erneut. Fire-and-forget-fähig.
 */
export function ensureSpaceImagesLoaded(spaceId: string, viewerDeviceId: string): Promise<void> {
  const running = inflight.get(spaceId);
  if (running) return running;
  const p = (async () => {
    const entry = loadSpaceImageRefs(spaceId);

    if (entry.icon && entry.iconLoadedKey !== entry.icon.storageKey) {
      try {
        const plain = await downloadEncryptedBlob(spaceId, entry.icon, viewerDeviceId, MAX_ENCRYPTED_IMAGE_BYTES);
        if (plain) {
          const dataUrl = bytesToDataUrl(new Uint8Array(plain), entry.icon.mime);
          // Ref-Eintrag frisch lesen — der Store kann sich während des Downloads
          // geändert haben (neuer Sync mit neuer/entfernter Ref). NUR schreiben,
          // wenn die geladene Ref noch die aktuelle ist: sonst schriebe ein
          // langsamer i1-Download ein längst durch i2 ersetztes (oder ganz
          // entferntes) Bild zurück. Bei Nicht-Übereinstimmung nichts tun — der
          // nächste ensure-Lauf (Sync/Mount) holt den dann-aktuellen Stand.
          const latest = loadSpaceImageRefs(spaceId);
          const stillCurrent = latest.icon?.storageKey === entry.icon.storageKey;
          // Annahme-Grenzen wie beim Inline-Empfang (sanitizeAppearance):
          // nur image/* in begrenzter Größe.
          if (stillCurrent && entry.icon.mime.startsWith('image/') && dataUrl.length <= APPEARANCE_IMAGE_MAX_CHARS) {
            const app = loadAppearance(spaceId);
            saveAppearance(spaceId, { ...app, icon: { type: 'image', value: dataUrl } });
            saveSpaceImageRefs(spaceId, { ...latest, iconLoadedKey: entry.icon.storageKey });
            // Appearance hat kein eigenes Changed-Event — die Haus-Liste hängt
            // am Spaces-Event; feuern, damit das Icon sofort erscheint.
            notifySpacesChanged();
          }
        }
      } catch (err) {
        console.warn('[space-image] Icon-Nachladen fehlgeschlagen:', err);
      }
    }

    const bundle = loadSpaceImageRefs(spaceId).emojiBundle;
    if (bundle && loadSpaceImageRefs(spaceId).emojiLoadedKey !== bundle.storageKey) {
      try {
        const plain = await downloadEncryptedBlob(spaceId, bundle, viewerDeviceId, MAX_ENCRYPTED_BUNDLE_BYTES);
        if (plain) {
          const list = JSON.parse(new TextDecoder().decode(plain));
          // Wie beim Icon: nur übernehmen, wenn die geladene Bündel-Ref noch die
          // aktuelle ist (sonst ersetzte ein veralteter Stand die frischeren Emojis).
          const latest = loadSpaceImageRefs(spaceId);
          if (latest.emojiBundle?.storageKey !== bundle.storageKey) return;
          // Härtung wie beim Inline-Empfang: Shortcode/Mime/Größe, Anzahl gekappt.
          replaceCustomEmojis(spaceId, sanitizeCustomEmojis(list, spaceId));
          saveSpaceImageRefs(spaceId, { ...latest, emojiLoadedKey: bundle.storageKey });
        }
      } catch (err) {
        console.warn('[space-image] Emoji-Bündel-Nachladen fehlgeschlagen:', err);
      }
    }
  })().finally(() => { inflight.delete(spaceId); });
  inflight.set(spaceId, p);
  return p;
}

// Migrations-/Heilungs-Guard: pro Haus höchstens EIN laufender Upload —
// verhindert, dass der SpacesScreen-useEffect (feuert bei jeder spaces-Änderung,
// also oft) dieselben Bytes mehrfach parallel hochlädt und Waisen erzeugt.
const migrating = new Set<string>();

/**
 * Nur auf dem GRÜNDER-Gerät aufrufen: hält lokal ein Bild-Icon oder Emojis OHNE
 * zugehörige Objekt-Speicher-Ref (Bestand von vor dem Umbau oder ein früher
 * gescheiterter Upload), lädt es einmalig hoch und verankert die Ref — die dann
 * mit dem nächsten Sync zu den Mitgliedern reist. Genau EIN autoritatives Gerät
 * pro Haus (der Aufrufer gated auf `founderId`), plus in-flight-Guard gegen
 * parallele Doppel-Uploads. Fire-and-forget; Fehler heilt der nächste Lauf.
 */
export async function migrateLocalImagesToRefs(spaceId: string, deviceId: string): Promise<void> {
  if (migrating.has(spaceId)) return;
  const refs = loadSpaceImageRefs(spaceId);
  const app = loadAppearance(spaceId);
  const needIcon = app.icon?.type === 'image' && !refs.icon;
  const needBundle = loadCustomEmojis(spaceId).length > 0 && !refs.emojiBundle;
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
