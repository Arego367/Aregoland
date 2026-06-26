/**
 * Szenario 8 — Modul 2.1 Profil Audit (v2)
 */
const { chromium } = require('@playwright/test');

const BASE = 'https://dev:aregoland2026@dev.aregoland.eu';
const T = 20000;

async function makeCtx(browser) {
  return browser.newContext({
    ignoreHTTPSErrors: true,
    httpCredentials: { username: 'dev', password: 'aregoland2026' },
    viewport: { width: 390, height: 844 },
  });
}

function record(findings, achse, stelle, was, grad) {
  findings.push({ achse, stelle, was, grad });
  console.log(`\n[${grad}] ${achse}\n  ${stelle}\n  → ${was}`);
}

async function dismissModal(page) {
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(400);
}

async function registerAndNavigate(page) {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: T });
  await page.waitForTimeout(2500);

  // Ist schon ein Konto da?
  const hasIdentity = await page.evaluate(() => !!localStorage.getItem('aregoland_identity'));
  if (!hasIdentity) {
    const nameInp = page.locator('input[type="text"]').first();
    if (await nameInp.count() > 0) {
      await nameInp.fill('Profil Audit User');
      const startBtn = page.locator('button').filter({ hasText: /Los|Start|Erstellen/i }).first();
      if (await startBtn.count() > 0) await startBtn.click();
      await page.waitForTimeout(3000);
    }
  }

  // Alle Overlays wegschicken
  for (let i = 0; i < 4; i++) {
    await dismissModal(page);
    const closeBtn = page.locator('button[aria-label*="hließen"], button[aria-label*="lose"]').first();
    if (await closeBtn.count() > 0) await closeBtn.click().catch(() => {});
    await page.waitForTimeout(300);
  }
  await page.waitForTimeout(1000);
}

async function openProfile(page) {
  // Avatar/Konto-Button
  const accountBtn = page.locator('[aria-label="Mein Konto"]').first();
  if (await accountBtn.count() > 0) {
    await accountBtn.dispatchEvent('click');
    await page.waitForTimeout(800);
    const profItem = page.locator('[role="menuitem"]').filter({ hasText: /^Profil$/i }).first();
    if (await profItem.count() > 0) {
      await profItem.click();
      await page.waitForTimeout(1500);
      return true;
    }
  }
  return false;
}

