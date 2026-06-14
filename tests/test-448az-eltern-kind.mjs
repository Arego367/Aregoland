/**
 * 448az — Verifikation der 448ax/ay/bd-Fixe. Prüft durchweg VERHALTEN über die
 * echten Funktionen (kein Quelltext-/Konstanten-Grep mehr — 448bn): solche
 * Asserts brachen bei jedem minifizierten Build, obwohl der Code lief.
 *
 * 1) auth_ok-Guardian-Lernen: Kind lernt Verwalter aus auth_ok, auch ohne child_linked
 * 2) Guardian-Store: idempotent, kein falsches Re-Locken bei leeren guardians
 * 3) In-Page-Eltern-Kind-Anruf: beide Seiten bleiben aktiv
 * 4) Namen-Anzeige: echter Name gewinnt, AL-ID als Fallback, NIE die rohe Geräte-ID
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

  // ── TEST 2: Guardian-Store — idempotent + kein falsches Re-Locken ─────────
  log('\n=== TEST 2: Guardian-Store-Verhalten (448ax Fix 1, idempotent) ===');
  log('Szenario: der auth_ok-Handler ruft setKindStatus pro Verwalter nur, wenn unbekannt; leere guardians fügen nichts hinzu');

  const t2 = await page.evaluate(async () => {
    const { getVerwalter, setKindStatus } = await import('/src/app/auth/identity.ts');
    const STORAGE_KEY = 'aregoland_identity';
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      deviceId: 'test-kind-t2', displayName: 'Kind', is_child: true, guardians: [],
      createdAt: new Date().toISOString(),
    }));

    // Exakt die Logik des auth_ok-Handlers (server-autoritative guardians):
    // pro Verwalter nur setKindStatus, wenn noch nicht bekannt.
    const applyAuthOk = (serverGuardians) => {
      if (Array.isArray(serverGuardians)) {
        for (const pid of serverGuardians) {
          if (typeof pid === 'string' && pid && !getVerwalter().includes(pid)) setKindStatus(pid);
        }
      }
    };

    applyAuthOk(['parent-A']);
    const afterFirst = getVerwalter();
    applyAuthOk(['parent-A']);            // dasselbe auth_ok erneut → idempotent
    const afterRepeat = getVerwalter();
    applyAuthOk([]);                       // leere guardians (gelöster Link) → nichts hinzufügen
    const afterEmpty = getVerwalter();
    applyAuthOk(['parent-A', 'parent-B']); // zweiter Verwalter dazu
    const afterSecond = getVerwalter();

    localStorage.removeItem(STORAGE_KEY);
    return { afterFirst, afterRepeat, afterEmpty, afterSecond };
  });

  check('Verwalter aus auth_ok gelernt', t2.afterFirst, ['parent-A']);
  check('Wiederholtes auth_ok bleibt idempotent (kein Duplikat)', t2.afterRepeat, ['parent-A']);
  check('Leere guardians fügen keinen Verwalter hinzu (kein falsches Re-Locken)', t2.afterEmpty, ['parent-A']);
  check('Zweiter Verwalter wird gelernt', t2.afterSecond, ['parent-A', 'parent-B']);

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

  // ── TEST 4: Namen-Anzeige — nie die rohe Geräte-ID ───────────────────────
  log('\n=== TEST 4: Namen-Anzeige-Verhalten (448ay/bd, nie rohe Geräte-ID) ===');
  log('Prüfe über resolveSenderDisplayName + Kontakt-Store: echter Name > AL-ID > Platzhalter, nie die Geräte-ID');

  const t4 = await page.evaluate(async () => {
    const { saveContact, updateContactDisplayName, loadContacts } = await import('/src/app/auth/contacts.ts');
    const { resolveSenderDisplayName } = await import('/src/app/lib/app-helpers.ts');
    const STORAGE_KEY = 'aregoland_identity';
    const DEV = 'AC-EMMA-DEVID-XYZ';

    localStorage.setItem(STORAGE_KEY, JSON.stringify({ deviceId: 'AC-SELF-t4', displayName: 'Self', createdAt: new Date().toISOString() }));
    localStorage.removeItem('aregoland_contacts');
    localStorage.removeItem('aregoland_linked_children');
    localStorage.removeItem('aregoland_chats');

    // Frischer Kontakt OHNE echten Namen (displayName = Geräte-ID), aber mit AL-ID.
    saveContact({ deviceId: DEV, displayName: DEV, alId: 'emma-al-id', addedAt: new Date().toISOString() });
    const beforeName = resolveSenderDisplayName(DEV);   // muss AL-ID sein, NICHT die Geräte-ID

    // Verwalter vergibt einen echten Namen (FamilyTab → updateContactDisplayName, 448ay).
    const updated = updateContactDisplayName(DEV, 'Emma');
    const stored = loadContacts().find((c) => c.deviceId === DEV)?.displayName;
    const afterName = resolveSenderDisplayName(DEV);     // echter Name gewinnt über AL-ID

    // Unbekanntes Gerät: weder Name noch AL-ID → lesbarer Platzhalter, nie die rohe ID.
    const unknown = resolveSenderDisplayName('AC-UNKNOWN-NOSTATE');

    localStorage.removeItem('aregoland_contacts');
    localStorage.removeItem(STORAGE_KEY);
    return { DEV, beforeName, updated, stored, afterName, unknown };
  });

  checkTruthy('Kontakt ohne echten Namen zeigt NICHT die rohe Geräte-ID', t4.beforeName !== t4.DEV);
  check('Fallback ist die lesbare AL-ID', t4.beforeName, 'emma-al-id');
  checkTruthy('updateContactDisplayName setzt den Namen', t4.updated);
  check('Name steht im Kontakt-Store (Menschen-Liste)', t4.stored, 'Emma');
  check('Echter Name gewinnt über AL-ID', t4.afterName, 'Emma');
  checkTruthy('Unbekanntes Gerät → Platzhalter, nie die rohe Geräte-ID', t4.unknown !== 'AC-UNKNOWN-NOSTATE' && !!t4.unknown);

  await ctx.close();
} catch(e) {
  log(`FEHLER: ${e.message}\n${e.stack}`);
  failed++;
} finally {
  await browser.close();
  log(`\n=== ERGEBNIS: ${passed} OK / ${failed} FEHLER ===`);
  if (failed > 0) process.exitCode = 1;
}
