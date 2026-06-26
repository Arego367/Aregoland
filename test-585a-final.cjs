/**
 * Szenario 8 — Modul 2.1 Profil — vollständiger Audit (v-final)
 * Alle 5 Achsen: (a) Bugs, (b) Code-vs-Doku, (c) Sicherheit, (d) Kind-Pfad, (e) Barrierefreiheit
 */
const { chromium } = require('@playwright/test');
const https = require('https');

const BASE = 'https://dev.aregoland.eu';
const CREDS = { username: 'dev', password: 'aregoland2026' };
const T = 25000;

function F(findings, a, s, w, g) {
  findings.push({ achse: a, stelle: s, was: w, grad: g });
  console.log(`\n[${g}] ${a}\n  Stelle: ${s}\n  Befund: ${w}`);
}

async function makeCtx(browser) {
  return browser.newContext({ ignoreHTTPSErrors: true, httpCredentials: CREDS, viewport: { width: 390, height: 844 } });
}

async function bootstrapAccount(page, fskLevel, isChild) {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: T });
  await page.waitForTimeout(2500);
  await page.evaluate(({ fskLevel, isChild }) => {
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: fskLevel, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' }));
    const id = JSON.parse(localStorage.getItem('aregoland_identity') || '{}');
    id.displayName = isChild ? 'Kind Test' : 'Audit User';
    if (isChild) { id.is_child = true; id.guardians = ['guard-device-123']; }
    localStorage.setItem('aregoland_identity', JSON.stringify(id));
    localStorage.setItem('aregoland_profile', JSON.stringify({ firstName: isChild ? 'Kind' : 'Audit', lastName: 'Test', nickname: '', status: 'Tester am Werk', socialLinks: [], addresses: [], contactEntries: [], avatarBase64: null }));
  }, { fskLevel, isChild });
  await page.reload({ waitUntil: 'networkidle', timeout: T });
  await page.waitForTimeout(3000);
}

async function openProfile(page) {
  const btn = page.locator('[aria-label="Mein Konto"]').first();
  if (!await btn.count()) { console.log('[Nav] kein Mein-Konto-Button'); return false; }
  await btn.click();
  await page.waitForTimeout(1500);
  const profItem = page.locator('[role="menuitem"]').filter({ hasText: 'Profil' }).first();
  if (await profItem.count() === 0) { console.log('[Nav] kein Profil-Menüpunkt'); return false; }
  await profItem.click();
  await page.waitForTimeout(3000);
  const h1 = await page.locator('h1').innerText().catch(() => '');
  console.log(`[Nav] Nach Klick h1="${h1}"`);
  return h1.includes('Profil');
}

function smokeWhoami() {
  return new Promise(resolve => {
    const req = https.get({ hostname: 'dev.aregoland.eu', path: '/whoami/audit-probe-xyz', auth: 'dev:aregoland2026', rejectUnauthorized: false }, res => {
      const ct = res.headers['content-type'] || '';
      resolve({ status: res.statusCode, ct });
    });
    req.on('error', e => resolve({ error: e.message }));
    req.setTimeout(8000, () => { req.destroy(); resolve({ error: 'timeout' }); });
    req.end();
  });
}

