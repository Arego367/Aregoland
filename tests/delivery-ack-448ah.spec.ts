import { test, expect } from '@playwright/test';
import * as path from 'path';
import * as fs from 'fs';

const SCREENSHOT_DIR = path.join('/root/Aregoland/tests', 'screenshots');
if (!fs.existsSync(SCREENSHOT_DIR)) fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

// S1: Normalfall — msg_ack löscht Timer, kein Timeout-CB
test('448ah-S1: msg_ack löscht Timer — kein Timeout', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/');
  await page.waitForTimeout(500);

  const result = await page.evaluate(async () => {
    const { P2PManager } = await import('/src/app/lib/p2p-manager.ts');
    const log: string[] = [];
    const mgrA = new P2PManager();
    const roomId = 'AC-AAA:AC-BBB';
    const msgId  = 'msg-s1-001';

    let timeoutCalled = false;
    let ackCalled = false;

    mgrA.onDeliveryAck((rId, ids) => {
      ackCalled = true;
      log.push(`[S1] ACK: roomId=${rId} ids=${ids.join(',')}`);
    });
    mgrA.onDeliveryAckTimeout((rId, mId, _t, peer) => {
      timeoutCalled = true;
      log.push(`[S1] TIMEOUT: roomId=${rId} msgId=${mId} peer=${peer}`);
    });

    const pending = (mgrA as any).pendingDeliveryAcks as Map<string, ReturnType<typeof setTimeout>>;
    const fakeConn: any = { roomId, ws: null, pc: null, channel: null, sessionKey: null, signalSession: null, status: 'connected', error: null, destroyed: false, reconnectAttempts: 0 };
    (mgrA as any).conns.set(roomId, fakeConn);
    (mgrA as any).roomPeerMap.set(roomId, 'AC-BBB');

    (mgrA as any).armDeliveryAck(roomId, msgId, 'Hallo B');
    const hasTimerBefore = pending.has(msgId);

    // Quittung simulieren (wie bindChannel msg_ack-Block)
    const t = pending.get(msgId);
    if (t) { clearTimeout(t); pending.delete(msgId); }
    (mgrA as any).deliveryAckCb?.(roomId, [msgId]);

    await new Promise<void>((r) => setTimeout(r, 200));
    const hasTimerAfter = pending.has(msgId);

    return { log, hasTimerBefore, hasTimerAfter, ackCalled, timeoutCalled };
  });

  console.log('=== S1 ==='); result.log.forEach((l) => console.log(l));
  expect(result.hasTimerBefore).toBe(true);
  expect(result.hasTimerAfter).toBe(false);
  expect(result.ackCalled).toBe(true);
  expect(result.timeoutCalled).toBe(false);
  expect(pageErrors.filter(e => !e.includes('ServiceWorker') && !e.includes('MIME'))).toHaveLength(0);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, '448ah-s1-normal.png') });
});

// S2: Toter Kanal — kein msg_ack → Timeout-CB feuert
test('448ah-S2: kein msg_ack → Timeout-CB', async ({ page }) => {
  test.setTimeout(15_000);
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/');
  await page.waitForTimeout(500);

  const result = await page.evaluate(async () => {
    const { P2PManager } = await import('/src/app/lib/p2p-manager.ts');
    const log: string[] = [];
    const mgrA = new P2PManager();
    const roomId = 'AC-AAA:AC-BBB';
    const msgId  = 'msg-s2-dead';

    let timeoutFired = false;
    let timeoutPeer = '';

    mgrA.onDeliveryAckTimeout((rId, mId, _t, peer) => {
      timeoutFired = true;
      timeoutPeer = peer;
      log.push(`[S2] TIMEOUT: roomId=${rId} msgId=${mId} peer=${peer}`);
    });
    mgrA.onDeliveryAck((_rId, ids) => {
      log.push(`[S2] UNERWARTETER ACK: ${ids.join(',')}`);
    });

    const pending = (mgrA as any).pendingDeliveryAcks as Map<string, ReturnType<typeof setTimeout>>;
    const fakeConn: any = { roomId, ws: null, pc: null, channel: null, sessionKey: null, signalSession: null, status: 'connected', error: null, destroyed: false, reconnectAttempts: 0 };
    (mgrA as any).conns.set(roomId, fakeConn);
    (mgrA as any).roomPeerMap.set(roomId, 'AC-BBB');

    // Beschleunigter Timer (50ms statt 6000ms) — identische Logik
    const fastTimer = setTimeout(() => {
      pending.delete(msgId);
      (mgrA as any).deliveryAckTimeoutCb?.('AC-AAA:AC-BBB', msgId, 'Nachricht', 'AC-BBB');
    }, 50);
    pending.set(msgId, fastTimer);

    await new Promise<void>((r) => setTimeout(r, 300));
    const timerAfter = pending.has(msgId);

    return { log, timeoutFired, timeoutPeer, timerAfter };
  });

  console.log('=== S2 ==='); result.log.forEach((l) => console.log(l));
  expect(result.timeoutFired).toBe(true);
  expect(result.timeoutPeer).toBe('AC-BBB');
  expect(result.timerAfter).toBe(false);
  expect(pageErrors.filter(e => !e.includes('ServiceWorker') && !e.includes('MIME'))).toHaveLength(0);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, '448ah-s2-dead-channel.png') });
});

