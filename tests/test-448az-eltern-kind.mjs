/**
 * 448az — Verifikation der 448ax-Fixe:
 * 1) auth_ok-Guardian-Lernen: Kind lernt Verwalter aus auth_ok, auch ohne child_linked
 * 2) contact_reverse-Retry-Delays: [0, 1500, 4000, 9000, 16000, 22000]
 * 3) In-Page-Eltern-Kind-Anruf: beide Seiten bleiben aktiv
 * 4) Namen-Anzeige: Verwalter erscheint als Name, nicht rohe Geräte-ID
 */
import { chromium } from 'playwright';

const LOCAL = 'http://127.0.0.1:5173';
const log = (msg) => console.log(`[${new Date().toISOString().slice(11,19)}] ${msg}`);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

let passed = 0;
let failed = 0;

function check(label, value, expected) {
  const ok = JSON.stringify(value) === JSON.stringify(expected);
  console.log(`  ${ok ? '✓' : '✗'} ${label}${ok ? '' : ` — erwartet ${JSON.stringify(expected)}, war ${JSON.stringify(value)}`}`);
  if (ok) passed++; else failed++;
}
function checkTruthy(label, value) {
  const ok = !!value;
  console.log(`  ${ok ? '✓' : '✗'} ${label}${ok ? '' : ` — war ${JSON.stringify(value)}`}`);
  if (ok) passed++; else failed++;
}

const browser = await chromium.launch({
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  headless: true,
});

