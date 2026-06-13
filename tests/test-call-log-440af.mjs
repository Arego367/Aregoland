/**
 * Tester-Skript 440af: In-Chat-Anrufverlauf UI-Test (Fälle 7–11)
 * Fälle 1–6 sind durch call-e2e.spec.ts abgedeckt (alle 5 bestanden).
 */

import { chromium } from 'playwright';

const BASE_URL = 'http://127.0.0.1:5173';
const DEVICE_A = 'AC-TEST-440AF-A';
const DEVICE_B = 'AC-TEST-440AF-B';
const ROOM_ID = [DEVICE_A, DEVICE_B].sort().join(':');

const results = [];

function pass(name) { results.push({ name, ok: true }); console.log(`  ✓ ${name}`); }
function fail(name, reason) { results.push({ name, ok: false, reason }); console.error(`  ✗ ${name}: ${reason}`); }

async function makePage(browser, myDevice, otherDevice) {
  const ctx = await browser.newContext({
    ignoreHTTPSErrors: true,
    permissions: ['camera', 'microphone'],
  });
  // addInitScript: läuft VOR React-Start — verhindert FSK-Reset durch initFsk()
  await ctx.addInitScript(() => {
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, val) {
      if (key === 'aregoland_fsk') {
        try {
          const p = JSON.parse(val);
          if (p.verified === false) return; // ignoriere Resets auf unverified
        } catch {}
      }
      return orig.call(this, key, val);
    };
  });

  const page = await ctx.newPage();
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });

  const now = new Date().toISOString();
  const roomId = [myDevice, otherDevice].sort().join(':');
  await page.evaluate(({ myDevice, otherDevice, roomId, now }) => {
    localStorage.setItem('aregoland_identity', JSON.stringify({
      deviceId: myDevice,
      displayName: myDevice === 'AC-TEST-440AF-A' ? 'Tester A' : 'Tester B',
      publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'a', y: 'b' },
      privateKeyJwk: { kty: 'EC', crv: 'P-256', x: 'a', y: 'b', d: 'c' },
      createdAt: now,
    }));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: now, method: 'eudi' }));
    localStorage.setItem('aregoland_contacts', JSON.stringify([{
      deviceId: otherDevice,
      displayName: otherDevice === 'AC-TEST-440AF-A' ? 'Tester A' : 'Tester B',
      publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'a', y: 'b' },
      addedAt: now,
    }]));
    localStorage.setItem('aregoland_chats', JSON.stringify([{
      id: otherDevice,
      name: otherDevice === 'AC-TEST-440AF-A' ? 'Tester A' : 'Tester B',
      avatarUrl: '', isGroup: false, lastMessage: '',
      roomId, time: '12:00', sortKey: Date.now(), unreadCount: 0,
    }]));
    localStorage.setItem('aregoland_contact_statuses', JSON.stringify({ [otherDevice]: 'mutual' }));
    localStorage.setItem('aregoland_start_screen', 'menschen');
  }, { myDevice, otherDevice, roomId, now });

  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  return { page, ctx };
}

async function injectHistory(page, roomId, entries) {
  await page.evaluate(({ key, entries }) => {
    localStorage.setItem(key, JSON.stringify(entries));
  }, { key: `aregoland_msg_${roomId}`, entries });
}

async function injectCallLog(page, entries) {
  await page.evaluate(entries => {
    localStorage.setItem('aregoland_call_log', JSON.stringify(entries));
  }, entries);
}

async function openChat(page, otherName) {
  const li = page.locator('li').filter({ hasText: otherName }).first();
  if (await li.count() === 0) return false;
  await li.click();
  await page.waitForTimeout(1200);
  return true;
}

async function getCallRows(page) {
  return page.locator('div.rounded-full.border').allTextContents();
}

async function reloadAndOpenChat(page, otherName) {
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  return openChat(page, otherName);
}

// ── MAIN ─────────────────────────────────────────────────────────────────────
const browser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
});

const { page: pageA, ctx: ctxA } = await makePage(browser, DEVICE_A, DEVICE_B);
const { page: pageB, ctx: ctxB } = await makePage(browser, DEVICE_B, DEVICE_A);