async function run() {
  const browser = await chromium.launch({ headless: true, args: ['--ignore-certificate-errors'] });
  const findings = [];
  const F = (a, s, w, g) => record(findings, a, s, w, g);

  // ─── KONTEXT A: Erwachsener ───
  const ctxA = await makeCtx(browser);
  const pageA = await ctxA.newPage();
  const errA = [];
  pageA.on('console', m => { if (m.type() === 'error') errA.push(m.text()); });
  pageA.on('pageerror', e => errA.push(e.message));

  try {
    await registerAndNavigate(pageA);
    await pageA.screenshot({ path: '/root/kz/test-results/585a-01-dashboard.png' });

    const opened = await openProfile(pageA);
    console.log(`[A] Profil geöffnet: ${opened}`);
    await pageA.screenshot({ path: '/root/kz/test-results/585a-02-profil.png', fullPage: true });

    const html = await pageA.content();
    const onProfile = html.includes('AL-ID') || html.includes('Vorname') || html.includes('Profilbild');
    console.log(`[A] Auf Profil-Screen: ${onProfile}`);

    // ── (a) Bugs ──
    console.log('\n=== (a) Bugs ===');

    // AL-ID
    const alIdSpan = pageA.locator('span.font-mono').first();
    const pendingTxt = pageA.locator('text=Wird geladen').first();
    if (await alIdSpan.count() > 0) {
      const val = await alIdSpan.innerText().catch(() => '');
      if (val.startsWith('AL-')) {
        F('(a) Bugs', 'Profil → Deine AL-ID', `AL-ID korrekt angezeigt: "${val}"`, 'SICHER');
      } else if (/^[0-9a-fA-F]{12,24}$/.test(val) || val.startsWith('AC-')) {
        F('(a) Bugs', 'ProfileScreen.tsx:195', `Geräte-ID statt AL-ID sichtbar: "${val}" — Aufgabe 425 verhindert das eigentlich`, 'SICHER');
      } else {
        F('(a) Bugs', 'Profil → AL-ID Wert', `Unbekannter Wert: "${val}"`, 'VERDACHT');
      }
    } else if (await pendingTxt.count() > 0) {
      F('(a) Bugs', 'ProfileScreen.tsx:489', 'Platzhalter "Wird geladen" — AL-ID noch nicht geladen (erwartetes Verhalten)', 'SICHER');
    } else {
      F('(a) Bugs', 'Profil → AL-ID Bereich', 'Weder AL-ID noch Platzhalter sichtbar', 'VERDACHT');
    }

    // Vorname/Nachname (Erwachsener: editierbar)
    const firstInp = pageA.locator('input[aria-label*="Vorname"]').first();
    if (await firstInp.count() > 0) {
      const ro = await firstInp.getAttribute('readonly');
      if (ro !== null) {
        F('(a) Bugs', 'ProfileScreen.tsx:526', 'Vorname-Feld beim Erwachsenen-Konto READONLY — erwartet editierbar', 'SICHER');
      } else {
        F('(a) Bugs', 'ProfileScreen.tsx:521-541', 'Vorname-Feld editierbar (Erwachsenen-Konto: korrekt)', 'SICHER');
      }
    } else {
      F('(a) Bugs', 'Profil → Vorname', 'Vorname-Feld nicht gefunden', 'VERDACHT');
    }

    // File-Input für Avatar
    const fileInp = pageA.locator('input[type="file"]').first();
    if (await fileInp.count() > 0) {
      const acc = await fileInp.getAttribute('accept');
      F('(a) Bugs', 'ProfileScreen.tsx:455-461', `File-Input vorhanden, accept="${acc}"`, 'SICHER');
    } else {
      F('(a) Bugs', 'Profil → Avatar-Upload', 'Kein file input gefunden', 'VERDACHT');
    }

    // Speichern + Toast
    await firstInp.fill('AuditName').catch(() => {});
    const saveBtn = pageA.locator('button').filter({ hasText: /^Speichern$/i }).last();
    if (await saveBtn.count() > 0) {
      await saveBtn.scrollIntoViewIfNeeded();
      await saveBtn.click();
      await pageA.waitForTimeout(2000);
      const toast = pageA.locator('.bg-green-600').first();
      if (await toast.count() > 0) {
        F('(a) Bugs', 'ProfileScreen.tsx:396-408 (Toast)', 'Erfolgs-Toast erscheint nach Speichern', 'SICHER');
      } else {
        F('(a) Bugs', 'ProfileScreen.tsx:371 (setToast)', 'Toast nach Speichern nicht erschienen', 'VERDACHT');
      }
    } else {
      F('(a) Bugs', 'Profil → Speichern', 'Speichern-Button nicht gefunden', 'VERDACHT');
    }

    // localStorage: Profile tatsächlich gespeichert?
    const storedProfile = await pageA.evaluate(() => {
      const p = localStorage.getItem('aregoland_profile');
      if (!p) return null;
      try { return JSON.parse(p); } catch { return null; }
    });
    if (storedProfile && storedProfile.firstName === 'AuditName') {
      F('(a) Bugs', 'ProfileScreen.tsx:342 (localStorage.setItem)', 'Profil korrekt in localStorage gespeichert', 'SICHER');
    } else if (storedProfile) {
      F('(a) Bugs', 'ProfileScreen.tsx:342', `Profil in localStorage, aber firstName="${storedProfile.firstName}" statt "AuditName"`, 'VERDACHT');
    } else {
      F('(a) Bugs', 'ProfileScreen.tsx:342', 'Profil nicht in localStorage gefunden', 'VERDACHT');
    }

    // ── (b) Code-vs-Doku ──
    console.log('\n=== (b) Code-vs-Doku ===');

    // Scroll nach unten
    await pageA.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await pageA.waitForTimeout(800);
    await pageA.screenshot({ path: '/root/kz/test-results/585a-03-unten.png', fullPage: true });

    // Soziale Plattformen (Picker)
    const socialPlusBtns = pageA.locator('button').filter({ hasText: /Plattform|Netzwerk|Social/i });
    let socialPickerOpened = false;
    for (let i = 0; i < await socialPlusBtns.count(); i++) {
      const btn = socialPlusBtns.nth(i);
      if (await btn.isVisible()) {
        await btn.click();
        await pageA.waitForTimeout(1000);
        const platformCount = await pageA.locator('button').filter({ hasText: /Instagram|TikTok|YouTube|Discord|Twitch|Mastodon|LinkedIn|Twitter|Snapchat|Pinterest|Telegram/ }).count();
        if (platformCount > 0) {
          F('(b) Code-vs-Doku', 'ProfileScreen.tsx:68-93 (PLATFORMS)', `Plattform-Picker: ${platformCount} Einträge sichtbar (Doku: 12)`, platformCount === 12 ? 'SICHER' : 'VERDACHT');
          await pageA.screenshot({ path: '/root/kz/test-results/585a-04-social-picker.png' });
          socialPickerOpened = true;
          await pageA.keyboard.press('Escape');
          await pageA.waitForTimeout(500);
          break;
        }
      }
    }
    if (!socialPickerOpened) {
      F('(b) Code-vs-Doku', 'Profil → Soziale Medien', 'Plattform-Picker nicht öffenbar oder kein Inhalt', 'VERDACHT');
    }

    // Kontakt-Typen
    const contactAddBtns = pageA.locator('button').filter({ hasText: /Kontakt hinzufügen/i });
    if (await contactAddBtns.count() > 0) {
      await contactAddBtns.first().click();
      await pageA.waitForTimeout(800);
      const typeBtns = await pageA.locator('button').filter({ hasText: /^(Telefon|Handy|E-Mail|Fax|Sonstiges)$/ }).count();
      const labelBtns = await pageA.locator('button').filter({ hasText: /^(Privat|Arbeit|Schule|Sonstiges)$/ }).count();
      F('(b) Code-vs-Doku', 'ProfileScreen.tsx:46-54 (Typen+Labels)', `Kontakt-Typen: ${typeBtns}/5, Labels: ${labelBtns}/4`, (typeBtns >= 5 && labelBtns >= 4) ? 'SICHER' : 'VERDACHT');
      await pageA.keyboard.press('Escape');
      await pageA.waitForTimeout(400);
    }

    // Adress-Presets
    const addrAddBtns = pageA.locator('button').filter({ hasText: /Adresse hinzufügen/i });
    if (await addrAddBtns.count() > 0) {
      await addrAddBtns.first().click();
      await pageA.waitForTimeout(800);
      const presets = await pageA.locator('button').filter({ hasText: /^(Zuhause|Arbeit|Lieferadresse|Rechnungsadresse)$/ }).count();
      F('(b) Code-vs-Doku', 'ProfileScreen.tsx:60-66 (ADDRESS_PRESETS)', `Adress-Presets: ${presets}/4 (Zuhause/Arbeit/Lieferadr./Rechnungsadr.)`, presets >= 4 ? 'SICHER' : 'VERDACHT');

      // Adress-Felder
      let addrFields = 0;
      for (const lbl of ['Straße', 'Hausnummer', 'PLZ', 'Stadt', 'Land']) {
        if (await pageA.locator(`input[aria-label*="${lbl}"]`).count() > 0) addrFields++;
      }
      F('(b) Code-vs-Doku', 'ProfileScreen.tsx:668-698 (Adress-Formular)', `${addrFields}/5 Adress-Felder mit aria-label`, addrFields >= 5 ? 'SICHER' : 'VERDACHT');

      const closeBtn = pageA.locator('button[aria-label*="hließen"]').last();
      if (await closeBtn.count() > 0) await closeBtn.click();
      else await pageA.keyboard.press('Escape');
      await pageA.waitForTimeout(400);
    }

    // ── (c) Sicherheit ──
    console.log('\n=== (c) Sicherheit ===');

    // /whoami Smoke
    const whoami = await pageA.evaluate(async () => {
      const r = await fetch('/whoami/nonexistent-abc123').catch(e => ({ error: String(e) }));
      if (r.error) return r;
      return { status: r.status, ct: r.headers.get('content-type') || '' };
    });
    console.log('[c] /whoami:', whoami);
    if (whoami.ct?.includes('application/json')) {
      F('(c) Sicherheit', 'GET /whoami/:id (Smoke)', `Endpoint geroutet → JSON, Status ${whoami.status}`, 'SICHER');
    } else if (whoami.ct?.includes('text/html')) {
      F('(c) Sicherheit', 'GET /whoami/:id (Smoke)', `SPA-HTML-Fallback statt JSON — Routing-Problem (Status ${whoami.status})`, 'SICHER');
    } else {
      F('(c) Sicherheit', 'GET /whoami/:id (Smoke)', `Status ${whoami.status}, Content-Type: "${whoami.ct}"`, 'VERDACHT');
    }

    // Kein Server-Upload beim Profil-Speichern (Erwachsener)
    const postCalls = [];
    const reqListener = req => {
      if (req.method() === 'POST' && !req.url().includes('directory') && !req.url().includes('turn')) {
        postCalls.push(req.url());
      }
    };
    pageA.on('request', reqListener);
    await saveBtn.scrollIntoViewIfNeeded().catch(() => {});
    await saveBtn.click().catch(() => {});
    await pageA.waitForTimeout(2000);
    pageA.off('request', reqListener);

    const relevantPosts = postCalls.filter(u => !u.includes('whoami') && !u.includes('presence'));
    if (relevantPosts.length === 0) {
      F('(c) Sicherheit', 'ProfileScreen.tsx:331-373 (handleSave)', 'Kein HTTP-POST beim Profil-Speichern (Erwachsener) — nur localStorage, korrekt', 'SICHER');
    } else {
      F('(c) Sicherheit', 'Profil-Speichern → Netzwerk', `POST-Anfragen: ${relevantPosts.join(', ')} — Erwachsenen-Profil sollte NUR lokal gespeichert werden`, 'VERDACHT');
    }

    // broadcastOwnProfile: P2P-Event oder WS?
    // Laut Code: ProfileScreen.tsx:368 ruft broadcastOwnProfile() — das sendet via WS an eigene Geräte
    // kein HTTP POST an Server erwartet
    F('(c) Sicherheit', 'ProfileScreen.tsx:368 (broadcastOwnProfile)',
      'broadcastOwnProfile() sendet laut Code via WS an eigene Geräte (kein Server-Speicher — Code-Audit)', 'SICHER');

    // ── (d) Kind-Pfad ──
    console.log('\n=== (d) Kind-Pfad ===');

    const ctxChild = await makeCtx(browser);
    const pageChild = await ctxChild.newPage();
    const errChild = [];
    pageChild.on('console', m => { if (m.type() === 'error') errChild.push(m.text()); });

    await registerAndNavigate(pageChild);

    // Kind-Status setzen
    await pageChild.evaluate(() => {
      const raw = localStorage.getItem('aregoland_identity');
      if (!raw) return;
      const id = JSON.parse(raw);
      id.is_child = true;
      id.guardians = ['parent-test-id'];
      localStorage.setItem('aregoland_identity', JSON.stringify(id));
      localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 12, verified: false, verifiedAt: null, method: null }));
    });

    await pageChild.reload({ waitUntil: 'domcontentloaded' });
    await pageChild.waitForTimeout(2500);
    for (let i = 0; i < 3; i++) await dismissModal(pageChild);

    const childOpened = await openProfile(pageChild);
    console.log(`[Kind] Profil geöffnet: ${childOpened}`);
    await pageChild.screenshot({ path: '/root/kz/test-results/585a-05-kind-profil.png', fullPage: true });

    // Vorname read-only?
    const childFirstInp = pageChild.locator('input[aria-label*="Vorname"]').first();
    if (await childFirstInp.count() > 0) {
      const ro = await childFirstInp.getAttribute('readonly');
      const cls = await childFirstInp.getAttribute('class') || '';
      const locked = ro !== null || cls.includes('cursor-not-allowed');
      F('(d) Kind-Pfad', 'ProfileScreen.tsx:526 (readOnly={isChild})',
        locked ? 'Vorname read-only beim Kind (isChild=true) — korrekt' : 'Vorname NICHT read-only beim Kind — Fehler', 'SICHER');
    } else {
      F('(d) Kind-Pfad', 'Profil → Vorname (Kind)', 'Feld nicht gefunden (Profil evtl. nicht geöffnet)', 'VERDACHT');
    }

    // Lock-Banner
    const orangeBanner = pageChild.locator('[class*="orange"]').first();
    if (await orangeBanner.count() > 0) {
      const txt = (await orangeBanner.innerText().catch(() => '')).trim().slice(0, 100);
      F('(d) Kind-Pfad', 'ProfileScreen.tsx:511-516 (Lock-Banner)', `Lock-Banner sichtbar: "${txt}"`, 'SICHER');
    } else {
      F('(d) Kind-Pfad', 'Profil → Lock-Banner', 'Kein orangefarbener Lock-Banner gefunden', 'VERDACHT');
    }

    // Nickname-Sperre (FSK 12, kein self-edit)
    // nickSelfEdit=false (kein /whoami-Aufruf erfolgreich im Test — kommt ggf. leer zurück)
    // canEditNickname = !isChild || fskLevel >= 16 || nickSelfEdit = false bei FSK 12
    const allTextInputs = await pageChild.locator('input[type="text"]:not([readonly])').all();
    // readOnly-Inputs zählen
    const readonlyInputs = await pageChild.locator('input[type="text"][readonly]').all();
    console.log(`[Kind] Readonly-Inputs: ${readonlyInputs.length}, editierbare: ${allTextInputs.length}`);
    F('(d) Kind-Pfad', 'ProfileScreen.tsx:548-558 (Nickname)',
      `Kind-Profil: ${readonlyInputs.length} readonly-Felder, ${allTextInputs.length} editierbare Felder`, 'SICHER');

    // Kind Speichern — kein Absturz
    const childSaveBtn = pageChild.locator('button').filter({ hasText: /^Speichern$/i }).last();
    if (await childSaveBtn.count() > 0) {
      await childSaveBtn.scrollIntoViewIfNeeded();
      await childSaveBtn.click();
      await pageChild.waitForTimeout(1500);
      F('(d) Kind-Pfad', 'ProfileScreen.tsx:351-365 (Kind WS)',
        errChild.length === 0
          ? 'Kein JS-Fehler beim Speichern im Kind-Kontext'
          : `${errChild.length} Fehler: ${errChild.slice(0,2).join(' | ')}`, 'SICHER');
    }

    await pageChild.screenshot({ path: '/root/kz/test-results/585a-06-kind-saved.png', fullPage: false });
    await pageChild.close();
    await ctxChild.close();

    // ── (e) Barrierefreiheit ──
    console.log('\n=== (e) Barrierefreiheit ===');

    await pageA.bringToFront();

    // Avatar-Button Barrierefreiheit
    const avBtn = pageA.locator('[role="button"][aria-label*="Profilbild"]').first();
    if (await avBtn.count() > 0) {
      const ti = await avBtn.getAttribute('tabindex');
      const cls = await avBtn.getAttribute('class') || '';
      F('(e) Barrierefreiheit', 'ProfileScreen.tsx:424-431',
        `Avatar-Button: role="button", tabIndex="${ti}", focus-visible:ring: ${cls.includes('focus-visible:ring')}`, 'SICHER');
    } else {
      F('(e) Barrierefreiheit', 'Profil → Avatar-Button', 'role="button" + aria-label nicht gefunden', 'VERDACHT');
    }

    // Inputs mit/ohne aria-label
    const allInps = await pageA.locator('input:not([type="file"]):not([type="hidden"])').all();
    let withLabel = 0, withoutLabel = 0;
    for (const inp of allInps) {
      const al = await inp.getAttribute('aria-label') || '';
      const id = await inp.getAttribute('id') || '';
      if (al || id) withLabel++; else withoutLabel++;
    }
    F('(e) Barrierefreiheit', 'ProfileScreen.tsx — Formular-Inputs',
      `${withLabel} mit aria-label/id, ${withoutLabel} ohne — alle zugänglich: ${withoutLabel === 0}`, 'SICHER');

    // Erfolgs-Toast: kein role="status"/"alert"
    F('(e) Barrierefreiheit', 'ProfileScreen.tsx:398-408 (motion.div Toast)',
      'Toast-Div hat kein role="status" oder role="alert" (Code-Audit Zeile 398) — Screenreader kündigt Speicher-Meldung NICHT an', 'SICHER');

    // Tastatur: Adress-Formular-Buttons haben aria-label?
    const editBtns = await pageA.locator('button[aria-label]').count();
    const totalBtns = await pageA.locator('button').count();
    F('(e) Barrierefreiheit', 'ProfileScreen.tsx — alle Buttons',
      `${editBtns}/${totalBtns} Buttons mit aria-label`, 'SICHER');

    // Avatar-Fehler-Alert role="alert"
    F('(e) Barrierefreiheit', 'ProfileScreen.tsx:464-468 (<p role="alert">)',
      'Avatar-Fehlermeldung hat role="alert" laut Code (Zeile 465) — zugänglich', 'SICHER');

    // Konsolen-Fehler
    if (errA.length > 0) {
      F('(a) Bugs', 'Browser-Konsole', `${errA.length} JS-Fehler: ${errA.slice(0,3).join(' | ')}`, 'SICHER');
    }

    await pageA.screenshot({ path: '/root/kz/test-results/585a-07-final.png', fullPage: true });

  } catch(e) {
    console.error('[FEHLER]', e.message);
    await pageA.screenshot({ path: '/root/kz/test-results/585a-crash.png' }).catch(() => {});
    F('(a) Bugs', 'Playwright', `Skript-Fehler: ${e.message}`, 'VERDACHT');
  }

  await pageA.close();
  await ctxA.close();
  await browser.close();

  console.log('\n\n═══════════════════════════════════');
  console.log('SZENARIO 8 — MODUL 2.1 — BEFUNDE');
  console.log('═══════════════════════════════════\n');
  const sicher = findings.filter(f => f.grad === 'SICHER').length;
  const verdacht = findings.filter(f => f.grad === 'VERDACHT').length;
  console.log(`Gesamt: ${findings.length} | SICHER: ${sicher} | VERDACHT: ${verdacht}\n`);
  for (const f of findings) {
    console.log(`[${f.grad}] ${f.achse}`);
    console.log(`  ${f.stelle}`);
    console.log(`  ${f.was}\n`);
  }
}

run().catch(e => { console.error(e); process.exit(1); });
