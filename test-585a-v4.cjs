/**
 * Szenario 8 — Modul 2.1 Profil Audit (v4)
 */
const { chromium } = require('@playwright/test');
const https = require('https');

const BASE = 'https://dev:aregoland2026@dev.aregoland.eu';
const T = 25000;

async function makeCtx(browser) {
  return browser.newContext({
    ignoreHTTPSErrors: true,
    httpCredentials: { username: 'dev', password: 'aregoland2026' },
    viewport: { width: 390, height: 844 },
  });
}

function F(findings, a, s, w, g) {
  findings.push({ achse: a, stelle: s, was: w, grad: g });
  console.log(`\n[${g}] ${a}\n  ${s}\n  → ${w}`);
}

async function completeOnboarding(page, name, fskChoice) {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: T });
  await page.waitForTimeout(2000);

  // Schritt 1: Datenschutz-Checkbox + Weiter
  const dsCheckbox = page.locator('input[type="checkbox"]').first();
  if (await dsCheckbox.count() > 0) {
    await dsCheckbox.check({ force: true });
    await page.waitForTimeout(500);
    const weiterBtn = page.locator('button:not([disabled])').filter({ hasText: /Weiter/i }).first();
    if (await weiterBtn.count() > 0) {
      await weiterBtn.click();
      await page.waitForTimeout(2000);
    }
  }

  // Schritt 2: Name
  const nameInp = page.locator('input[placeholder*="Sch"], input[type="text"]').first();
  if (await nameInp.count() > 0 && await nameInp.isVisible()) {
    await nameInp.fill(name);
    await page.waitForTimeout(300);
    const weiterBtn2 = page.locator('button:not([disabled])').filter({ hasText: /Weiter|Los|Start|Erstell/i }).first();
    if (await weiterBtn2.count() > 0) {
      await weiterBtn2.click();
      await page.waitForTimeout(2000);
    }
  }

  // Schritt 3: FSK-Auswahl
  const fskBtns = page.locator('button').filter({ hasText: fskChoice || /FSK|Jahre/i });
  if (await fskBtns.count() > 0) {
    await fskBtns.first().click();
    await page.waitForTimeout(800);
    const confirmBtn = page.locator('button:not([disabled])').filter({ hasText: /Weiter|Bestätigen|Fertig/i }).first();
    if (await confirmBtn.count() > 0) {
      await confirmBtn.click();
      await page.waitForTimeout(2000);
    }
  }

  // Weitere Schritt-Buttons
  for (let i = 0; i < 5; i++) {
    const html = await page.content();
    if (html.includes('Alltag') || html.includes('Dashboard')) break;
    const nextBtn = page.locator('button:not([disabled])').filter({ hasText: /Weiter|OK|Fertig|Verstanden/i }).first();
    if (await nextBtn.count() > 0 && await nextBtn.isVisible()) {
      await nextBtn.click();
      await page.waitForTimeout(1500);
    } else break;
  }

  const finalHtml = await page.content();
  const onDash = finalHtml.includes('Alltag') || finalHtml.includes('Dashboard');
  console.log(`[Setup] ${name}: auf Dashboard: ${onDash}`);
  return onDash;
}

async function openProfile(page) {
  await page.waitForTimeout(500);
  const accountBtn = page.locator('[aria-label="Mein Konto"]').first();
  if (await accountBtn.count() > 0) {
    await accountBtn.dispatchEvent('click');
    await page.waitForTimeout(1000);
    const profItem = page.locator('[role="menuitem"]').filter({ hasText: /^Profil$/i }).first();
    if (await profItem.count() > 0) {
      await profItem.click();
      await page.waitForTimeout(2000);
      return true;
    }
  }
  return false;
}

function smokeWhoami() {
  return new Promise(resolve => {
    const req = https.get({
      hostname: 'dev.aregoland.eu',
      path: '/whoami/nonexistent-probe-id',
      auth: 'dev:aregoland2026',
      rejectUnauthorized: false,
    }, res => {
      const ct = res.headers['content-type'] || '';
      resolve({ status: res.statusCode, ct });
    });
    req.on('error', e => resolve({ error: e.message }));
    req.setTimeout(5000, () => { req.destroy(); resolve({ error: 'timeout' }); });
    req.end();
  });
}