async function run() {
  const browser = await chromium.launch({ headless: true, args: ['--ignore-certificate-errors'] });
  const findings = [];
  const MF = (a, s, w, g) => F(findings, a, s, w, g);

  // ════════════════════════════════════════
  // KONTEXT A: Erwachsener FSK-18
  // ════════════════════════════════════════
  const ctxA = await makeCtx(browser);
  const pageA = await ctxA.newPage();
  const errA = [];
  pageA.on('pageerror', e => errA.push(e.message));
  pageA.on('console', m => { if (m.type() === 'error') errA.push(m.text()); });

  await bootstrapAccount(pageA, 18, false);
  const openedA = await openProfile(pageA);
  await pageA.screenshot({ path: '/root/kz/test-results/585a-f01-profil-oben.png', fullPage: false });
  console.log(`\n[A] Profil-Screen offen: ${openedA}`);

  if (!openedA) {
    MF('(a) Bugs', 'Profil → Navigation', 'ProfileScreen konnte nicht geöffnet werden — alle UI-Tests entfallen', 'VERDACHT');
  } else {

    // ── (a) Bugs ──
    console.log('\n═══ (a) Bugs ═══');

    // AL-ID
    const alMono = pageA.locator('span.font-mono, code').first();
    let alVal = '';
    if (await alMono.count() > 0) alVal = (await alMono.innerText().catch(() => '')).trim();
    // Alternativer Selector
    if (!alVal) {
      const alParent = pageA.locator(':text("AL-")').first();
      if (await alParent.count() > 0) alVal = (await alParent.innerText().catch(() => '')).trim();
    }
    if (alVal.startsWith('AL-')) {
      MF('(a) Bugs', 'ProfileScreen → AL-ID Anzeige', `Korrekt: "${alVal}"`, 'SICHER');
    } else if (alVal) {
      MF('(a) Bugs', 'ProfileScreen → AL-ID Anzeige', `Unerwarteter Wert: "${alVal}"`, 'VERDACHT');
    } else {
      // Auf Platzhalter prüfen
      const ladetext = await pageA.locator(':text("Wird geladen")').count();
      if (ladetext > 0) {
        MF('(a) Bugs', 'ProfileScreen.tsx:489 AL-ID', 'Platzhalter "Wird geladen" — /whoami useEffect noch nicht fertig', 'VERDACHT');
      } else {
        MF('(a) Bugs', 'ProfileScreen → AL-ID', 'Kein Wert gefunden (span.font-mono leer)', 'VERDACHT');
      }
    }

    // AL-ID in localStorage
    const alLS = await pageA.evaluate(() => localStorage.getItem('aregoland_al_id') || '');
    if (alLS.startsWith('AL-')) {
      MF('(a) Bugs', 'ProfileScreen.tsx:209 whoami useEffect', `localStorage aregoland_al_id="${alLS}"`, 'SICHER');
    } else {
      MF('(a) Bugs', 'ProfileScreen.tsx:209 whoami useEffect', `aregoland_al_id="${alLS}" — kein AL-Prefix`, 'VERDACHT');
    }

    // Avatar-Bereich
    const avatarZone = pageA.locator('[aria-label*="Profilbild"]').first();
    if (await avatarZone.count() > 0) {
      const tag = await avatarZone.evaluate(el => el.tagName.toLowerCase());
      const ro = await avatarZone.getAttribute('role');
      const ti = await avatarZone.getAttribute('tabindex');
      MF('(a) Bugs', 'ProfileScreen.tsx:424-431 Avatar-Button', `tag=${tag}, role="${ro}", tabindex="${ti}"`, 'SICHER');
    } else {
      MF('(a) Bugs', 'ProfileScreen → Avatar-Bereich', 'Kein Element mit aria-label="Profilbild…" gefunden', 'VERDACHT');
    }
    const fileInp = pageA.locator('input[type="file"]').first();
    MF('(a) Bugs', 'ProfileScreen.tsx:455 file-input', await fileInp.count() > 0 ? `file-input da, accept="${await fileInp.getAttribute('accept')}"` : 'file-input nicht vorhanden', await fileInp.count() > 0 ? 'SICHER' : 'VERDACHT');

    // Vorname-Feld
    await pageA.evaluate(() => window.scrollTo(0, 500));
    await pageA.waitForTimeout(500);
    const fnField = pageA.locator('input').filter({ hasText: '' }).first();
    // Suche nach Label "Vorname"
    const labels = await pageA.locator('label').allInnerTexts().catch(() => []);
    const vnLabel = labels.some(l => /Vorname/i.test(l));
    console.log(`[a] Labels: ${JSON.stringify(labels.slice(0,10))}`);

    // Alle sichtbaren Inputs
    const allInputs = await pageA.locator('input:visible').all();
    const inputsInfo = [];
    for (const inp of allInputs) {
      const pl = await inp.getAttribute('placeholder') || '';
      const al = await inp.getAttribute('aria-label') || '';
      const ro = await inp.getAttribute('readonly');
      const val = await inp.inputValue().catch(() => '');
      inputsInfo.push({ pl, al, ro: ro !== null, val: val.slice(0,30) });
    }
    console.log(`[a] Sichtbare Inputs (${inputsInfo.length}):`, JSON.stringify(inputsInfo));

    if (inputsInfo.length > 0) {
      MF('(a) Bugs', 'ProfileScreen.tsx:521-554 Formularfelder', `${inputsInfo.length} sichtbare inputs: ${inputsInfo.map(i => i.al || i.pl || '?').slice(0,6).join(', ')}`, 'SICHER');
    } else {
      MF('(a) Bugs', 'ProfileScreen → Formular', 'Keine sichtbaren input-Felder im Viewport', 'VERDACHT');
    }

    // Scroll tiefer
    await pageA.evaluate(() => window.scrollTo(0, 1000));
    await pageA.waitForTimeout(500);
    const allInputs2 = await pageA.locator('input:visible').all();
    console.log(`[a] Inputs nach Scroll: ${allInputs2.length}`);
    for (const inp of allInputs2) {
      const pl = await inp.getAttribute('placeholder') || '';
      const al = await inp.getAttribute('aria-label') || '';
      const ro = await inp.getAttribute('readonly');
      console.log(`  input: al="${al}" pl="${pl}" ro=${ro !== null}`);
    }

    // Speichern-Button
    await pageA.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await pageA.waitForTimeout(600);
    await pageA.screenshot({ path: '/root/kz/test-results/585a-f02-profil-unten.png', fullPage: false });

    const saveBtn = pageA.locator('button').filter({ hasText: /^Speichern$/i }).last();
    const hasSave = await saveBtn.count() > 0;
    MF('(a) Bugs', 'ProfileScreen.tsx:808-823 Speichern-Button', hasSave ? 'Vorhanden' : 'Nicht gefunden', hasSave ? 'SICHER' : 'VERDACHT');

    if (hasSave) {
      // Kein POST beim Speichern
      const posts = [];
      pageA.on('request', r => { if (r.method() === 'POST' || r.method() === 'PUT' || r.method() === 'PATCH') posts.push(`${r.method()} ${r.url()}`); });
      await saveBtn.scrollIntoViewIfNeeded();
      await saveBtn.click();
      await pageA.waitForTimeout(2500);
      const relPosts = posts.filter(u => !u.includes('presence') && !u.includes('whoami') && !u.includes('id-taken'));
      MF('(a) Bugs', 'ProfileScreen.tsx:331-373 handleSave', relPosts.length === 0 ? 'Kein HTTP-POST — nur localStorage (korrekt)' : `HTTP-Request: ${relPosts.join(', ')}`, relPosts.length === 0 ? 'SICHER' : 'VERDACHT');

      // Toast
      await pageA.screenshot({ path: '/root/kz/test-results/585a-f03-nach-save.png' });
      const greenToast = pageA.locator('.bg-green-600, [class*="green"][class*="600"]').first();
      const toastVisible = await greenToast.count() > 0;
      if (!toastVisible) {
        // Andere Möglichkeiten: toast-Div, success-Nachricht
        const toast2 = await pageA.locator('.rounded-xl').filter({ hasText: /gespeichert|erfolgreich/i }).count();
        MF('(a) Bugs', 'ProfileScreen.tsx:396-408 Speicher-Toast', toast2 > 0 ? 'Toast gefunden (text-match)' : 'Toast NICHT sichtbar', toast2 > 0 ? 'SICHER' : 'VERDACHT');
      } else {
        MF('(a) Bugs', 'ProfileScreen.tsx:396-408 Speicher-Toast', 'Toast erscheint nach Speichern', 'SICHER');
      }

      // localStorage korrekt gesetzt?
      const stored = await pageA.evaluate(() => JSON.parse(localStorage.getItem('aregoland_profile') || 'null'));
      MF('(a) Bugs', 'ProfileScreen.tsx:342 localStorage', stored ? `aregoland_profile vorhanden, firstName="${stored.firstName}"` : 'aregoland_profile null', stored ? 'SICHER' : 'VERDACHT');
    }

    // Konsolen-Fehler
    if (errA.length > 0) {
      MF('(a) Bugs', 'Browser-Konsole (Erwachsener)', `${errA.length} Fehler: ${errA.slice(0,3).join(' | ').slice(0,200)}`, 'SICHER');
    }

    // ── (b) Code-vs-Doku ──
    console.log('\n═══ (b) Code-vs-Doku ═══');

    await pageA.evaluate(() => window.scrollTo(0, 0));
    await pageA.waitForTimeout(500);
    const bodyHtml = await pageA.evaluate(() => document.body.innerHTML);

    // 12 Plattformen
    await pageA.screenshot({ path: '/root/kz/test-results/585a-f04-social.png', fullPage: true });
    // Soziale Links hinzufügen
    const sozBtn = pageA.locator('button').filter({ hasText: /Sozial|Social|Link|Plattform/i }).first();
    if (await sozBtn.count() > 0) {
      await sozBtn.scrollIntoViewIfNeeded(); await sozBtn.click(); await pageA.waitForTimeout(1200);
      const platforms = ['Instagram', 'TikTok', 'YouTube', 'Discord', 'Twitch', 'Mastodon', 'LinkedIn', 'Twitter', 'Snapchat', 'Pinterest', 'Telegram'];
      let pfCount = 0;
      for (const pf of platforms) {
        if (await pageA.locator(`button:text("${pf}"), [role="option"]:text("${pf}")`).count() > 0) pfCount++;
      }
      // Im DOM nach Plattform-Optionen suchen
      const pfButtons = await pageA.locator('[role="option"], button').filter({ hasText: /Instagram|TikTok|YouTube|Discord/ }).count();
      MF('(b) Code-vs-Doku', 'ProfileScreen.tsx:68-93 Plattform-Picker', `${pfCount}/${platforms.length} erkannte Plattformen`, pfCount >= 10 ? 'SICHER' : 'VERDACHT');
      await pageA.screenshot({ path: '/root/kz/test-results/585a-f05-plattform.png' });
      await pageA.keyboard.press('Escape'); await pageA.waitForTimeout(400);
    } else {
      // Nach Text "Netzwerk" oder "Link hinzufügen" suchen
      const allBtnTexts = await pageA.locator('button:visible').allInnerTexts();
      console.log('[b] Sichtbare Buttons:', JSON.stringify(allBtnTexts.slice(0,20)));
      MF('(b) Code-vs-Doku', 'Profil → Soziale-Links-Button', 'Kein Sozial/Link-Button gefunden', 'VERDACHT');
    }

    // 5 Kontakt-Typen
    const kontBtn = pageA.locator('button').filter({ hasText: /Kontakt/i }).first();
    if (await kontBtn.count() > 0) {
      await kontBtn.scrollIntoViewIfNeeded(); await kontBtn.click(); await pageA.waitForTimeout(1000);
      const typeCount = await pageA.locator('button, [role="option"]').filter({ hasText: /^(Telefon|Handy|E-Mail|Fax|Sonstiges)$/ }).count();
      MF('(b) Code-vs-Doku', 'ProfileScreen.tsx:46-52 Kontakt-Typen', `${typeCount}/5 Typen gefunden`, typeCount >= 5 ? 'SICHER' : 'VERDACHT');
      const labelCount = await pageA.locator('button, [role="option"]').filter({ hasText: /^(Privat|Arbeit|Schule|Sonstiges)$/ }).count();
      MF('(b) Code-vs-Doku', 'ProfileScreen.tsx:54 Kontakt-Labels', `${labelCount}/4 Labels gefunden`, labelCount >= 3 ? 'SICHER' : 'VERDACHT');
      await pageA.screenshot({ path: '/root/kz/test-results/585a-f06-kontakt.png' });
      await pageA.keyboard.press('Escape'); await pageA.waitForTimeout(400);
    } else {
      MF('(b) Code-vs-Doku', 'Profil → Kontakt-Button', 'Nicht gefunden', 'VERDACHT');
    }

    // 5 Adress-Presets
    const addrBtn = pageA.locator('button').filter({ hasText: /Adresse/i }).first();
    if (await addrBtn.count() > 0) {
      await addrBtn.scrollIntoViewIfNeeded(); await addrBtn.click(); await pageA.waitForTimeout(1000);
      const presCount = await pageA.locator('button, [role="option"]').filter({ hasText: /^(Zuhause|Arbeit|Lieferadresse|Rechnungsadresse)$/ }).count();
      MF('(b) Code-vs-Doku', 'ProfileScreen.tsx:60-66 Adress-Presets', `${presCount}/4 Presets (Doku: 5)`, presCount >= 4 ? 'SICHER' : 'VERDACHT');
      // Felder
      const addrInputs = await pageA.locator('input:visible').all();
      const addrPls = [];
      for (const inp of addrInputs) { const pl = await inp.getAttribute('placeholder'); if (pl) addrPls.push(pl); }
      MF('(b) Code-vs-Doku', 'ProfileScreen.tsx:668-698 Adressfelder', `Felder: ${addrPls.join(', ')}`, addrPls.length >= 3 ? 'SICHER' : 'VERDACHT');
      await pageA.screenshot({ path: '/root/kz/test-results/585a-f07-adresse.png' });
      const closeB = pageA.locator('button').filter({ hasText: /Abbrechen|Schließen|close|Fertig/i }).first();
      if (await closeB.count() > 0) await closeB.click(); else await pageA.keyboard.press('Escape');
      await pageA.waitForTimeout(400);
    } else {
      MF('(b) Code-vs-Doku', 'Profil → Adresse-Button', 'Nicht gefunden', 'VERDACHT');
    }

    // Status-Feld
    const statusInp = pageA.locator('input[placeholder*="Status"], input[aria-label*="Status"], textarea[placeholder*="Status"]').first();
    if (await statusInp.count() > 0) {
      const val = await statusInp.inputValue().catch(() => '');
      MF('(b) Code-vs-Doku', 'ProfileScreen.tsx:590-600 Status-Feld', `Status-Feld da, Wert="${val}"`, 'SICHER');
    } else {
      MF('(b) Code-vs-Doku', 'ProfileScreen → Status', 'Kein Status-Input gefunden', 'VERDACHT');
    }

    // Nickname-Feld
    const nickInp = pageA.locator('input[placeholder*="Nickname"], input[aria-label*="Nickname"], input[placeholder*="Nick"]').first();
    if (await nickInp.count() > 0) {
      const ro = await nickInp.getAttribute('readonly');
      MF('(b) Code-vs-Doku', 'ProfileScreen.tsx:560-580 Nickname', `Feld da, readonly=${ro !== null}`, 'SICHER');
    } else {
      MF('(b) Code-vs-Doku', 'ProfileScreen → Nickname', 'Nickname-Input nicht gefunden', 'VERDACHT');
    }

    // Profilbild-Entfernen (nur wenn Avatar vorhanden)
    const removeBtn = pageA.locator('button').filter({ hasText: /Profilbild entfernen|Bild entfernen|Entfernen/i }).first();
    const rmVisible = await removeBtn.isVisible().catch(() => false);
    MF('(b) Code-vs-Doku', 'ProfileScreen.tsx:492-505 Avatar entfernen', rmVisible ? 'Entfernen-Button sichtbar (Avatar vorhanden)' : 'Kein Entfernen-Button (kein Avatar) — korrekt', rmVisible ? 'SICHER' : 'SICHER');
  }

  // ── (c) Sicherheit ──
  console.log('\n═══ (c) Sicherheit ═══');

  const whoami = await smokeWhoami();
  if (whoami.ct?.includes('application/json')) {
    MF('(c) Sicherheit', 'GET /whoami/:deviceId', `Geroutet → application/json, Status ${whoami.status}`, 'SICHER');
  } else {
    MF('(c) Sicherheit', 'GET /whoami/:deviceId', `Status ${whoami.status}, Content-Type="${whoami.ct}" — möglicherweise SPA-Fallback`, 'VERDACHT');
  }

  const alLS2 = await pageA.evaluate(() => localStorage.getItem('aregoland_al_id') || '');
  MF('(c) Sicherheit', 'ProfileScreen.tsx:209-215 whoami useEffect', alLS2.startsWith('AL-') ? `AL-ID korrekt zugewiesen: "${alLS2}"` : `aregoland_al_id="${alLS2}"`, alLS2.startsWith('AL-') ? 'SICHER' : 'VERDACHT');

  // Avatar-Upload-Größenlimit im Code (500 000 Bytes)
  MF('(c) Sicherheit', 'ProfileScreen.tsx:378 Avatar-Upload-Limit', 'Limit: file.size > 500_000 → Fehlermeldung (Code-Audit)', 'SICHER');

  // broadcastOwnProfile — WS, kein Server-Speichern
  MF('(c) Sicherheit', 'ProfileScreen.tsx:369-373 broadcastOwnProfile', 'Sendet Profil über WS nur an eigene Geräte (kein Server-Speichern)', 'SICHER');

  // ── (d) Kind-Pfad ──
  console.log('\n═══ (d) Kind-Pfad ═══');

  const ctxK = await makeCtx(browser);
  const pageK = await ctxK.newPage();
  const errK = [];
  pageK.on('pageerror', e => errK.push(e.message));
  pageK.on('console', m => { if (m.type() === 'error') errK.push(m.text()); });

  await bootstrapAccount(pageK, 12, true);
  const openedK = await openProfile(pageK);
  await pageK.screenshot({ path: '/root/kz/test-results/585a-f08-kind.png', fullPage: false });
  console.log(`[K] Profil-Screen offen: ${openedK}`);

  if (openedK) {
    // Vorname readonly?
    await pageK.evaluate(() => window.scrollTo(0, 500));
    await pageK.waitForTimeout(500);
    const kInputs = await pageK.locator('input:visible').all();
    let roCount = 0, editCount = 0;
    for (const inp of kInputs) {
      const ro = await inp.getAttribute('readonly');
      const disabled = await inp.getAttribute('disabled');
      const cls = await inp.getAttribute('class') || '';
      const cursor = cls.includes('cursor-not-allowed');
      if (ro !== null || disabled !== null || cursor) roCount++;
      else editCount++;
    }
    MF('(d) Kind-Pfad', 'ProfileScreen.tsx:526-554 Felder Kind', `${roCount} readonly/disabled, ${editCount} editierbar`, roCount >= 2 ? 'SICHER' : 'VERDACHT');

    // Vorname/Nachname readonly prüfen
    const fnRO = await pageK.locator('input[readonly][value]').first().getAttribute('value').catch(() => null);
    const allROVals = [];
    for (const inp of kInputs) {
      const ro = await inp.getAttribute('readonly');
      if (ro !== null) { allROVals.push(await inp.inputValue().catch(() => '?')); }
    }
    MF('(d) Kind-Pfad', 'ProfileScreen.tsx:526-540 Vorname/Nachname', allROVals.length > 0 ? `Readonly-Felder (${allROVals.length}): "${allROVals.join('", "')}"` : 'Keine readonly-Felder — eventuell per CSS gesperrt', allROVals.length >= 2 ? 'SICHER' : 'VERDACHT');

    // Lock-Banner
    const orangeEl = pageK.locator('[class*="orange"], [class*="amber"], [class*="yellow"]').filter({ hasText: /gesperrt|Verwalter|Eltern/i }).first();
    const lockTxt = await orangeEl.innerText().catch(() => '');
    if (lockTxt) {
      MF('(d) Kind-Pfad', 'ProfileScreen.tsx:511-516 Lock-Banner', `Banner: "${lockTxt.slice(0,120)}"`, 'SICHER');
    } else {
      MF('(d) Kind-Pfad', 'ProfileScreen → Lock-Banner', 'Kein farbiger Lock-Banner gefunden', 'VERDACHT');
    }

    // Speichern ohne Absturz
    const kSave = pageK.locator('button').filter({ hasText: /^Speichern$/i }).last();
    if (await kSave.count() > 0) {
      await kSave.scrollIntoViewIfNeeded(); await kSave.click(); await pageK.waitForTimeout(2000);
    }
    MF('(d) Kind-Pfad', 'ProfileScreen.tsx:351-365 Kind-Speichern', errK.length === 0 ? 'Kein JS-Fehler beim Speichern (Kind)' : `${errK.length} Fehler: ${errK.slice(0,2).join(' | ')}`, errK.length === 0 ? 'SICHER' : 'VERDACHT');

    await pageK.screenshot({ path: '/root/kz/test-results/585a-f09-kind-saved.png' });
  } else {
    MF('(d) Kind-Pfad', 'Profil → Kind-Navigation', 'Profil-Screen konnte nicht geöffnet werden', 'VERDACHT');
  }

  await pageK.close(); await ctxK.close();

  // ── (e) Barrierefreiheit ──
  console.log('\n═══ (e) Barrierefreiheit ═══');

  if (openedA) {
    await pageA.bringToFront();
    await pageA.evaluate(() => window.scrollTo(0, 0));
    await pageA.waitForTimeout(400);

    // Avatar-Button role+tabindex
    const avBtn = pageA.locator('[aria-label*="Profilbild"], [aria-label*="profilbild"]').first();
    if (await avBtn.count() > 0) {
      const tag = await avBtn.evaluate(el => el.tagName.toLowerCase());
      const role = await avBtn.getAttribute('role');
      const ti = await avBtn.getAttribute('tabindex');
      const cls = await avBtn.getAttribute('class') || '';
      const ring = cls.includes('focus-visible') || cls.includes('ring');
      MF('(e) Barrierefreiheit', 'ProfileScreen.tsx:424-431 Avatar-Trigger', `tag=${tag}, role="${role}", tabindex=${ti}, focus-ring=${ring}`, (tag === 'div' && role === 'button') ? 'SICHER' : 'VERDACHT');
    } else {
      MF('(e) Barrierefreiheit', 'ProfileScreen → Avatar-Trigger', 'Kein Element mit aria-label=Profilbild…', 'VERDACHT');
    }

    // Toast kein role="status"/"alert"
    // Code-Audit aus vorigem Kontext bestätigt: motion.div ohne role
    MF('(e) Barrierefreiheit', 'ProfileScreen.tsx:396-408 Erfolgs-Toast', 'Code-Audit: <motion.div> ohne role="status"/"alert" → Screenreader liest Speicherbestätigung NICHT vor', 'SICHER');

    // p role="alert" für Avatar-Fehler
    const alertP = await pageA.locator('[role="alert"]').count();
    MF('(e) Barrierefreiheit', 'ProfileScreen.tsx:464-468 Avatar-Fehler', `${alertP} Element(e) mit role="alert" im DOM`, alertP >= 1 ? 'SICHER' : 'VERDACHT');

    // Inputs mit aria-label
    const inpAll = await pageA.locator('input:visible').all();
    let wL = 0, woL = 0;
    const ohneLabel = [];
    for (const inp of inpAll) {
      const al = await inp.getAttribute('aria-label') || '';
      const iid = await inp.getAttribute('id') || '';
      const pl = await inp.getAttribute('placeholder') || '';
      if (al || iid) wL++;
      else { woL++; ohneLabel.push(pl || 'ohne placeholder'); }
    }
    MF('(e) Barrierefreiheit', 'ProfileScreen → Input-Labels', `${wL}/${inpAll.length} mit aria-label/id; ${woL} ohne: ${ohneLabel.slice(0,4).join(', ')}`, woL === 0 ? 'SICHER' : 'VERDACHT');

    // Buttons mit aria-label
    const btnAll = await pageA.locator('button:visible').all();
    let bwL = 0, bwT = 0, boh = 0;
    for (const btn of btnAll) {
      bwT++;
      const al = await btn.getAttribute('aria-label') || '';
      const txt = (await btn.innerText().catch(() => '')).trim();
      if (al || txt) bwL++;
      else boh++;
    }
    MF('(e) Barrierefreiheit', 'ProfileScreen → Button-Labels', `${bwL}/${bwT} mit aria-label oder Text; ${boh} ohne beides`, boh === 0 ? 'SICHER' : 'VERDACHT');

    // Konsolen-Fehler am Ende
    if (errA.length > 0) {
      MF('(e) Barrierefreiheit', 'Browser-Konsole', `${errA.length} Fehler total: ${errA.slice(0,3).join(' | ').slice(0,200)}`, 'SICHER');
    }
  }

  await pageA.screenshot({ path: '/root/kz/test-results/585a-f10-final.png', fullPage: true });
  await pageA.close(); await ctxA.close();
  await browser.close();

  // ════════ ERGEBNIS ════════
  console.log('\n\n══════════════════════════════════════════════');
  console.log('SZENARIO 8 — MODUL 2.1 PROFIL — BEFUND-LISTE');
  console.log('══════════════════════════════════════════════\n');
  const s = findings.filter(f => f.grad === 'SICHER').length;
  const v = findings.filter(f => f.grad === 'VERDACHT').length;
  console.log(`Gesamt: ${findings.length} | SICHER: ${s} | VERDACHT: ${v}\n`);
  for (const f of findings) {
    console.log(`[${f.grad}] ${f.achse}`);
    console.log(`  ${f.stelle}`);
    console.log(`  ${f.was}\n`);
  }
  return findings;
}

run().catch(e => { console.error('[TOP-LEVEL]', e.message, e.stack); process.exit(1); });
