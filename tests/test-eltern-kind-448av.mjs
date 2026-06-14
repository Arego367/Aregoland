/**
 * 448av: Repro-Test — Eltern-Kind Anruf mit Kind-locked State.
 * Testet ob der CallManager im Eltern-Kind-Fall anders verhält als normale Accounts.
 * Testet Variante A: Kind-Locked (is_child=true, FSK=0) vs Variante B: normales Konto.
 */

import { chromium } from 'playwright';

const LOCAL = 'http://127.0.0.1:5173';
const log = (msg) => console.log(`[${new Date().toISOString().slice(11,19)}] ${msg}`);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/**
 * Testet einen vollständigen Anruf-Ablauf IN EINER SEITE (wie call-e2e.spec.ts).
 * Beide CallManager-Instanzen in derselben Seite — kein Cross-Context-Problem.
 * childMode: ob der Angerufene als Kind-Konto eingerichtet ist.
 */
async function runInPageCallTest(page, callerLabel, calleeLabel, childMode) {
  log(`\n--- ${callerLabel} → ${calleeLabel} (Kind-Modus: ${childMode}) ---`);

  // Wenn childMode=true: Callee-ID wird in localStorage als Kind markiert
  const result = await page.evaluate(async ({ childMode }) => {
    const { CallManager } = await import('/src/app/lib/call-manager.ts');
    const { isChildStrangerScreened } = await import('/src/app/lib/child-lock.ts');

    // IDs für den Test
    const callerDeviceId = 'AA-test-caller-' + Date.now();
    const calleeDeviceId = 'ZZ-test-callee-' + Date.now(); // ZZ > AA → Callee ist höhere ID

    // Wenn childMode: Callee als Kind in localStorage markieren
    if (childMode) {
      const fsk = JSON.stringify({ level: 0, verified: false, verifiedAt: null, method: null });
      localStorage.setItem('aregoland_fsk', fsk);
      const identity = { deviceId: calleeDeviceId, is_child: true, guardians: [callerDeviceId] };
      localStorage.setItem('aregoland_identity', JSON.stringify(identity));
    }

    // Zwei CallManager (wie call-e2e.spec.ts)
    const cmA = new CallManager();
    const cmB = new CallManager();
    cmA.setDeviceIds(callerDeviceId, calleeDeviceId);
    cmB.setDeviceIds(calleeDeviceId, callerDeviceId);

    const callerStates = [];
    const calleeStates = [];
    let callerRemote = false, calleeRemote = false;
    cmA.onStateChange(s => callerStates.push(s));
    cmB.onStateChange(s => calleeStates.push(s));
    cmA.onStreamsChange((_l, r) => { if (r?.getTracks().length) callerRemote = true; });
    cmB.onStreamsChange((_l, r) => { if (r?.getTracks().length) calleeRemote = true; });

    // Direkter Relay (wie call-e2e.spec.ts, kein Cross-Context)
    const sendA = async (sig) => { setTimeout(() => cmB.handleSignal(sig, sendB), 0); return true; };
    const sendB = async (sig) => { setTimeout(() => cmA.handleSignal(sig, sendA), 0); return true; };

    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const waitFor = async (fn, ms) => {
      const end = performance.now() + ms;
      while (performance.now() < end) {
        if (fn()) return true;
        await sleep(50);
      }
      return fn();
    };

    // Anruf starten
    await cmA.startCall('audio', sendA);

    // Warten bis Callee "incoming"
    const calleeIncoming = await waitFor(() => calleeStates.includes('incoming'), 5000);
    if (!calleeIncoming) return { error: 'Callee erreichte "incoming" nicht', callerStates, calleeStates };

    // Callee nimmt an
    await cmB.acceptCall();

    // Warten auf "active" auf beiden Seiten oder Timeout
    await waitFor(() => callerStates.includes('active'), 8000);
    await sleep(500);

    const callerFinal = callerStates[callerStates.length - 1];
    const calleeFinal = calleeStates[calleeStates.length - 1];

    // childMode-Cleanup
    if (childMode) {
      localStorage.removeItem('aregoland_fsk');
      localStorage.removeItem('aregoland_identity');
    }

    return {
      callerStates, calleeStates,
      callerFinal, calleeFinal,
      callerRemote, calleeRemote,
      ok: callerFinal === 'active' && calleeFinal === 'active',
    };
  }, { childMode });

  if (result.error) {
    log(`FEHLER: ${result.error}`);
    return false;
  }

  log(`${callerLabel}-States: ${JSON.stringify(result.callerStates)}`);
  log(`${calleeLabel}-States: ${JSON.stringify(result.calleeStates)}`);
  log(`Remote-Streams — ${callerLabel}: ${result.callerRemote}, ${calleeLabel}: ${result.calleeRemote}`);

  if (result.ok) {
    log(`OK: Beide aktiv`);
  } else {
    log(`PROBLEM: ${callerLabel}=${result.callerFinal}, ${calleeLabel}=${result.calleeFinal}`);
    if (result.callerFinal !== 'active') log(`→ Anrufer-Seite NICHT aktiv nach Annehmen (448au-Bug)`);
  }
  return result.ok;
}

async function main() {
  const browser = await chromium.launch({
    args: ['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'],
    headless: true,
  });

  try {
    const ctx = await browser.newContext({ permissions: ['camera','microphone'] });
    const page = await ctx.newPage();
    await page.goto(LOCAL, { waitUntil: 'domcontentloaded' });
    await sleep(1500);

    // Test 1: Normale Konten (Referenz — sollte OK sein)
    log('\n=== TEST 1: NORMALE KONTEN (Referenz) ===');
    const t1 = await runInPageCallTest(page, 'NormA', 'NormB', false);

    // Test 2: Eltern→Kind (Kind ist child-locked)
    log('\n=== TEST 2: ELTERN→KIND (Kind ist FSK-0, is_child=true) ===');
    const t2 = await runInPageCallTest(page, 'Eltern', 'Kind', true);

    log('\n=== ZUSAMMENFASSUNG ===');
    log(`Normale Konten: ${t1 ? 'OK' : 'FEHLER'}`);
    log(`Eltern→Kind: ${t2 ? 'OK' : 'FEHLER'}`);

    if (!t1 && !t2) log('Beide Tests fehlgeschlagen — Infrastruktur-Problem');
    else if (t1 && !t2) log('NUR Eltern-Kind-Fall bricht — Bug ist Kind-spezifisch');
    else if (!t1 && t2) log('Referenz bricht, Kind-Fall OK — unerwartetes Muster');
    else log('Beide OK — Bug tritt NICHT auf CallManager-Ebene auf (liegt in UI oder Netzwerk)');

    await ctx.close();
  } catch(e) {
    log(`FEHLER: ${e.message}`);
  } finally {
    await browser.close();
    log('Fertig.');
  }
}

main();
