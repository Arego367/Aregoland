import { test, expect } from '@playwright/test';

/**
 * MediaStreamManager Tests
 *
 * Frueher zusaetzlich determineConnectionMode + deriveE2EEKey (LiveKit-SFU-
 * Fallback) — beide mit 25c entfernt. Datei behaelt den Namen, deckt jetzt
 * nur die MediaStreamManager-Funktionen ab.
 */

async function setupApp(page: any) {
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.setItem('aregoland_identity', JSON.stringify({
      aregolandId: 'AC-TEST-CONN-001',
      displayName: 'Conn Tester',
      publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'test', y: 'test' },
      privateKeyJwk: { kty: 'EC', crv: 'P-256', x: 'test', y: 'test', d: 'test' },
      createdAt: new Date().toISOString(),
    }));
  });
  await page.reload();
  await page.waitForTimeout(1000);
}

test.describe('MediaStreamManager', () => {

  test('acquire audio liefert Audio-Stream', async ({ page, context }) => {
    await context.grantPermissions(['camera', 'microphone']);
    await setupApp(page);

    const result = await page.evaluate(async () => {
      const { MediaStreamManager } = await import('/src/app/lib/media-stream-manager.ts');
      const msm = new MediaStreamManager();
      const { stream, cameraUnavailable } = await msm.acquire('audio');
      const audioTracks = stream.getAudioTracks().length;
      const videoTracks = stream.getVideoTracks().length;
      const hasStream = msm.hasStream();
      msm.cleanup();
      return { audioTracks, videoTracks, cameraUnavailable, hasStream };
    });

    expect(result.audioTracks).toBeGreaterThan(0);
    expect(result.videoTracks).toBe(0);
    expect(result.cameraUnavailable).toBe(false);
    expect(result.hasStream).toBe(true);
  });

  test('acquire video liefert Audio+Video-Stream', async ({ page, context }) => {
    await context.grantPermissions(['camera', 'microphone']);
    await setupApp(page);

    const result = await page.evaluate(async () => {
      const { MediaStreamManager } = await import('/src/app/lib/media-stream-manager.ts');
      const msm = new MediaStreamManager();
      const { stream, cameraUnavailable } = await msm.acquire('video');
      const audioTracks = stream.getAudioTracks().length;
      const videoTracks = stream.getVideoTracks().length;
      msm.cleanup();
      return { audioTracks, videoTracks, cameraUnavailable };
    });

    expect(result.audioTracks).toBeGreaterThan(0);
    expect(result.videoTracks).toBeGreaterThan(0);
    expect(result.cameraUnavailable).toBe(false);
  });

  test('toggleMic schaltet Mikrofon ein/aus', async ({ page, context }) => {
    await context.grantPermissions(['camera', 'microphone']);
    await setupApp(page);

    const result = await page.evaluate(async () => {
      const { MediaStreamManager } = await import('/src/app/lib/media-stream-manager.ts');
      const msm = new MediaStreamManager();
      await msm.acquire('audio');

      const initial = msm.isMicEnabled();
      msm.toggleMic();
      const afterToggle = msm.isMicEnabled();
      msm.toggleMic();
      const afterToggleBack = msm.isMicEnabled();

      msm.cleanup();
      return { initial, afterToggle, afterToggleBack };
    });

    expect(result.initial).toBe(true);
    expect(result.afterToggle).toBe(false);
    expect(result.afterToggleBack).toBe(true);
  });

  test('toggleCamera schaltet Kamera ein/aus', async ({ page, context }) => {
    await context.grantPermissions(['camera', 'microphone']);
    await setupApp(page);

    const result = await page.evaluate(async () => {
      const { MediaStreamManager } = await import('/src/app/lib/media-stream-manager.ts');
      const msm = new MediaStreamManager();
      await msm.acquire('video');

      const initial = msm.isCameraEnabled();
      msm.toggleCamera();
      const afterToggle = msm.isCameraEnabled();
      msm.toggleCamera();
      const afterToggleBack = msm.isCameraEnabled();

      msm.cleanup();
      return { initial, afterToggle, afterToggleBack };
    });

    expect(result.initial).toBe(true);
    expect(result.afterToggle).toBe(false);
    expect(result.afterToggleBack).toBe(true);
  });

  test('cleanup stoppt alle Tracks und gibt Stream frei', async ({ page, context }) => {
    await context.grantPermissions(['camera', 'microphone']);
    await setupApp(page);

    const result = await page.evaluate(async () => {
      const { MediaStreamManager } = await import('/src/app/lib/media-stream-manager.ts');
      const msm = new MediaStreamManager();
      await msm.acquire('video');
      const beforeCleanup = msm.hasStream();
      const tracksBefore = msm.getTracks().length;

      msm.cleanup();
      const afterCleanup = msm.hasStream();
      const stream = msm.getStream();

      return { beforeCleanup, tracksBefore, afterCleanup, streamNull: stream === null };
    });

    expect(result.beforeCleanup).toBe(true);
    expect(result.tracksBefore).toBeGreaterThan(0);
    expect(result.afterCleanup).toBe(false);
    expect(result.streamNull).toBe(true);
  });

  test('toggleMic ohne Stream gibt false zurueck', async ({ page }) => {
    await setupApp(page);

    const result = await page.evaluate(async () => {
      const { MediaStreamManager } = await import('/src/app/lib/media-stream-manager.ts');
      const msm = new MediaStreamManager();
      return msm.toggleMic();
    });

    expect(result).toBe(false);
  });

  test('toggleCamera ohne Stream gibt false zurueck', async ({ page }) => {
    await setupApp(page);

    const result = await page.evaluate(async () => {
      const { MediaStreamManager } = await import('/src/app/lib/media-stream-manager.ts');
      const msm = new MediaStreamManager();
      return msm.toggleCamera();
    });

    expect(result).toBe(false);
  });

  test('acquire ersetzt vorherigen Stream (cleanup)', async ({ page, context }) => {
    await context.grantPermissions(['camera', 'microphone']);
    await setupApp(page);

    const result = await page.evaluate(async () => {
      const { MediaStreamManager } = await import('/src/app/lib/media-stream-manager.ts');
      const msm = new MediaStreamManager();

      // Erster Stream
      const { stream: s1 } = await msm.acquire('audio');
      const t1 = s1.getAudioTracks()[0];

      // Zweiter Stream (ersetzt ersten)
      const { stream: s2 } = await msm.acquire('video');
      const t1Ended = t1.readyState === 'ended';
      const newTrackCount = s2.getTracks().length;

      msm.cleanup();
      return { t1Ended, newTrackCount };
    });

    // Erster Track wurde gestoppt
    expect(result.t1Ended).toBe(true);
    // Neuer Stream hat Tracks
    expect(result.newTrackCount).toBeGreaterThan(0);
  });
});