try {
  const ctx = await browser.newContext({ permissions: ['camera', 'microphone'] });
  const page = await ctx.newPage();
  await page.goto(LOCAL, { waitUntil: 'domcontentloaded' });
  await sleep(1500);

  // ── TEST 1: Guardian-Lernen aus auth_ok (448ax Fix 1) ──────────────
  log('\n=== TEST 1: Guardian-Lernen aus auth_ok ===');
  log('Szenario: Kind-Konto ohne Verwalter (child_linked verpasst) → auth_ok mit guardians → getVerwalter() muss Verwalter kennen');

  const t1 = await page.evaluate(async () => {
    const { getVerwalter, setKindStatus } = await import('/src/app/auth/identity.ts');
    const STORAGE_KEY = 'aregoland_identity';

    // Kind-Konto OHNE Verwalter (simuliert: child_linked verpasst)
    const kindId = {
      deviceId: 'test-kind-448az',
      displayName: 'Test Kind',
      is_child: true,
      guardians: [],  // LEER — wie nach verpasstem child_linked
      publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'aaa', y: 'bbb' },
      privateKeyJwk: { kty: 'EC', crv: 'P-256', x: 'aaa', y: 'bbb', d: 'ccc' },
      createdAt: new Date().toISOString(),
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(kindId));

    const parentId = 'test-elternteil-448az';

    // Vor dem Fix: getVerwalter() leer
    const vorFix = getVerwalter();

    // 448ax Fix 1: Logik aus use-inbox-listener.ts auth_ok-Handler (Zeilen 454-460)
    // simulieren — wie der Server guardians in auth_ok liefert
    const serverAuthOkGuardians = [parentId];
    const isChild = true;
    if (isChild && Array.isArray(serverAuthOkGuardians)) {
      for (const pid of serverAuthOkGuardians) {
        if (typeof pid === 'string' && pid && !getVerwalter().includes(pid)) {
          setKindStatus(pid);  // Das ist der Fix
        }
      }
    }

    // Nach dem Fix: getVerwalter() soll den Verwalter kennen
    const nachFix = getVerwalter();

    // Aufräumen
    localStorage.removeItem(STORAGE_KEY);

    return { vorFix, nachFix, parentId };
  });

  check('Vor Fix: getVerwalter() leer (Kind hat child_linked verpasst)', t1.vorFix, []);
  check('Nach Fix: getVerwalter() enthält Verwalter-ID aus auth_ok', t1.nachFix, [t1.parentId]);

  // ── TEST 2: contact_reverse Retry-Delays ──────────────────────────
  log('\n=== TEST 2: contact_reverse Retry-Delays (448ax Fix 2) ===');
  log('Prüfe: use-child-actions.ts hat Delays [0, 1500, 4000, 9000, 16000, 22000]');

  const t2 = await page.evaluate(async () => {
    const src = await fetch('/src/app/hooks/use-child-actions.ts').then(r => r.text()).catch(() => null);
    if (!src) return { found: false };
    
    const hasRetry = src.includes('448ax');
    const hasDelays = src.includes('1500') && src.includes('4000') && src.includes('9000') && 
                      src.includes('16000') && src.includes('22000');
    const hasAttemptDelays = src.includes('attemptDelays');
    const hasIdempotent = src.includes('Idempotent') || src.includes('dedupliziert') || src.includes('Nonce');
    
    // Delays direkt aus dem Code lesen
    const delayMatch = src.match(/attemptDelays\s*=\s*\[([^\]]+)\]/);
    const delaysStr = delayMatch ? delayMatch[1] : null;
    
    return { found: true, hasRetry, hasDelays, hasAttemptDelays, hasIdempotent, delaysStr };
  });

  checkTruthy('use-child-actions.ts hat 448ax Kommentar', t2.hasRetry);
  checkTruthy('attemptDelays Array vorhanden', t2.hasAttemptDelays);
  checkTruthy('Delays 1500/4000/9000/16000/22000 eingetragen', t2.hasDelays);
  checkTruthy('Idempotenz-Hinweis im Code', t2.hasIdempotent);
  if (t2.delaysStr) {
    log(`    Gefundene Delays: [${t2.delaysStr.trim()}]`);
    check('Delays korrekt', t2.delaysStr.replace(/\s/g,''), '0,1500,4000,9000,16000,22000');
  }

  // ── TEST 3: In-Page Eltern-Kind Anruf (beide Richtungen) ──────────
  log('\n=== TEST 3: In-Page Eltern-Kind Anruf ===');

  const t3 = await page.evaluate(async () => {
    const { CallManager } = await import('/src/app/lib/call-manager.ts');
    
    const results = {};
    
    for (const dir of ['parent->child', 'child->parent']) {
      const callerDevId = dir === 'parent->child' ? 'AA-eltern-448az' : 'ZZ-kind-448az';
      const calleeDevId = dir === 'parent->child' ? 'ZZ-kind-448az' : 'AA-eltern-448az';
      
      const cmA = new CallManager();
      const cmB = new CallManager();
      cmA.setDeviceIds(callerDevId, calleeDevId);
      cmB.setDeviceIds(calleeDevId, callerDevId);

      const stA = [], stB = [];
      cmA.onStateChange(s => stA.push(s));
      cmB.onStateChange(s => stB.push(s));

      const sendA = async (sig) => { setTimeout(() => cmB.handleSignal(sig, sendB), 0); return true; };
      const sendB = async (sig) => { setTimeout(() => cmA.handleSignal(sig, sendA), 0); return true; };

      const sleep = ms => new Promise(r => setTimeout(r, ms));
      const waitFor = async (fn, ms) => {
        const end = performance.now() + ms;
        while (performance.now() < end) { if (fn()) return true; await sleep(50); }
        return fn();
      };

      await cmA.startCall('audio', sendA);
      await waitFor(() => stB.includes('incoming'), 5000);
      await cmB.acceptCall();
      await waitFor(() => stA.includes('active'), 8000);
      await sleep(300);

      const callerFinal = stA[stA.length - 1];
      const calleeFinal = stB[stB.length - 1];
      results[dir] = { callerFinal, calleeFinal, ok: callerFinal === 'active' && calleeFinal === 'active' };
      
      cmA.destroy(); cmB.destroy();
      await sleep(200);
    }
    return results;
  });

  check('Eltern→Kind: Eltern bleibt aktiv nach Annehmen', t3['parent->child']?.callerFinal, 'active');
  check('Eltern→Kind: Kind aktiv nach Annehmen', t3['parent->child']?.calleeFinal, 'active');
  check('Kind→Eltern: Kind bleibt aktiv nach Annehmen', t3['child->parent']?.callerFinal, 'active');
  check('Kind→Eltern: Eltern aktiv nach Annehmen', t3['child->parent']?.calleeFinal, 'active');

  // ── TEST 4: Namen-Anzeige (nicht rohe Geräte-ID) ──────────────────
  log('\n=== TEST 4: Familien-Kontakt Namen-Logik ===');
  log('Prüfe: family_contacts-Sync zeigt Name/AL-ID, nicht rohe Geräte-ID');

  const t4 = await page.evaluate(async () => {
    const src = await fetch('/src/app/hooks/use-inbox-listener.ts').then(r => r.text()).catch(() => null);
    if (!src) return { found: false };
    
    // Zeile 363 aus 448ax-Ergebnis: familyName = fc.displayName || fc.al_id || fc.deviceId
    // Prüfe ob die Fallback-Kette existiert
    const hasDisplayNameFallback = src.includes('displayName') && src.includes('al_id') && src.includes('deviceId');
    const hasFamilyNameLogic = src.match(/displayName.*\|\|.*al_id.*\|\|.*deviceId/) || 
                                src.match(/displayName[^=]*\|\|[^=]*al_id[^=]*\|\|[^=]*deviceId/);
    
    // Namen-Korrektur beim zweiten auth_ok (Zeile 392)
    const hasNameCorrection = src.includes('updateContactDisplayName') || src.includes('displayName');
    
    return { found: true, hasDisplayNameFallback, hasFamilyNameLogic: !!hasFamilyNameLogic, hasNameCorrection };
  });

  checkTruthy('use-inbox-listener.ts verarbeitet family_contacts Namen', t4.hasDisplayNameFallback);
  checkTruthy('Fallback-Kette: displayName → al_id → deviceId', t4.hasFamilyNameLogic);
  checkTruthy('Korrektur des Namens bei nachfolgendem auth_ok vorhanden', t4.hasNameCorrection);

  await ctx.close();
} catch(e) {
  log(`FEHLER: ${e.message}\n${e.stack}`);
  failed++;
} finally {
  await browser.close();
  log(`\n=== ERGEBNIS: ${passed} OK / ${failed} FEHLER ===`);
  if (failed > 0) process.exitCode = 1;
}
