import { test, expect } from '@playwright/test';

/**
 * Regression 75: Der Profil-/Avatar-Teilen-Pfad (63a/69b) lief über denselben
 * DataChannel wie der Foto-Versand, aber mit viel zu großen Einzelnachrichten
 * (Inline-Avatar bis 200 KB, Chunks zu 100 KB) und ohne Drosselung — das riss
 * den Kanal ab und der Foto-Versand schlug fehl.
 *
 * Dieser Test sichert die Transport-Invariante: Avatar-Inline-Grenze UND
 * Avatar-Chunk-Größe bleiben innerhalb der DataChannel-sicheren Größe (= der
 * Foto-Chunk-Größe in sendFile), und ein großes Avatar-Bild lässt sich aus den
 * Segmenten wieder exakt zusammensetzen.
 */
test('Avatar-Transport bleibt DataChannel-sicher und reassembliert korrekt', async ({ page }) => {
  await page.goto('/');

  const result = await page.evaluate(async () => {
    const { AVATAR_SHARE_MAX, AVATAR_CHUNK_SIZE, chunkAvatar } =
      await import('/src/app/lib/shared-contact-profiles.ts');

    // sendFile (p2p-manager) verwendet 14 KB Base64 pro Chunk — der bewährte,
    // DataChannel-sichere Wert. Avatar darf nicht darüber liegen.
    const SAFE_DATACHANNEL_CHUNK = 14_000;

    // Großes Avatar-Bild (Base64-artig) simulieren.
    const avatar = 'A'.repeat(257_321);
    const chunks = chunkAvatar('AC-TEST-AVATAR', '2026-05-29T10:00:00.000Z', avatar);

    // Empfänger-Reassemblierung nachbilden (use-p2p-handlers onProfileShare).
    const parts: (string | undefined)[] = new Array(chunks[0].total);
    for (const ch of chunks) parts[ch.index] = ch.data;
    const reassembled = parts.join('');

    return {
      AVATAR_SHARE_MAX,
      AVATAR_CHUNK_SIZE,
      SAFE_DATACHANNEL_CHUNK,
      maxChunkData: Math.max(...chunks.map((c) => c.data.length)),
      total: chunks[0].total,
      totalBytes: chunks[0].totalBytes,
      reassembledLen: reassembled.length,
      reassembledMatches: reassembled === avatar,
      allSameId: chunks.every((c) => c.id === chunks[0].id),
    };
  });

  // Inline-Avatar bleibt unter der DataChannel-sicheren Grenze.
  expect(result.AVATAR_SHARE_MAX).toBeLessThanOrEqual(result.SAFE_DATACHANNEL_CHUNK);
  // Jedes gesendete Avatar-Segment bleibt unter der DataChannel-sicheren Grenze.
  expect(result.AVATAR_CHUNK_SIZE).toBeLessThanOrEqual(result.SAFE_DATACHANNEL_CHUNK);
  expect(result.maxChunkData).toBeLessThanOrEqual(result.SAFE_DATACHANNEL_CHUNK);

  // Reassemblierung ergibt exakt das Ausgangsbild.
  expect(result.totalBytes).toBe(257_321);
  expect(result.reassembledLen).toBe(257_321);
  expect(result.reassembledMatches).toBe(true);
  expect(result.allSameId).toBe(true);
});