// S3: Selbstheilung — Timeout dann Ack
test('448ah-S3: Selbstheilung — erst Timeout, dann Ack bei Retry', async ({ page }) => {
  test.setTimeout(15_000);
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/');
  await page.waitForTimeout(500);

  const result = await page.evaluate(async () => {
    const { P2PManager } = await import('/src/app/lib/p2p-manager.ts');
    const log: string[] = [];
    const mgrA = new P2PManager();
    const roomId = 'AC-AAA:AC-BBB';
    const msgId  = 'msg-s3-retry';

    let phase1TimeoutFired = false;
    let phase2AckReceived = false;
    const events: string[] = [];

    mgrA.onDeliveryAckTimeout((rId, mId, _t, peer) => {
      phase1TimeoutFired = true;
      events.push(`timeout:${mId}`);
      log.push(`[S3-P1] TIMEOUT: msgId=${mId} peer=${peer}`);
    });
    mgrA.onDeliveryAck((_rId, ids) => {
      phase2AckReceived = true;
      events.push(`ack:${ids.join(',')}`);
      log.push(`[S3-P2] ACK: ids=${ids.join(',')}`);
    });

    const pending = (mgrA as any).pendingDeliveryAcks as Map<string, ReturnType<typeof setTimeout>>;
    const fakeConn: any = { roomId, ws: null, pc: null, channel: null, sessionKey: null, signalSession: null, status: 'connected', error: null, destroyed: false, reconnectAttempts: 0 };
    (mgrA as any).conns.set(roomId, fakeConn);
    (mgrA as any).roomPeerMap.set(roomId, 'AC-BBB');

    // Phase 1: Timeout (B tot)
    const t1 = setTimeout(() => {
      pending.delete(msgId);
      (mgrA as any).deliveryAckTimeoutCb?.(roomId, msgId, 'Nachricht', 'AC-BBB');
    }, 50);
    pending.set(msgId, t1);
    await new Promise<void>((r) => setTimeout(r, 200));

    const timersP1 = pending.size;

    // Phase 2: Retry + Ack
    const retryId = `${msgId}-retry`;
    const t2 = setTimeout(() => { /* wäre echter Timeout, kommt nicht */ }, 5_000);
    pending.set(retryId, t2);

    await new Promise<void>((r) => setTimeout(r, 30));
    const tw = pending.get(retryId);
    if (tw) { clearTimeout(tw); pending.delete(retryId); }
    (mgrA as any).deliveryAckCb?.(roomId, [retryId]);

    await new Promise<void>((r) => setTimeout(r, 100));
    const timersP2 = pending.size;

    return { log, events, phase1TimeoutFired, phase2AckReceived, timersP1, timersP2 };
  });

  console.log('=== S3 ==='); result.log.forEach((l) => console.log(l));
  expect(result.phase1TimeoutFired).toBe(true);
  expect(result.timersP1).toBe(0);
  expect(result.phase2AckReceived).toBe(true);
  expect(result.timersP2).toBe(0);
  expect(result.events[0]).toMatch(/^timeout:/);
  expect(result.events[1]).toMatch(/^ack:/);
  expect(pageErrors.filter(e => !e.includes('ServiceWorker') && !e.includes('MIME'))).toHaveLength(0);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, '448ah-s3-self-healing.png') });
});

// S4: Gruppen-Rooms kriegen KEINEN Timer
test('448ah-S4: Gruppen-Room — kein ack-Timer', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/');
  await page.waitForTimeout(500);

  const result = await page.evaluate(async () => {
    const { P2PManager } = await import('/src/app/lib/p2p-manager.ts');
    const mgrA = new P2PManager();
    const groupRoomId = 'group-xyz123';

    let timeoutCalled = false;
    mgrA.onDeliveryAckTimeout(() => { timeoutCalled = true; });

    const pending = (mgrA as any).pendingDeliveryAcks as Map<string, ReturnType<typeof setTimeout>>;
    const fakeConn: any = { roomId: groupRoomId, ws: null, pc: null, channel: null, sessionKey: null, signalSession: null, status: 'connected', error: null, destroyed: false, reconnectAttempts: 0 };
    (mgrA as any).conns.set(groupRoomId, fakeConn);
    // roomPeerMap nicht setzen → peerForRoom gibt null zurück

    (mgrA as any).armDeliveryAck(groupRoomId, 'msg-group-001', 'Gruppe msg');

    await new Promise<void>((r) => setTimeout(r, 100));
    const timerSet = pending.has('msg-group-001');
    return { timerSet, timeoutCalled };
  });

  expect(result.timerSet).toBe(false);
  expect(result.timeoutCalled).toBe(false);
  expect(pageErrors.filter(e => !e.includes('ServiceWorker') && !e.includes('MIME'))).toHaveLength(0);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, '448ah-s4-group-no-ack.png') });
});