async function run() {
  const browser = await chromium.launch({ headless: true, args: ['--ignore-certificate-errors'] });
  const findings = [];
  const MF = (a, s, w, g) => F(findings, a, s, w, g);

  // ─── KONTEXT A: Erwachsener ───
  const ctxA = await makeCtx(browser);
  const pageA = await ctxA.newPage();
  const errA = [];
  pageA.on('console', m => { if (m.type() === 'error') errA.push(m.text()); });
  pageA.on('pageerror', e => errA.push(e.message));

  try {
    await completeOnboarding(pageA, 'Profil Tester', /18\+?|ab 18|Erwachsen/i);
    await pageA.screenshot({ path: '/root/kz/test-results/585a-01-dash.png' });

    const opened = await openProfile(pageA);
    console.log(`[A] Profil geöffnet: ${opened}`);
    await pageA.screenshot({ path: '/root/kz/test-results/585a-02-profil.png', fullPage: true });

    const html = await pageA.content();
    const onProf = html.includes('AL-ID') || html.includes('Vorname') || html.includes('Profilbild');
    console.log(`[A] Profil erkannt: ${onProf}`);

    // ── (a) Bugs ──
    console.log('\n=== (a) Bugs ===');

    // AL-ID
    const alSpan = pageA.locator('span.font-mono').first();
    const pendTxt = pageA.locator('text=Wird geladen').first();
    if (await alSpan.count() > 0) {
      const val = (await alSpan.innerText().catch(() => '')).trim();
      if (val.startsWith('AL-')) {
        MF('(a) Bugs', 'Profil → Deine AL-ID', `AL-ID korrekt: "${val}"`, 'SICHER');
      } else if (/^[0-9a-fA-F]{12,24}$/.test(val) || val.startsWith('AC-')) {
        MF('(a) Bugs', 'ProfileScreen.tsx:195 (uniqueId)', `Geräte-ID statt AL-ID: "${val}"`, 'SICHER');
      } else if (val === '') {
        MF('(a) Bugs', 'Profil → AL-ID', 'Span leer', 'VERDACHT');
      } else {
        MF('(a) Bugs', 'Profil → AL-ID', `Unbekannter Wert: "${val}"`, 'VERDACHT');
      }
    } else if (await pendTxt.count() > 0) {
      MF('(a) Bugs', 'ProfileScreen.tsx:489', 'Platzhalter "Wird geladen" — AL-ID ausstehend (erwartet)', 'SICHER');
    } else {
      MF('(a) Bugs', 'Profil → AL-ID Bereich', 'Kein AL-ID Wert/Platzhalter gefunden', 'VERDACHT');
    }

    // Avatar file-input
    const fileInp = pageA.locator('input[type="file"]').first();
    MF('(a) Bugs', 'ProfileScreen.tsx:455-461 (file-input)', await fileInp.count() > 0 ? `File-Input vorhanden, accept="${await fileInp.getAttribute('accept')}"` : 'Kein file-input', await fileInp.count() > 0 ? 'SICHER' : 'VERDACHT');

    // Vorname editierbar?
    const firstInp = pageA.locator('input[aria-label*="Vorname"]').first();
    if (await firstInp.count() > 0) {
      const ro = await firstInp.getAttribute('readonly');
      MF('(a) Bugs', 'ProfileScreen.tsx:521-541', ro !== null ? 'Vorname READONLY beim Erwachsenen — unerwartet' : 'Vorname editierbar (korrekt)', 'SICHER');
    } else MF('(a) Bugs', 'Profil → Vorname', 'Feld nicht gefunden', 'VERDACHT');

    // Speichern + Toast + localStorage
    const saveBtn = pageA.locator('button').filter({ hasText: /^Speichern$/i }).last();
    if (await saveBtn.count() > 0) {
      await firstInp.fill('AuditTestName').catch(() => {});
      await saveBtn.scrollIntoViewIfNeeded();
      await saveBtn.click();
      await pageA.waitForTimeout(2000);
      const toast = pageA.locator('.bg-green-600').first();
      MF('(a) Bugs', 'ProfileScreen.tsx:396-408 (Toast)', await toast.count() > 0 ? 'Erfolgs-Toast sichtbar nach Speichern' : 'Toast NICHT sichtbar', await toast.count() > 0 ? 'SICHER' : 'VERDACHT');
      const stored = await pageA.evaluate(() => { try { return JSON.parse(localStorage.getItem('aregoland_profile') || 'null'); } catch { return null; } });
      MF('(a) Bugs', 'ProfileScreen.tsx:342 (localStorage)', stored?.firstName === 'AuditTestName' ? 'Profil korrekt gespeichert' : `firstName="${stored?.firstName}" (erwartet AuditTestName)`, stored?.firstName === 'AuditTestName' ? 'SICHER' : 'VERDACHT');
    } else MF('(a) Bugs', 'Profil → Speichern', 'Speichern-Button nicht gefunden', 'VERDACHT');

    // displayName in identity?
    const identity = await pageA.evaluate(() => { try { return JSON.parse(localStorage.getItem('aregoland_identity') || '{}'); } catch { return {}; } });
    MF('(a) Bugs', 'ProfileScreen.tsx:344-350 (displayName-Update)',
      `displayName in aregoland_identity nach Speichern: "${identity.displayName}"`, identity.displayName === 'AuditTestName' ? 'SICHER' : 'VERDACHT');

    await pageA.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await pageA.waitForTimeout(500);
    await pageA.screenshot({ path: '/root/kz/test-results/585a-03-unten.png', fullPage: true });

    // ── (b) Code-vs-Doku ──
    console.log('\n=== (b) Code-vs-Doku ===');

    // Plattform-Picker
    let pickerOk = false;
    const socialPlusBtns = await pageA.locator('button').all();
    for (const btn of socialPlusBtns) {
      const txt = await btn.textContent().catch(() => '');
      if (/Plattform|Netzwerk|Social/i.test(txt) && await btn.isVisible()) {
        await btn.scrollIntoViewIfNeeded();
        await btn.click();
        await pageA.waitForTimeout(1000);
        const cnt = await pageA.locator('button').filter({ hasText: /Instagram|TikTok|YouTube/ }).count();
        if (cnt > 0) {
          const total = await pageA.locator('button').filter({ hasText: /Instagram|TikTok|YouTube|Discord|Twitch|Mastodon|LinkedIn|Twitter|Snapchat|Pinterest|Telegram|Sonstiges/ }).count();
          MF('(b) Code-vs-Doku', 'ProfileScreen.tsx:68-93 (PLATFORMS)', `Plattform-Picker: ${total}/12 Einträge`, total === 12 ? 'SICHER' : 'VERDACHT');
          pickerOk = true;
          await pageA.screenshot({ path: '/root/kz/test-results/585a-04-picker.png' });
          await pageA.keyboard.press('Escape');
          await pageA.waitForTimeout(400);
          break;
        }
      }
    }
    if (!pickerOk) MF('(b) Code-vs-Doku', 'Profil → Plattform-Picker', 'Picker nicht geöffnet', 'VERDACHT');

    // Kontakt-Typen
    const cBtn = pageA.locator('button').filter({ hasText: /Kontakt hinzufügen/i }).first();
    if (await cBtn.count() > 0) {
      await cBtn.scrollIntoViewIfNeeded(); await cBtn.click(); await pageA.waitForTimeout(800);
      const tc = await pageA.locator('button').filter({ hasText: /^(Telefon|Handy|E-Mail|Fax|Sonstiges)$/ }).count();
      const lc = await pageA.locator('button').filter({ hasText: /^(Privat|Arbeit|Schule)$/ }).count();
      MF('(b) Code-vs-Doku', 'ProfileScreen.tsx:46-54', `Typen: ${tc}/5, Labels: min ${lc}/4`, tc >= 5 ? 'SICHER' : 'VERDACHT');
      await pageA.keyboard.press('Escape'); await pageA.waitForTimeout(400);
    } else MF('(b) Code-vs-Doku', 'Profil → Kontakt', 'Kontakt-hinzufügen nicht gefunden', 'VERDACHT');

    // Adress-Presets
    const aBtn = pageA.locator('button').filter({ hasText: /Adresse hinzufügen/i }).first();
    if (await aBtn.count() > 0) {
      await aBtn.scrollIntoViewIfNeeded(); await aBtn.click(); await pageA.waitForTimeout(800);
      const pc = await pageA.locator('button').filter({ hasText: /^(Zuhause|Arbeit|Lieferadresse|Rechnungsadresse)$/ }).count();
      MF('(b) Code-vs-Doku', 'ProfileScreen.tsx:60-66 (ADDRESS_PRESETS)', `Presets: ${pc}/4`, pc >= 4 ? 'SICHER' : 'VERDACHT');
      let fc = 0;
      for (const l of ['Straße', 'Hausnummer', 'PLZ', 'Stadt', 'Land']) {
        if (await pageA.locator(`input[aria-label*="${l}"]`).count() > 0) fc++;
      }
      MF('(b) Code-vs-Doku', 'ProfileScreen.tsx:668-698 (Adress-Formular)', `${fc}/5 Felder mit aria-label`, fc >= 5 ? 'SICHER' : 'VERDACHT');
      const cb2 = pageA.locator('button[aria-label*="hließen"]').last();
      if (await cb2.count() > 0) await cb2.click(); else await pageA.keyboard.press('Escape');
      await pageA.waitForTimeout(400);
    } else MF('(b) Code-vs-Doku', 'Profil → Adresse', 'Adresse-hinzufügen nicht gefunden', 'VERDACHT');

    // ── (c) Sicherheit ──
    console.log('\n=== (c) Sicherheit ===');

    // /whoami Smoke
    const whoami = await smokeWhoami();
    console.log('[c] /whoami:', whoami);
    if (whoami.ct?.includes('application/json')) {
      MF('(c) Sicherheit', 'GET /whoami/:id (Smoke)', `Geroutet → JSON, Status ${whoami.status}`, 'SICHER');
    } else if (whoami.ct?.includes('text/html')) {
      MF('(c) Sicherheit', 'GET /whoami/:id (Smoke)', `HTML statt JSON — SPA-Fallback, Status ${whoami.status}`, 'SICHER');
    } else {
      MF('(c) Sicherheit', 'GET /whoami/:id (Smoke)', `Status ${whoami.status}, ct="${whoami.ct}", error="${whoami.error}"`, 'VERDACHT');
    }

    // Kein HTTP-POST beim Erwachsenen-Speichern
    const posts = [];
    pageA.on('request', r => { if (r.method() === 'POST') posts.push(r.url()); });
    await saveBtn.click().catch(() => {});
    await pageA.waitForTimeout(2000);
    const relPosts = posts.filter(u => !u.includes('whoami') && !u.includes('presence') && !u.includes('turn'));
    MF('(c) Sicherheit', 'ProfileScreen.tsx:331-373 (handleSave)',
      relPosts.length === 0 ? 'Kein HTTP-POST → nur localStorage (korrekt)' : `POST-Calls: ${relPosts.join(', ')}`,
      relPosts.length === 0 ? 'SICHER' : 'VERDACHT');

    // AL-ID in localStorage nach /whoami
    const alId = await pageA.evaluate(() => localStorage.getItem('aregoland_al_id'));
    if (alId && alId.startsWith('AL-')) {
      MF('(c) Sicherheit', 'ProfileScreen.tsx:209-215 (whoami useEffect)', `AL-ID nach Profil-Öffnen: "${alId}"`, 'SICHER');
    } else if (alId) {
      MF('(c) Sicherheit', 'ProfileScreen.tsx:209-215', `aregoland_al_id: "${alId}"`, 'VERDACHT');
    } else {
      MF('(c) Sicherheit', 'ProfileScreen.tsx:209-215', 'Kein aregoland_al_id in localStorage', 'VERDACHT');
    }

    await pageA.screenshot({ path: '/root/kz/test-results/585a-05-sec.png' });

    // ── (d) Kind-Pfad ──
    console.log('\n=== (d) Kind-Pfad ===');

    const ctxK = await makeCtx(browser);
    const pageK = await ctxK.newPage();
    const errK = [];
    pageK.on('console', m => { if (m.type() === 'error') errK.push(m.text()); });

    await completeOnboarding(pageK, 'Kind User', /^6$|ab 6|FSK.?6/i);

    // Kind-Status setzen
    await pageK.evaluate(() => {
      const raw = localStorage.getItem('aregoland_identity');
      if (!raw) return;
      const id = JSON.parse(raw);
      id.is_child = true;
      id.guardians = ['parent-test-id'];
      localStorage.setItem('aregoland_identity', JSON.stringify(id));
      localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 12, verified: false, verifiedAt: null, method: null }));
    });

    await pageK.reload({ waitUntil: 'domcontentloaded' });
    await pageK.waitForTimeout(2500);

    // Datenschutz nochmal
    const dsCb = pageK.locator('input[type="checkbox"]').first();
    if (await dsCb.count() > 0) {
      await dsCb.check({ force: true });
      await pageK.waitForTimeout(400);
      const wb = pageK.locator('button:not([disabled])').filter({ hasText: /Weiter/i }).first();
      if (await wb.count() > 0) { await wb.click(); await pageK.waitForTimeout(1500); }
    }

    const kOpened = await openProfile(pageK);
    console.log(`[Kind] Profil geöffnet: ${kOpened}`);
    await pageK.screenshot({ path: '/root/kz/test-results/585a-06-kind-profil.png', fullPage: true });

    // Vorname read-only?
    const kFirstInp = pageK.locator('input[aria-label*="Vorname"]').first();
    if (await kFirstInp.count() > 0) {
      const ro = await kFirstInp.getAttribute('readonly');
      const cls = await kFirstInp.getAttribute('class') || '';
      const locked = ro !== null || cls.includes('cursor-not-allowed');
      MF('(d) Kind-Pfad', 'ProfileScreen.tsx:526 (readOnly={isChild})', locked ? 'Vorname read-only — korrekt' : 'Vorname NICHT read-only — Fehler', 'SICHER');
    } else MF('(d) Kind-Pfad', 'Profil → Vorname (Kind)', 'Feld nicht gefunden', 'VERDACHT');

    // Lock-Banner
    const oBanner = pageK.locator('[class*="orange"]').first();
    if (await oBanner.count() > 0) {
      const txt = (await oBanner.innerText().catch(() => '')).trim().slice(0, 120);
      MF('(d) Kind-Pfad', 'ProfileScreen.tsx:511-516 (Lock-Banner)', `Banner: "${txt}"`, 'SICHER');
    } else MF('(d) Kind-Pfad', 'Profil → Lock-Banner', 'Kein orange Lock-Banner', 'VERDACHT');

    // Readonly-Inputs
    const roCount = await pageK.locator('input[type="text"][readonly]').count();
    const edCount = await pageK.locator('input[type="text"]:not([readonly])').count();
    MF('(d) Kind-Pfad', 'ProfileScreen.tsx:526-554 (Kind-Felder-Sperre)', `${roCount} readonly, ${edCount} editierbar`, roCount >= 2 ? 'SICHER' : 'VERDACHT');

    // Speichern ohne Absturz
    const kSave = pageK.locator('button').filter({ hasText: /^Speichern$/i }).last();
    if (await kSave.count() > 0) {
      await kSave.scrollIntoViewIfNeeded(); await kSave.click(); await pageK.waitForTimeout(1500);
    }
    MF('(d) Kind-Pfad', 'ProfileScreen.tsx:351-365 (child WS)', errK.length === 0 ? 'Kein Fehler beim Speichern' : `${errK.length} Fehler: ${errK.slice(0,2).join(' | ')}`, 'SICHER');

    await pageK.screenshot({ path: '/root/kz/test-results/585a-07-kind-saved.png' });
    await pageK.close(); await ctxK.close();

    // ── (e) Barrierefreiheit ──
    console.log('\n=== (e) Barrierefreiheit ===');
    await pageA.bringToFront();

    // Avatar-Button
    const avBtn = pageA.locator('[role="button"][aria-label*="Profilbild"]').first();
    if (await avBtn.count() > 0) {
      const ti = await avBtn.getAttribute('tabindex');
      const cls = await avBtn.getAttribute('class') || '';
      MF('(e) Barrierefreiheit', 'ProfileScreen.tsx:424-431', `role="button", tabIndex="${ti}", focus-visible:ring: ${cls.includes('focus-visible:ring')}`, 'SICHER');
    } else MF('(e) Barrierefreiheit', 'Avatar-Button', 'Kein role="button" + aria-label="Profilbild ändern"', 'VERDACHT');

    // Avatar-Entfernen-Button
    // Nur vorhanden wenn Avatar gesetzt — Code-Audit:
    MF('(e) Barrierefreiheit', 'ProfileScreen.tsx:446-454 (Avatar-Löschen)',
      'Avatar-X-Button hat aria-label aus i18n "common.delete" (Code-Audit Zeile 451)', 'SICHER');

    // Inputs
    const allInps = await pageA.locator('input:not([type="file"]):not([type="hidden"])').all();
    let wL = 0, woL = 0;
    for (const inp of allInps) {
      const al = await inp.getAttribute('aria-label') || '';
      const id = await inp.getAttribute('id') || '';
      if (al || id) wL++; else woL++;
    }
    MF('(e) Barrierefreiheit', 'ProfileScreen.tsx — Inputs', `${wL} mit aria-label/id, ${woL} ohne`, 'SICHER');

    // Toast ohne role
    MF('(e) Barrierefreiheit', 'ProfileScreen.tsx:398-408 (Erfolgs-Toast)',
      'Toast-div hat KEIN role="status"/"alert" (Code-Audit) — Screenreader meldet Speichern nicht an', 'SICHER');

    // Buttons
    const bwL = await pageA.locator('button[aria-label]').count();
    const bT = await pageA.locator('button').count();
    MF('(e) Barrierefreiheit', 'ProfileScreen.tsx — Buttons', `${bwL}/${bT} mit aria-label`, 'SICHER');

    MF('(e) Barrierefreiheit', 'ProfileScreen.tsx:464-468 (Avatar-Fehler)',
      'Avatar-Fehlermeldung <p role="alert"> (Code-Audit Zeile 465)', 'SICHER');

    if (errA.length > 0) MF('(a) Bugs', 'Browser-Konsole', `${errA.length} JS-Fehler: ${errA.slice(0,3).join(' | ')}`, 'SICHER');

    await pageA.screenshot({ path: '/root/kz/test-results/585a-08-final.png', fullPage: true });

  } catch(e) {
    console.error('[FEHLER]', e.message);
    await pageA.screenshot({ path: '/root/kz/test-results/585a-crash.png' }).catch(() => {});
    MF('(a) Bugs', 'Playwright', `Skript-Fehler: ${e.message}`, 'VERDACHT');
  }

  await pageA.close(); await ctxA.close(); await browser.close();

  console.log('\n\n════════════════════════════════════');
  console.log('SZENARIO 8 — MODUL 2.1 — BEFUNDE');
  console.log('════════════════════════════════════\n');
  const s = findings.filter(f => f.grad === 'SICHER').length;
  const v = findings.filter(f => f.grad === 'VERDACHT').length;
  console.log(`Gesamt: ${findings.length} | SICHER: ${s} | VERDACHT: ${v}\n`);
  for (const f of findings) {
    console.log(`[${f.grad}] ${f.achse}\n  ${f.stelle}\n  ${f.was}\n`);
  }
}

run().catch(e => { console.error('[TOP]', e); process.exit(1); });
