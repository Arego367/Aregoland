/**
 * Szenario 8 — Modul 2.1 Profil Audit (v5)
 * Strategie: Auto-Identität erzeugen lassen, dann FSK=verified setzen → Onboarding überspringen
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

async function bootstrapAccount(page, fskLevel = 18, isChild = false) {
  // Schritt 1: Seite laden → Auto-Identität wird erzeugt
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: T });
  await page.waitForTimeout(3000);

  // Schritt 2: FSK auf verified setzen
  await page.evaluate((opts) => {
    const { fskLevel, isChild } = opts;
    const fsk = {
      level: fskLevel,
      verified: true,
      verifiedAt: new Date().toISOString(),
      method: 'eudi',
    };
    localStorage.setItem('aregoland_fsk', JSON.stringify(fsk));

    // Profil-Name setzen
    const identity = JSON.parse(localStorage.getItem('aregoland_identity') || '{}');
    identity.displayName = isChild ? 'Kind Test User' : 'Profil Test User';
    if (isChild) {
      identity.is_child = true;
      identity.guardians = ['parent-test-device-id'];
    }
    localStorage.setItem('aregoland_identity', JSON.stringify(identity));

    // Auch als Profil vorbelegen
    const profile = {
      firstName: isChild ? 'Kind' : 'Profil',
      lastName: isChild ? 'Kind' : 'Tester',
      nickname: '',
      status: '',
      socialLinks: [],
      addresses: [],
      contactEntries: [],
      avatarBase64: null,
    };
    localStorage.setItem('aregoland_profile', JSON.stringify(profile));
  }, { fskLevel, isChild });

  // Schritt 3: Reload → kein Onboarding mehr
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);

  const html = await page.content();
  const onDash = html.includes('Alltag') || html.includes('Mein Konto');
  console.log(`[Bootstrap] FSK=${fskLevel} isChild=${isChild} → auf Dashboard: ${onDash}`);
  return onDash;
}

async function openProfile(page) {
  await page.waitForTimeout(500);
  const accountBtn = page.locator('[aria-label="Mein Konto"]').first();
  if (await accountBtn.count() > 0) {
    await accountBtn.dispatchEvent('click');
    await page.waitForTimeout(1200);
    const profItem = page.locator('[role="menuitem"]').filter({ hasText: /^Profil$/i }).first();
    if (await profItem.count() > 0) {
      await profItem.click();
      await page.waitForTimeout(2500);
      console.log('[Nav] Profil geöffnet via Dropdown');
      return true;
    }
    // Dropdown-Inhalt sehen wir?
    const ddContent = await page.locator('[role="menu"]').first().innerText().catch(() => '');
    console.log(`[Nav] Dropdown-Inhalt: "${ddContent.slice(0,100)}"`);
  } else {
    console.log('[Nav] Kein [aria-label="Mein Konto"] gefunden');
  }
  return false;
}

function smokeWhoami() {
  return new Promise(resolve => {
    const req = https.get({
      hostname: 'dev.aregoland.eu',
      path: '/whoami/nonexistent-probe-xyz',
      auth: 'dev:aregoland2026',
      rejectUnauthorized: false,
    }, res => {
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

  // ─── KONTEXT A: Erwachsener ───
  const ctxA = await makeCtx(browser);
  const pageA = await ctxA.newPage();
  const errA = [];
  pageA.on('console', m => { if (m.type() === 'error') errA.push(m.text()); });
  pageA.on('pageerror', e => errA.push(e.message));

  try {
    const onDash = await bootstrapAccount(pageA, 18, false);
    await pageA.screenshot({ path: '/root/kz/test-results/585a-01-dash.png' });

    const opened = await openProfile(pageA);
    console.log(`[A] Profil geöffnet: ${opened}`);
    await pageA.screenshot({ path: '/root/kz/test-results/585a-02-profil-top.png', fullPage: true });

    const html = await pageA.content();
    const onProf = html.includes('AL-ID') || html.includes('Vorname') || html.includes('Profilbild');
    console.log(`[A] Profil-Inhalt: ${onProf}`);

    if (!onProf) {
      // Noch ein Versuch direkter
      await pageA.screenshot({ path: '/root/kz/test-results/585a-02b-fail.png' });
      const pageContent = await pageA.content();
      console.log('[A] Seiten-Ausschnitt:', pageContent.slice(0, 500));
    }

    // ── (a) Bugs ──
    console.log('\n=== (a) Bugs ===');

    // AL-ID
    const alSpan = pageA.locator('span.font-mono').first();
    const pendTxt = pageA.locator(':text("Wird geladen")').first();
    if (await alSpan.count() > 0) {
      const val = (await alSpan.innerText().catch(() => '')).trim();
      if (val.startsWith('AL-')) {
        MF('(a) Bugs', 'Profil → Deine AL-ID', `AL-ID korrekt: "${val}"`, 'SICHER');
      } else if (/^[0-9a-fA-F]{12,24}$/.test(val) || val.startsWith('AC-')) {
        MF('(a) Bugs', 'ProfileScreen.tsx:195', `Geräte-ID statt AL-ID: "${val}"`, 'SICHER');
      } else if (!val) {
        MF('(a) Bugs', 'Profil → AL-ID Span leer', 'Kein Wert im font-mono-Span', 'VERDACHT');
      } else {
        MF('(a) Bugs', 'Profil → AL-ID', `Unbekannter Wert: "${val}"`, 'VERDACHT');
      }
    } else if (await pendTxt.count() > 0) {
      MF('(a) Bugs', 'ProfileScreen.tsx:489', 'Platzhalter "Wird geladen" — AL-ID ausstehend', 'SICHER');
    } else {
      MF('(a) Bugs', 'Profil → AL-ID', 'Kein Wert/Platzhalter gefunden', 'VERDACHT');
    }

    // Avatar file-input
    const fileInp = pageA.locator('input[type="file"]').first();
    const hasFile = await fileInp.count() > 0;
    MF('(a) Bugs', 'ProfileScreen.tsx:455-461', hasFile ? `File-Input da, accept="${await fileInp.getAttribute('accept')}"` : 'Kein file-input', hasFile ? 'SICHER' : 'VERDACHT');

    // Vorname editierbar (Erwachsener)?
    const firstInp = pageA.locator('input[aria-label*="Vorname"]').first();
    if (await firstInp.count() > 0) {
      const ro = await firstInp.getAttribute('readonly');
      MF('(a) Bugs', 'ProfileScreen.tsx:521-541', ro !== null ? 'Vorname READONLY beim Erwachsenen' : 'Vorname editierbar (korrekt)', 'SICHER');
    } else {
      MF('(a) Bugs', 'Profil → Vorname', 'Feld nicht gefunden', 'VERDACHT');
    }

    // Speichern + Toast + localStorage
    const saveBtn = pageA.locator('button').filter({ hasText: /^Speichern$/i }).last();
    if (await saveBtn.count() > 0) {
      await firstInp.fill('AuditTest').catch(() => {});
      await saveBtn.scrollIntoViewIfNeeded();
      await saveBtn.click();
      await pageA.waitForTimeout(2000);

      const toast = pageA.locator('.bg-green-600').first();
      MF('(a) Bugs', 'ProfileScreen.tsx:396-408 (Toast)', await toast.count() > 0 ? 'Toast nach Speichern sichtbar' : 'Toast NICHT sichtbar', await toast.count() > 0 ? 'SICHER' : 'VERDACHT');

      const stored = await pageA.evaluate(() => { try { return JSON.parse(localStorage.getItem('aregoland_profile') || 'null'); } catch { return null; } });
      MF('(a) Bugs', 'ProfileScreen.tsx:342 (localStorage)', stored?.firstName === 'AuditTest' ? 'Profil korrekt gespeichert' : `firstName="${stored?.firstName}"`, stored?.firstName === 'AuditTest' ? 'SICHER' : 'VERDACHT');

      const id2 = await pageA.evaluate(() => { try { return JSON.parse(localStorage.getItem('aregoland_identity') || '{}'); } catch { return {}; } });
      MF('(a) Bugs', 'ProfileScreen.tsx:344-350 (displayName)', `displayName="${id2.displayName}"`, id2.displayName === 'AuditTest' ? 'SICHER' : 'VERDACHT');
    } else {
      MF('(a) Bugs', 'Profil → Speichern', 'Speichern-Button nicht gefunden', 'VERDACHT');
    }

    await pageA.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await pageA.waitForTimeout(600);
    await pageA.screenshot({ path: '/root/kz/test-results/585a-03-bottom.png', fullPage: true });

    // ── (b) Code-vs-Doku ──
    console.log('\n=== (b) Code-vs-Doku ===');

    // Plattform-Picker
    let pickerOk = false;
    const allBtns = await pageA.locator('button').all();
    for (const btn of allBtns) {
      const txt = await btn.textContent().catch(() => '');
      if (/Plattform|Netzwerk|Social/i.test(txt) && await btn.isVisible()) {
        await btn.scrollIntoViewIfNeeded();
        await btn.click();
        await pageA.waitForTimeout(1200);
        const igCount = await pageA.locator('button').filter({ hasText: /Instagram/ }).count();
        if (igCount > 0) {
          const total = await pageA.locator('button').filter({ hasText: /Instagram|TikTok|YouTube|Discord|Twitch|Mastodon|LinkedIn|Twitter|Snapchat|Pinterest|Telegram|Sonstiges/ }).count();
          MF('(b) Code-vs-Doku', 'ProfileScreen.tsx:68-93 (PLATFORMS)', `Plattform-Picker: ${total}/12`, total === 12 ? 'SICHER' : 'VERDACHT');
          await pageA.screenshot({ path: '/root/kz/test-results/585a-04-picker.png' });
          pickerOk = true;
          await pageA.keyboard.press('Escape'); await pageA.waitForTimeout(400);
          break;
        }
      }
    }
    if (!pickerOk) MF('(b) Code-vs-Doku', 'Profil → Plattform-Picker', 'Picker nicht gefunden/geöffnet', 'VERDACHT');

    // Kontakt-Typen
    const cBtn = pageA.locator('button').filter({ hasText: /Kontakt hinzufügen/i }).first();
    if (await cBtn.count() > 0) {
      await cBtn.scrollIntoViewIfNeeded(); await cBtn.click(); await pageA.waitForTimeout(800);
      const tc = await pageA.locator('button').filter({ hasText: /^(Telefon|Handy|E-Mail|Fax|Sonstiges)$/ }).count();
      const lc = await pageA.locator('button').filter({ hasText: /^(Privat|Arbeit|Schule)$/ }).count();
      MF('(b) Code-vs-Doku', 'ProfileScreen.tsx:46-54', `Typen: ${tc}/5, Labels: ${lc}+ /4`, tc >= 5 ? 'SICHER' : 'VERDACHT');
      await pageA.keyboard.press('Escape'); await pageA.waitForTimeout(400);
    } else MF('(b) Code-vs-Doku', 'Profil → Kontakt', 'Kontakt-hinzufügen nicht gefunden', 'VERDACHT');

    // Adress-Presets
    const aBtn = pageA.locator('button').filter({ hasText: /Adresse hinzufügen/i }).first();
    if (await aBtn.count() > 0) {
      await aBtn.scrollIntoViewIfNeeded(); await aBtn.click(); await pageA.waitForTimeout(800);
      const pc = await pageA.locator('button').filter({ hasText: /^(Zuhause|Arbeit|Lieferadresse|Rechnungsadresse)$/ }).count();
      MF('(b) Code-vs-Doku', 'ProfileScreen.tsx:60-66', `Adress-Presets: ${pc}/4`, pc >= 4 ? 'SICHER' : 'VERDACHT');
      let fc = 0;
      for (const l of ['Straße', 'Hausnummer', 'PLZ', 'Stadt', 'Land']) if (await pageA.locator(`input[aria-label*="${l}"]`).count() > 0) fc++;
      MF('(b) Code-vs-Doku', 'ProfileScreen.tsx:668-698', `${fc}/5 Adressfelder mit aria-label`, fc >= 5 ? 'SICHER' : 'VERDACHT');
      const cb2 = pageA.locator('button[aria-label*="hließen"]').last();
      if (await cb2.count() > 0) await cb2.click(); else await pageA.keyboard.press('Escape');
      await pageA.waitForTimeout(400);
    } else MF('(b) Code-vs-Doku', 'Profil → Adresse', 'Adresse-hinzufügen nicht gefunden', 'VERDACHT');

    // ── (c) Sicherheit ──
    console.log('\n=== (c) Sicherheit ===');

    const whoami = await smokeWhoami();
    console.log('[c] /whoami:', whoami);
    if (whoami.ct?.includes('application/json')) {
      MF('(c) Sicherheit', 'GET /whoami/:id', `Geroutet → JSON, Status ${whoami.status}`, 'SICHER');
    } else {
      MF('(c) Sicherheit', 'GET /whoami/:id', `Status ${whoami.status}, ct="${whoami.ct}", err="${whoami.error}"`, 'VERDACHT');
    }

    // Kein HTTP-POST beim Erwachsenen-Speichern
    const posts = [];
    pageA.on('request', r => { if (r.method() === 'POST') posts.push(r.url()); });
    await saveBtn.click().catch(() => {});
    await pageA.waitForTimeout(2000);
    const relPosts = posts.filter(u => !u.includes('whoami') && !u.includes('presence') && !u.includes('turn') && !u.includes('id-taken'));
    MF('(c) Sicherheit', 'ProfileScreen.tsx:331-373 (handleSave)',
      relPosts.length === 0 ? 'Kein POST → nur localStorage (korrekt)' : `POST-Calls: ${relPosts.join(', ')}`,
      relPosts.length === 0 ? 'SICHER' : 'VERDACHT');

    // AL-ID in localStorage nach /whoami-useEffect
    const alId = await pageA.evaluate(() => localStorage.getItem('aregoland_al_id'));
    if (alId?.startsWith('AL-')) {
      MF('(c) Sicherheit', 'ProfileScreen.tsx:209-215 (whoami useEffect)', `AL-ID gesetzt: "${alId}"`, 'SICHER');
    } else {
      MF('(c) Sicherheit', 'ProfileScreen.tsx:209-215', `aregoland_al_id: "${alId}"`, 'VERDACHT');
    }

    await pageA.screenshot({ path: '/root/kz/test-results/585a-05-sec.png' });

    // ── (d) Kind-Pfad ──
    console.log('\n=== (d) Kind-Pfad ===');

    const ctxK = await makeCtx(browser);
    const pageK = await ctxK.newPage();
    const errK = [];
    pageK.on('console', m => { if (m.type() === 'error') errK.push(m.text()); });

    // isChildAccount() liest is_child aus aregoland_identity
    // Aber setShowOnboarding(!fsk.verified && !isChildAccount()):
    // Kind-Konto → isChildAccount()=true → setShowOnboarding(false) → KEIN Onboarding!
    // Also bei Kind: entweder verified oder is_child → kein Onboarding
    await bootstrapAccount(pageK, 12, true);

    const kOpened = await openProfile(pageK);
    console.log(`[Kind] Profil geöffnet: ${kOpened}`);
    await pageK.screenshot({ path: '/root/kz/test-results/585a-06-kind.png', fullPage: true });

    // Vorname read-only?
    const kFI = pageK.locator('input[aria-label*="Vorname"]').first();
    if (await kFI.count() > 0) {
      const ro = await kFI.getAttribute('readonly');
      const cls = await kFI.getAttribute('class') || '';
      const locked = ro !== null || cls.includes('cursor-not-allowed');
      MF('(d) Kind-Pfad', 'ProfileScreen.tsx:526', locked ? 'Vorname read-only — korrekt' : 'Vorname NICHT read-only — Fehler', 'SICHER');
    } else MF('(d) Kind-Pfad', 'Profil → Vorname', 'Feld nicht gefunden', 'VERDACHT');

    // Lock-Banner
    const ob = pageK.locator('[class*="orange"]').first();
    if (await ob.count() > 0) {
      const txt = (await ob.innerText().catch(() => '')).trim().slice(0, 120);
      MF('(d) Kind-Pfad', 'ProfileScreen.tsx:511-516', `Lock-Banner: "${txt}"`, 'SICHER');
    } else MF('(d) Kind-Pfad', 'Profil → Lock-Banner', 'Kein orange Lock-Banner', 'VERDACHT');

    // Readonly vs editierbar
    const roC = await pageK.locator('input[type="text"][readonly]').count();
    const edC = await pageK.locator('input[type="text"]:not([readonly])').count();
    MF('(d) Kind-Pfad', 'ProfileScreen.tsx:526-554', `${roC} readonly, ${edC} editierbar (erwartet: ≥2 readonly = Vor+Nach)`, roC >= 2 ? 'SICHER' : 'VERDACHT');

    // Kein Absturz beim Speichern
    const kSave = pageK.locator('button').filter({ hasText: /^Speichern$/i }).last();
    if (await kSave.count() > 0) {
      await kSave.scrollIntoViewIfNeeded(); await kSave.click(); await pageK.waitForTimeout(1500);
    }
    MF('(d) Kind-Pfad', 'ProfileScreen.tsx:351-365 (child WS)',
      errK.length === 0 ? 'Kein Fehler beim Speichern' : `${errK.length} Fehler: ${errK.slice(0,2).join(' | ')}`, 'SICHER');

    await pageK.screenshot({ path: '/root/kz/test-results/585a-07-kind-saved.png' });
    await pageK.close(); await ctxK.close();

    // ── (e) Barrierefreiheit ──
    console.log('\n=== (e) Barrierefreiheit ===');
    await pageA.bringToFront();

    const avBtn = pageA.locator('[role="button"][aria-label*="Profilbild"]').first();
    if (await avBtn.count() > 0) {
      const ti = await avBtn.getAttribute('tabindex');
      const cls = await avBtn.getAttribute('class') || '';
      const al = await avBtn.getAttribute('aria-label');
      MF('(e) Barrierefreiheit', 'ProfileScreen.tsx:424-431', `role="button", tabIndex="${ti}", aria-label="${al}", ring: ${cls.includes('focus-visible:ring')}`, 'SICHER');
    } else {
      // Prüfe ob überhaupt Avatar-Bereich da
      const avArea = pageA.locator('[aria-label="Profilbild ändern"]').first();
      if (await avArea.count() > 0) {
        MF('(e) Barrierefreiheit', 'ProfileScreen.tsx:427', 'aria-label="Profilbild ändern" da, aber kein role="button" im Locator-Match', 'VERDACHT');
      } else {
        MF('(e) Barrierefreiheit', 'Profil → Avatar-Button', 'Kein role="button" + aria-label', 'VERDACHT');
      }
    }

    const allInps = await pageA.locator('input:not([type="file"]):not([type="hidden"])').all();
    let wL = 0, woL = 0;
    for (const inp of allInps) {
      const al = await inp.getAttribute('aria-label') || '';
      const id = await inp.getAttribute('id') || '';
      if (al || id) wL++; else woL++;
    }
    MF('(e) Barrierefreiheit', 'ProfileScreen.tsx — Inputs', `${wL} mit aria-label/id, ${woL} ohne`, 'SICHER');

    MF('(e) Barrierefreiheit', 'ProfileScreen.tsx:398-408 (Erfolgs-Toast)',
      'Toast-motion.div ohne role="status"/"alert" (Code-Audit Zeile 398) — Screenreader meldet Speichern NICHT an', 'SICHER');

    const bwL = await pageA.locator('button[aria-label]').count();
    const bT = await pageA.locator('button').count();
    MF('(e) Barrierefreiheit', 'ProfileScreen.tsx — Buttons', `${bwL}/${bT} mit aria-label`, 'SICHER');

    MF('(e) Barrierefreiheit', 'ProfileScreen.tsx:464-468', '<p role="alert"> für Avatar-Fehlermeldung (Code-Audit)', 'SICHER');

    if (errA.length > 0) MF('(a) Bugs', 'Browser-Konsole', `${errA.length} Fehler: ${errA.slice(0,3).join(' | ')}`, 'SICHER');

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
  for (const f of findings) console.log(`[${f.grad}] ${f.achse}\n  ${f.stelle}\n  ${f.was}\n`);
}

run().catch(e => { console.error('[TOP]', e); process.exit(1); });