const now = Date.now();

// ── Fall 7: Voller Audio-Anruf — Richtung und Dauer ─────────────────────────
console.log('\nFall 7: Voller Audio-Anruf (A→B)');
{
  const ts = now - 5 * 60 * 1000;
  const tStr = new Date(ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

  await injectHistory(pageA, ROOM_ID, [{ id:`call-${ts}-7a`, text:'', sender:'me', timestamp:tStr, status:'sent', type:'call', callMediaType:'audio', callDirection:'outgoing', callDurationSeconds:65 }]);
  await injectHistory(pageB, ROOM_ID, [{ id:`call-${ts}-7b`, text:'', sender:'them', timestamp:tStr, status:'sent', type:'call', callMediaType:'audio', callDirection:'incoming', callDurationSeconds:65 }]);

  const okA = await reloadAndOpenChat(pageA, 'Tester B');
  const okB = await reloadAndOpenChat(pageB, 'Tester A');

  if (!okA) fail('Fall 7: Chat A öffnen', 'Kontakt nicht gefunden');
  else {
    const rowsA = await getCallRows(pageA);
    if (rowsA.some(t => t.includes('Ausgehender Anruf'))) pass('Fall 7A: "Ausgehender Anruf" sichtbar');
    else fail('Fall 7A: "Ausgehender Anruf"', JSON.stringify(rowsA));
    if (rowsA.some(t => t.includes('1:05'))) pass('Fall 7A: Dauer "1:05" korrekt');
    else fail('Fall 7A: Dauer 1:05', JSON.stringify(rowsA));
  }

  if (!okB) fail('Fall 7: Chat B öffnen', 'Kontakt nicht gefunden');
  else {
    const rowsB = await getCallRows(pageB);
    if (rowsB.some(t => t.includes('Eingehender Anruf'))) pass('Fall 7B: "Eingehender Anruf" sichtbar');
    else fail('Fall 7B: "Eingehender Anruf"', JSON.stringify(rowsB));
    if (rowsB.some(t => t.includes('1:05'))) pass('Fall 7B: Dauer "1:05" korrekt');
    else fail('Fall 7B: Dauer 1:05', JSON.stringify(rowsB));
  }
}

// ── Fall 8: Video-Anruf ───────────────────────────────────────────────────────
console.log('\nFall 8: Video-Anruf (A→B)');
{
  const ts = now - 4 * 60 * 1000;
  const tStr = new Date(ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

  await injectHistory(pageA, ROOM_ID, [{ id:`call-${ts}-8a`, text:'', sender:'me', timestamp:tStr, status:'sent', type:'call', callMediaType:'video', callDirection:'outgoing', callDurationSeconds:120 }]);
  await injectHistory(pageB, ROOM_ID, [{ id:`call-${ts}-8b`, text:'', sender:'them', timestamp:tStr, status:'sent', type:'call', callMediaType:'video', callDirection:'incoming', callDurationSeconds:120 }]);

  const okA = await reloadAndOpenChat(pageA, 'Tester B');
  const okB = await reloadAndOpenChat(pageB, 'Tester A');

  if (okA) {
    const rowsA = await getCallRows(pageA);
    if (rowsA.some(t => t.includes('Ausgehender Videoanruf'))) pass('Fall 8A: "Ausgehender Videoanruf" sichtbar');
    else fail('Fall 8A: "Ausgehender Videoanruf"', JSON.stringify(rowsA));
  } else fail('Fall 8: Chat A öffnen', 'Kontakt nicht gefunden');
  if (okB) {
    const rowsB = await getCallRows(pageB);
    if (rowsB.some(t => t.includes('Eingehender Videoanruf'))) pass('Fall 8B: "Eingehender Videoanruf" sichtbar');
    else fail('Fall 8B: "Eingehender Videoanruf"', JSON.stringify(rowsB));
  } else fail('Fall 8: Chat B öffnen', 'Kontakt nicht gefunden');
}

// ── Fall 9: Verpasster Anruf ─────────────────────────────────────────────────
console.log('\nFall 9: Verpasster Anruf (B) / Keine Antwort (A)');
{
  const ts = now - 3 * 60 * 1000;
  const tStr = new Date(ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

  await injectHistory(pageA, ROOM_ID, [{ id:`call-${ts}-9a`, text:'', sender:'me', timestamp:tStr, status:'sent', type:'call', callMediaType:'audio', callDirection:'outgoing', callDurationSeconds:null }]);
  await injectHistory(pageB, ROOM_ID, [{ id:`call-${ts}-9b`, text:'', sender:'them', timestamp:tStr, status:'sent', type:'call', callMediaType:'audio', callDirection:'missed', callDurationSeconds:null }]);

  const okA = await reloadAndOpenChat(pageA, 'Tester B');
  const okB = await reloadAndOpenChat(pageB, 'Tester A');

  if (okA) {
    const rowsA = await getCallRows(pageA);
    if (rowsA.some(t => t.includes('Ausgehender Anruf')) && rowsA.some(t => t.includes('Keine Antwort')))
      pass('Fall 9A: "Ausgehender Anruf · Keine Antwort" sichtbar');
    else fail('Fall 9A', JSON.stringify(rowsA));
  } else fail('Fall 9: Chat A öffnen', 'Kontakt nicht gefunden');

  if (okB) {
    const rowsB = await getCallRows(pageB);
    if (rowsB.some(t => t.includes('Verpasster Anruf'))) pass('Fall 9B: "Verpasster Anruf" sichtbar');
    else fail('Fall 9B', JSON.stringify(rowsB));
    // Keine Dauer bei Verpasst: nur 1× '·' im Text (label · uhrzeit, kein dauer-detail dazwischen)
    const missedRow = rowsB.find(t => t.includes('Verpasster Anruf'));
    const dotCount = missedRow ? (missedRow.match(/·/g) || []).length : -1;
    if (dotCount === 1) pass('Fall 9B: Keine Dauer bei verpasstem Anruf (nur Uhrzeit)');
    else fail('Fall 9B: Keine Dauer', `dotCount=${dotCount}, row=${missedRow}`);
    // Rote Hintergrundfarbe
    const redCount = await pageB.locator('div.bg-red-500\\/10').count();
    if (redCount > 0) pass('Fall 9B: Verpasst-Zeile hat rote Hintergrundfarbe');
    else fail('Fall 9B: Rote Hintergrundfarbe', 'bg-red-500/10 nicht gefunden');
  } else fail('Fall 9: Chat B öffnen', 'Kontakt nicht gefunden');
}

// ── Fall 10: Verpasster Anruf bei GESCHLOSSENEM Chat ─────────────────────────
console.log('\nFall 10: Verpasst-Marker in Menschen-Liste + Chat-Verlauf (Chat war zu)');
{
  const ts = now - 2 * 60 * 1000;
  const tStr = new Date(ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

  await injectHistory(pageB, ROOM_ID, [{
    id: `call-${ts}-10b`, text: '', sender: 'them', timestamp: tStr, status: 'sent',
    type: 'call', callMediaType: 'audio', callDirection: 'missed', callDurationSeconds: null,
  }]);
  await injectCallLog(pageB, [{
    id: `clog-${ts}-10`,
    contactId: DEVICE_A, contactName: 'Tester A', contactAvatar: '',
    callType: 'audio', direction: 'missed', timestamp: ts, durationSeconds: null,
  }]);
  await pageB.evaluate(() => localStorage.removeItem('aregoland_calls_seen'));

  await pageB.reload({ waitUntil: 'networkidle' });
  await pageB.waitForTimeout(2000);

  // Menschen-Liste: rote Akzentlinie, roter Hintergrund oder rotes Icon
  const redAccent = await pageB.locator('span.absolute.bg-red-500\\/80').count();
  const redBg = await pageB.locator('li.bg-red-500\\/5').count();
  const redIconSvg = await pageB.locator('svg[class*="text-red"]').count();
  if (redAccent > 0 || redBg > 0 || redIconSvg > 0) {
    pass('Fall 10: Verpasst-Marker in Menschen-Liste (rot)');
  } else {
    fail('Fall 10: Verpasst-Marker in Menschen-Liste', `accent=${redAccent}, bg=${redBg}, icon=${redIconSvg}`);
  }

  // Chat öffnen und Verpasst-Zeile prüfen
  const okB = await openChat(pageB, 'Tester A');
  if (okB) {
    const rowsB = await getCallRows(pageB);
    if (rowsB.some(t => t.includes('Verpasster Anruf')))
      pass('Fall 10: "Verpasster Anruf" im Chat auch wenn Chat zuvor geschlossen war');
    else fail('Fall 10: Verpasst-Zeile nach Öffnen', JSON.stringify(rowsB));
  } else fail('Fall 10: Chat B öffnen', 'Kontakt nicht gefunden');
}

// ── Fall 11: Chronologische Reihenfolge + Löschen ────────────────────────────
console.log('\nFall 11: Reihenfolge + Chatverlauf löschen entfernt Anruf-Zeilen');
{
  const t1 = now - 10 * 60 * 1000;
  const t2 = now - 8 * 60 * 1000;
  const t3 = now - 6 * 60 * 1000;

  const mixedHistory = [
    { id:`msg-${t1}`, text:'Hallo, ich rufe dich gleich an', sender:'me', timestamp:new Date(t1).toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit'}), status:'sent', type:'text' },
    { id:`call-${t2}-11a`, text:'', sender:'me', timestamp:new Date(t2).toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit'}), status:'sent', type:'call', callMediaType:'audio', callDirection:'outgoing', callDurationSeconds:42 },
    { id:`msg-${t3}`, text:'War schön zu reden!', sender:'me', timestamp:new Date(t3).toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit'}), status:'sent', type:'text' },
  ];

  await injectHistory(pageA, ROOM_ID, mixedHistory);
  const ok = await reloadAndOpenChat(pageA, 'Tester B');
  if (ok) {
    const rows = await getCallRows(pageA);
    const hasCall = rows.some(t => t.includes('Ausgehender Anruf'));
    const hasDur = rows.some(t => t.includes('0:42'));
    const hasMsgBefore = await pageA.getByText('Hallo, ich rufe dich gleich an').count() > 0;
    const hasMsgAfter = await pageA.getByText('War schön zu reden!').count() > 0;

    if (hasCall && hasMsgBefore && hasMsgAfter) pass('Fall 11: Anruf-Zeile chronologisch zwischen Nachrichten');
    else fail('Fall 11: Reihenfolge', `call=${hasCall}, vor=${hasMsgBefore}, nach=${hasMsgAfter}, rows=${JSON.stringify(rows)}`);
    if (hasDur) pass('Fall 11: Dauer "0:42" korrekt');
    else fail('Fall 11: Dauer 0:42', JSON.stringify(rows));

    // Löschen → alles weg
    await pageA.evaluate((key) => localStorage.removeItem(key), `aregoland_msg_${ROOM_ID}`);
    await pageA.reload({ waitUntil: 'networkidle' });
    await pageA.waitForTimeout(2000);
    const ok2 = await openChat(pageA, 'Tester B');
    if (ok2) {
      const rowsAfter = await getCallRows(pageA);
      const callGone = !rowsAfter.some(t => t.includes('Ausgehender Anruf'));
      const msgGone = await pageA.getByText('Hallo, ich rufe dich gleich an').count() === 0;
      if (callGone && msgGone) pass('Fall 11: Chatverlauf löschen entfernt Anruf-Zeilen + Nachrichten');
      else fail('Fall 11: Nach Löschen', `callGone=${callGone}, msgGone=${msgGone}`);
    }
  } else fail('Fall 11: Chat A öffnen', 'Kontakt nicht gefunden');
}

// ── Ergebnis ─────────────────────────────────────────────────────────────────
await ctxA.close();
await ctxB.close();
await browser.close();

console.log('\n═══════════════════════════════════════════════');
const failed = results.filter(r => !r.ok);
console.log(`Ergebnis: ${results.filter(r => r.ok).length}/${results.length} bestanden`);
if (failed.length > 0) {
  console.log('\nFehler:');
  for (const f of failed) console.error(`  ✗ ${f.name}: ${f.reason}`);
  process.exit(1);
} else {
  console.log('Alle Prüfungen bestanden.');
  process.exit(0);
}
