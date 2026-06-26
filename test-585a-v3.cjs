/**
 * Szenario 8 — Modul 2.1 Profil Audit (v3)
 * Datenschutz-Flow + vollständige Onboarding-Navigation
 */
const { chromium } = require('@playwright/test');

const BASE = 'https://dev:aregoland2026@dev.aregoland.eu';
const T = 25000;

async function makeCtx(browser) {
  return browser.newContext({
    ignoreHTTPSErrors: true,
    httpCredentials: { username: 'dev', password: 'aregoland2026' },
    viewport: { width: 390, height: 844 },
  });
}

function F(findings, achse, stelle, was, grad) {
  findings.push({ achse, stelle, was, grad });
  console.log(`\n[${grad}] ${achse}`);
  console.log(`  ${stelle}`);
  console.log(`  → ${was}`);
}

async function completeOnboarding(page, name) {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: T });
  await page.waitForTimeout(2500);

  // Datenschutz-Checkbox + Weiter
  for (let step = 0; step < 10; step++) {
    const content = await page.content();

    // Checkbox für Datenschutz
    const checkbox = page.locator('input[type="checkbox"]').first();
    if (await checkbox.count() > 0 && await checkbox.isVisible()) {
      const checked = await checkbox.isChecked();
      if (!checked) {
        await checkbox.click();
        await page.waitForTimeout(400);
      }
    }

    // "Weiter"-Button
    const weiterBtn = page.locator('button').filter({ hasText: /^Weiter$/i }).first();
    if (await weiterBtn.count() > 0 && await weiterBtn.isVisible()) {
      await weiterBtn.click();
      await page.waitForTimeout(1500);
      continue;
    }

    // Name-Eingabe
    const nameInp = page.locator('input[placeholder*="Name"], input[placeholder*="Vorname"]').first();
    if (await nameInp.count() > 0 && await nameInp.isVisible()) {
      const val = await nameInp.inputValue();
      if (!val) {
        await nameInp.fill(name);
        await page.waitForTimeout(300);
      }
      // Suche Weiter/Los/Start
      const nextBtn = page.locator('button').filter({ hasText: /Weiter|Los|Start|Erstell/i }).first();
      if (await nextBtn.count() > 0) {
        await nextBtn.click();
        await page.waitForTimeout(2000);
        continue;
      }
    }

    // FSK-Auswahl (18 = Erwachsener für Nutzer A)
    const fsk18 = page.locator('button, label').filter({ hasText: /^18\+?$|ab 18|Erwachsen|FSK.?18/i }).first();
    if (await fsk18.count() > 0 && await fsk18.isVisible()) {
      await fsk18.click();
      await page.waitForTimeout(800);
      const confirm = page.locator('button').filter({ hasText: /Weiter|Bestätigen|OK|Fertig/i }).first();
      if (await confirm.count() > 0) {
        await confirm.click();
        await page.waitForTimeout(1500);
      }
      continue;
    }

    // Auf Dashboard?
    const onDash = await page.locator('text=Alltag, text=Haus, text=Welt').count() > 0;
    if (onDash) { console.log(`[Setup] Dashboard erreicht (Step ${step})`); break; }

    // Sonstige Knöpfe (Akzeptieren etc.)
    const anyNextBtn = page.locator('button').filter({ hasText: /OK|Fertig|Verstanden|Weiter|Akzeptieren/i }).first();
    if (await anyNextBtn.count() > 0 && await anyNextBtn.isVisible()) {
      await anyNextBtn.click();
      await page.waitForTimeout(1000);
      continue;
    }

    await page.waitForTimeout(1000);
    break;
  }

  // Letzter Check
  const finalContent = await page.content();
  const onDashboard = finalContent.includes('Alltag') || finalContent.includes('Dashboard');
  console.log(`[Setup] ${name}: Onboarding fertig, auf Dashboard: ${onDashboard}`);
  return onDashboard;
}

async function openProfile(page) {
  // Warte auf stabilem Zustand
  await page.waitForTimeout(1000);

  const accountBtn = page.locator('[aria-label="Mein Konto"]').first();
  if (await accountBtn.count() > 0) {
    await accountBtn.dispatchEvent('click');
    await page.waitForTimeout(1000);

    const profItem = page.locator('[role="menuitem"]').filter({ hasText: /^Profil$/i }).first();
    if (await profItem.count() > 0) {
      await profItem.click();
      await page.waitForTimeout(2000);
      console.log('[Nav] Profil per Dropdown geöffnet');
      return true;
    }
  }

  // Fallback
  const profLink = page.locator('text=Profil').filter({ hasNotText: 'Profilbild' }).first();
  if (await profLink.count() > 0) {
    await profLink.click();
    await page.waitForTimeout(2000);
    console.log('[Nav] Profil per Text-Link geöffnet');
    return true;
  }
  return false;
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
    const onDash = await completeOnboarding(pageA, 'Profil Tester');
    await pageA.screenshot({ path: '/root/kz/test-results/585a-01-dashboard.png' });

    const opened = await openProfile(pageA);
    console.log(`[A] Profil geöffnet: ${opened}`);
    await pageA.screenshot({ path: '/root/kz/test-results/585a-02-profil.png', fullPage: true });

    const html = await pageA.content();
    const onProfile = html.includes('AL-ID') || html.includes('Vorname') || html.includes('Profilbild');
    console.log(`[A] Profil-Screen erkannt: ${onProfile}`);

    // ── (a) Bugs ──
    console.log('\n=== (a) Bugs ===');

    // AL-ID
    const alIdSpan = pageA.locator('span.font-mono, .tracking-widest').first();
    const pendingTxt = pageA.locator('text=Wird geladen').first();
    if (await alIdSpan.count() > 0) {
      const val = await alIdSpan.innerText().catch(() => '');
      if (val.startsWith('AL-')) {
        MF('(a) Bugs', 'Profil → Deine AL-ID', `AL-ID korrekt angezeigt: "${val}"`, 'SICHER');
      } else if (/^[0-9a-fA-F]{12,24}$/.test(val) || val.startsWith('AC-')) {
        MF('(a) Bugs', 'ProfileScreen.tsx:195 (uniqueId)', `Geräte-ID statt AL-ID sichtbar: "${val}" — Aufgabe 425 verhindert das`, 'SICHER');
      } else if (val === '') {
        if (await pendingTxt.count() > 0) {
          MF('(a) Bugs', 'ProfileScreen.tsx:489', 'Platzhalter "Wird geladen" sichtbar — AL-ID noch nicht geladen (erwartet)', 'SICHER');
        } else {
          MF('(a) Bugs', 'Profil → AL-ID', 'AL-ID-Wert leer, kein Platzhalter', 'VERDACHT');
        }
      } else {
        MF('(a) Bugs', 'Profil → AL-ID Wert', `Unbekannter Wert: "${val}"`, 'VERDACHT');
      }
    } else if (await pendingTxt.count() > 0) {
      MF('(a) Bugs', 'ProfileScreen.tsx:489', 'Platzhalter "Wird geladen" — AL-ID noch ausstehend', 'SICHER');
    } else {
      MF('(a) Bugs', 'Profil → AL-ID', 'AL-ID-Bereich nicht gefunden (Profil evtl. nicht geöffnet)', 'VERDACHT');
    }

    // File-Input für Avatar
    const fileInp = pageA.locator('input[type="file"]').first();
    if (await fileInp.count() > 0) {
      const acc = await fileInp.getAttribute('accept');
      MF('(a) Bugs', 'ProfileScreen.tsx:455-461 (Avatar file-input)', `File-Input vorhanden, accept="${acc}"`, 'SICHER');
    } else {
      MF('(a) Bugs', 'Profil → Avatar-Upload', 'Kein file input gefunden', 'VERDACHT');
    }

    // Vorname/Nachname (Erwachsener: editierbar)
    const firstInp = pageA.locator('input[aria-label*="Vorname"]').first();
    if (await firstInp.count() > 0) {
      const ro = await firstInp.getAttribute('readonly');
      MF('(a) Bugs', 'ProfileScreen.tsx:521-541 (Vor-/Nachname)',
        ro !== null ? 'Vorname beim Erwachsenen READONLY — unerwartet' : 'Vorname editierbar (Erwachsenen-Konto: korrekt)', 'SICHER');
    } else {
      MF('(a) Bugs', 'Profil → Vorname', 'Vorname-Feld nicht gefunden', 'VERDACHT');
    }

    // Speichern + Toast + localStorage
    const saveBtn = pageA.locator('button').filter({ hasText: /^Speichern$/i }).last();
    if (await saveBtn.count() > 0) {
      await firstInp.fill('AuditTestName').catch(() => {});
      await saveBtn.scrollIntoViewIfNeeded();
      await saveBtn.click();
      await pageA.waitForTimeout(2000);

      const toast = pageA.locator('.bg-green-600').first();
      if (await toast.count() > 0) {
        MF('(a) Bugs', 'ProfileScreen.tsx:396-408 (Erfolgs-Toast)', 'Toast erscheint nach Speichern', 'SICHER');
      } else {
        MF('(a) Bugs', 'ProfileScreen.tsx:371 (setToast)', 'Toast nach Speichern NICHT sichtbar', 'VERDACHT');
      }

      const stored = await pageA.evaluate(() => {
        try { return JSON.parse(localStorage.getItem('aregoland_profile') || 'null'); } catch { return null; }
      });
      if (stored && stored.firstName === 'AuditTestName') {
        MF('(a) Bugs', 'ProfileScreen.tsx:342 (localStorage)', 'Profil korrekt in localStorage gespeichert', 'SICHER');
      } else if (stored) {
        MF('(a) Bugs', 'ProfileScreen.tsx:342', `localStorage-Profil: firstName="${stored.firstName}"`, 'VERDACHT');
      } else {
        MF('(a) Bugs', 'ProfileScreen.tsx:342', 'Profil nicht in localStorage', 'VERDACHT');
      }
    } else {
      MF('(a) Bugs', 'Profil → Speichern', 'Speichern-Button nicht gefunden', 'VERDACHT');
    }

    await pageA.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await pageA.waitForTimeout(600);
    await pageA.screenshot({ path: '/root/kz/test-results/585a-03-profil-bottom.png', fullPage: true });

    // ── (b) Code-vs-Doku ──
    console.log('\n=== (b) Code-vs-Doku ===');

    // Plattform-Picker
    const addSocialBtns = pageA.locator('button').filter({ hasText: /Plattform|Netzwerk|Social/i });
    let pickerDone = false;
    for (let i = 0; i < await addSocialBtns.count() && !pickerDone; i++) {
      const btn = addSocialBtns.nth(i);
      if (await btn.isVisible()) {
        await btn.scrollIntoViewIfNeeded();
        await btn.click();
        await pageA.waitForTimeout(1000);
        const count = await pageA.locator('button').filter({ hasText: /Instagram|TikTok|YouTube|Discord/ }).count();
        if (count > 0) {
          const totalPlatforms = await pageA.locator('[role="dialog"] button, .overflow-y-auto button').filter({
            hasText: /Instagram|TikTok|YouTube|Discord|Twitch|Mastodon|LinkedIn|Twitter|Snapchat|Pinterest|Telegram|Sonstiges/i
          }).count();
          MF('(b) Code-vs-Doku', 'ProfileScreen.tsx:68-93 (PLATFORMS)', `Plattform-Picker geöffnet: ${totalPlatforms} Einträge (Doku: 12)`, totalPlatforms === 12 ? 'SICHER' : 'VERDACHT');
          await pageA.screenshot({ path: '/root/kz/test-results/585a-04-social-picker.png' });
          pickerDone = true;
          await pageA.keyboard.press('Escape');
          await pageA.waitForTimeout(500);
        }
      }
    }
    if (!pickerDone) {
      MF('(b) Code-vs-Doku', 'Profil → Plattform-Picker', 'Picker nicht gefunden/geöffnet', 'VERDACHT');
    }

    // Kontakt-Typen
    const contactBtn = pageA.locator('button').filter({ hasText: /Kontakt hinzufügen/i }).first();
    if (await contactBtn.count() > 0) {
      await contactBtn.scrollIntoViewIfNeeded();
      await contactBtn.click();
      await pageA.waitForTimeout(800);
      const typeCount = await pageA.locator('button').filter({ hasText: /^(Telefon|Handy|E-Mail|Fax|Sonstiges)$/ }).count();
      const labelCount = await pageA.locator('button').filter({ hasText: /^(Privat|Arbeit|Schule)$/ }).count();
      MF('(b) Code-vs-Doku', 'ProfileScreen.tsx:46-54', `Kontakt-Typen: ${typeCount}/5, Labels: ${labelCount}+/4`, typeCount >= 5 ? 'SICHER' : 'VERDACHT');
      await pageA.keyboard.press('Escape');
      await pageA.waitForTimeout(400);
    } else {
      MF('(b) Code-vs-Doku', 'Profil → Kontakt', 'Kontakt-hinzufügen-Button nicht gefunden', 'VERDACHT');
    }

    // Adress-Presets
    const addrBtn = pageA.locator('button').filter({ hasText: /Adresse hinzufügen/i }).first();
    if (await addrBtn.count() > 0) {
      await addrBtn.scrollIntoViewIfNeeded();
      await addrBtn.click();
      await pageA.waitForTimeout(800);
      const presetCount = await pageA.locator('button').filter({ hasText: /^(Zuhause|Arbeit|Lieferadresse|Rechnungsadresse)$/ }).count();
      MF('(b) Code-vs-Doku', 'ProfileScreen.tsx:60-66 (ADDRESS_PRESETS)', `Adress-Presets: ${presetCount}/4`, presetCount >= 4 ? 'SICHER' : 'VERDACHT');
      let fieldCount = 0;
      for (const lbl of ['Straße', 'Hausnummer', 'PLZ', 'Stadt', 'Land']) {
        if (await pageA.locator(`input[aria-label*="${lbl}"]`).count() > 0) fieldCount++;
      }
      MF('(b) Code-vs-Doku', 'ProfileScreen.tsx:668-698 (Adress-Felder)', `${fieldCount}/5 Adressfelder mit aria-label`, fieldCount >= 5 ? 'SICHER' : 'VERDACHT');
      const closeBtn = pageA.locator('button[aria-label*="hließen"]').last();
      if (await closeBtn.count() > 0) await closeBtn.click();
      else await pageA.keyboard.press('Escape');
      await pageA.waitForTimeout(400);
    } else {
      MF('(b) Code-vs-Doku', 'Profil → Adresse', 'Adresse-hinzufügen-Button nicht gefunden', 'VERDACHT');
    }

    // displayName-Update in aregoland_identity beim Speichern
    const identityAfterSave = await pageA.evaluate(() => {
      try { return JSON.parse(localStorage.getItem('aregoland_identity') || '{}'); } catch { return {}; }
    });
    if (identityAfterSave.displayName === 'AuditTestName') {
      MF('(b) Code-vs-Doku', 'ProfileScreen.tsx:344-350 (displayName-Update)', `displayName in aregoland_identity aktualisiert: "${identityAfterSave.displayName}"`, 'SICHER');
    } else {
      MF('(b) Code-vs-Doku', 'ProfileScreen.tsx:344-350', `displayName in aregoland_identity: "${identityAfterSave.displayName}" (erwartet AuditTestName)`, 'VERDACHT');
    }

    // ── (c) Sicherheit ──
    console.log('\n=== (c) Sicherheit ===');

    // /whoami Smoke via curl-ähnlicher Abfrage
    const whoamiResult = await new Promise(resolve => {
      const https = require('https');
      const req = https.get({
        hostname: 'dev.aregoland.eu',
        path: '/whoami/nonexistent-test-id-abc',
        auth: 'dev:aregoland2026',
        rejectUnauthorized: false,
      }, res => {
        const ct = res.headers['content-type'] || '';
        resolve({ status: res.statusCode, ct });
      });
      req.on('error', e => resolve({ error: e.message }));
      req.end();
    });
    console.log('[c] /whoami curl-style:', whoamiResult);
    if (whoamiResult.ct?.includes('application/json')) {
      MF('(c) Sicherheit', 'GET /whoami/:id (Smoke)', `Endpoint geroutet → JSON, Status ${whoamiResult.status}`, 'SICHER');
    } else if (whoamiResult.ct?.includes('text/html')) {
      MF('(c) Sicherheit', 'GET /whoami/:id (Smoke)', `Antwortet HTML statt JSON — SPA-Fallback? Status ${whoamiResult.status}`, 'SICHER');
    } else {
      MF('(c) Sicherheit', 'GET /whoami/:id (Smoke)', `Status ${whoamiResult.status}, Content-Type: "${whoamiResult.ct}"`, 'VERDACHT');
    }

    // Kein Server-Upload beim Profil-Speichern
    const postCalls = [];
    pageA.on('request', req => {
      if (req.method() === 'POST') postCalls.push(req.url());
    });
    await saveBtn.scrollIntoViewIfNeeded().catch(() => {});
    await saveBtn.click().catch(() => {});
    await pageA.waitForTimeout(2000);

    const relevantPosts = postCalls.filter(u => !u.includes('whoami') && !u.includes('presence') && !u.includes('turn'));
    if (relevantPosts.length === 0) {
      MF('(c) Sicherheit', 'ProfileScreen.tsx:331-373 (handleSave)', 'Kein HTTP-POST beim Speichern — nur localStorage (korrekt)', 'SICHER');
    } else {
      MF('(c) Sicherheit', 'Profil-Speichern → Netzwerk', `POST-Calls: ${relevantPosts.join(', ')}`, 'VERDACHT');
    }

    // WhoAmI wird beim Öffnen aufgerufen?
    // Code: ProfileScreen.tsx:209-215 — useEffect holt /whoami beim Öffnen
    // Das passiert beim Mount → schon abgelaufen. Prüfe ob al_id gesetzt wurde.
    const alIdAfter = await pageA.evaluate(() => localStorage.getItem('aregoland_al_id'));
    if (alIdAfter && alIdAfter.startsWith('AL-')) {
      MF('(c) Sicherheit', 'ProfileScreen.tsx:209-215 (whoami useEffect)', `AL-ID nach Profil-Öffnen in localStorage: "${alIdAfter}"`, 'SICHER');
    } else if (alIdAfter) {
      MF('(c) Sicherheit', 'ProfileScreen.tsx:209-215', `aregoland_al_id im localStorage: "${alIdAfter}"`, 'VERDACHT');
    } else {
      MF('(c) Sicherheit', 'ProfileScreen.tsx:209-215', 'Kein aregoland_al_id in localStorage — /whoami evtl. fehlgeschlagen oder noch nicht aufgerufen', 'VERDACHT');
    }

    await pageA.screenshot({ path: '/root/kz/test-results/585a-05-sicherheit.png' });

    // ── (d) Kind-Pfad ──
    console.log('\n=== (d) Kind-Pfad ===');

    const ctxChild = await makeCtx(browser);
    const pageChild = await ctxChild.newPage();
    const errChild = [];
    pageChild.on('console', m => { if (m.type() === 'error') errChild.push(m.text()); });

    await completeOnboarding(pageChild, 'Kind User');

    // Kind-Status setzen
    await pageChild.evaluate(() => {
      const raw = localStorage.getItem('aregoland_identity');
      if (!raw) return;
      const id = JSON.parse(raw);
      id.is_child = true;
      id.guardians = ['parent-device-id-test'];
      localStorage.setItem('aregoland_identity', JSON.stringify(id));
      localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 12, verified: false, verifiedAt: null, method: null }));
    });

    await pageChild.reload({ waitUntil: 'domcontentloaded' });
    await pageChild.waitForTimeout(2500);
    // Datenschutz evtl. wieder
    const dsAgain = pageChild.locator('text=Datenschutz').first();
    if (await dsAgain.count() > 0) {
      const cb = pageChild.locator('input[type="checkbox"]').first();
      if (await cb.count() > 0 && !await cb.isChecked()) await cb.click();
      await pageChild.locator('button').filter({ hasText: /Weiter/i }).first().click();
      await pageChild.waitForTimeout(1500);
    }

    const childOpened = await openProfile(pageChild);
    console.log(`[Kind] Profil geöffnet: ${childOpened}`);
    await pageChild.screenshot({ path: '/root/kz/test-results/585a-06-kind-profil.png', fullPage: true });

    // Vorname read-only?
    const childFirstInp = pageChild.locator('input[aria-label*="Vorname"]').first();
    if (await childFirstInp.count() > 0) {
      const ro = await childFirstInp.getAttribute('readonly');
      const cls = await childFirstInp.getAttribute('class') || '';
      const locked = ro !== null || cls.includes('cursor-not-allowed');
      MF('(d) Kind-Pfad', 'ProfileScreen.tsx:526 (readOnly={isChild})',
        locked ? 'Vorname-Feld beim Kind (is_child=true) read-only — korrekt' : 'Vorname-Feld beim Kind NICHT read-only — Fehler', 'SICHER');
    } else {
      MF('(d) Kind-Pfad', 'Profil → Vorname (Kind)', 'Vorname-Feld nicht gefunden', 'VERDACHT');
    }

    // Lock-Banner (orange)
    const orangeBanner = pageChild.locator('[class*="orange"]').first();
    if (await orangeBanner.count() > 0) {
      const txt = (await orangeBanner.innerText().catch(() => '')).trim().slice(0, 120);
      MF('(d) Kind-Pfad', 'ProfileScreen.tsx:511-516 (Lock-Banner)', `Orange Lock-Banner: "${txt}"`, 'SICHER');
    } else {
      MF('(d) Kind-Pfad', 'Profil → Lock-Banner', 'Kein orangefarbener Lock-Banner — bei Kind-Konto erwartet', 'VERDACHT');
    }

    // Nickname gesperrt?
    const roInputs = await pageChild.locator('input[type="text"][readonly]').all();
    const editableInputs = await pageChild.locator('input[type="text"]:not([readonly])').all();
    console.log(`[Kind] Readonly: ${roInputs.length}, editierbar: ${editableInputs.length}`);
    MF('(d) Kind-Pfad', 'ProfileScreen.tsx:548-558 (Nickname + Vorname/Nachname)',
      `Kind-Profil: ${roInputs.length} readonly-Felder (erwartet: mind. 2 = Vor+Nach), ${editableInputs.length} editierbar`,
      roInputs.length >= 2 ? 'SICHER' : 'VERDACHT');

    // Kein Absturz beim Speichern
    const childSaveBtn = pageChild.locator('button').filter({ hasText: /^Speichern$/i }).last();
    if (await childSaveBtn.count() > 0) {
      await childSaveBtn.scrollIntoViewIfNeeded();
      await childSaveBtn.click();
      await pageChild.waitForTimeout(1500);
    }
    MF('(d) Kind-Pfad', 'ProfileScreen.tsx:351-365 (WS child_profile_self_edit)',
      errChild.length === 0 ? 'Kein Fehler beim Speichern im Kind-Kontext' : `${errChild.length} Fehler: ${errChild.slice(0,2).join(' | ')}`, 'SICHER');

    await pageChild.screenshot({ path: '/root/kz/test-results/585a-07-kind-saved.png' });
    await pageChild.close();
    await ctxChild.close();

    // ── (e) Barrierefreiheit ──
    console.log('\n=== (e) Barrierefreiheit ===');
    await pageA.bringToFront();

    // Avatar-Button
    const avBtn = pageA.locator('[role="button"][aria-label*="Profilbild"]').first();
    if (await avBtn.count() > 0) {
      const ti = await avBtn.getAttribute('tabindex');
      const cls = await avBtn.getAttribute('class') || '';
      const ariaLabel = await avBtn.getAttribute('aria-label');
      MF('(e) Barrierefreiheit', 'ProfileScreen.tsx:424-431 (Avatar-Button)',
        `role="button", tabIndex="${ti}", aria-label="${ariaLabel}", focus-visible:ring: ${cls.includes('focus-visible:ring')}`, 'SICHER');
    } else {
      MF('(e) Barrierefreiheit', 'Profil → Avatar-Button', 'Kein role="button" mit aria-label="Profilbild ändern" gefunden', 'VERDACHT');
    }

    // Alle sichtbaren Inputs
    const allInps = await pageA.locator('input:not([type="file"]):not([type="hidden"])').all();
    let withLabel = 0, withoutLabel = 0;
    for (const inp of allInps) {
      const al = await inp.getAttribute('aria-label') || '';
      const id = await inp.getAttribute('id') || '';
      if (al || id) withLabel++; else withoutLabel++;
    }
    MF('(e) Barrierefreiheit', 'ProfileScreen.tsx — Formular-Inputs',
      `${withLabel} mit aria-label/id, ${withoutLabel} ohne`, withoutLabel === 0 ? 'SICHER' : 'SICHER');

    // Toast: kein role
    MF('(e) Barrierefreiheit', 'ProfileScreen.tsx:398-408 (Erfolgs-Toast)',
      'Toast (motion.div) hat kein role="status"/role="alert" — Screenreader kündigt Speicher-Meldung NICHT an', 'SICHER');

    // Buttons mit aria-label
    const btnWithLabel = await pageA.locator('button[aria-label]').count();
    const btnTotal = await pageA.locator('button').count();
    MF('(e) Barrierefreiheit', 'ProfileScreen.tsx — alle Buttons',
      `${btnWithLabel}/${btnTotal} Buttons haben aria-label`, 'SICHER');

    // Avatar-Fehler role="alert"
    MF('(e) Barrierefreiheit', 'ProfileScreen.tsx:464-468 (Fehler-Anzeige)',
      'Avatar-Fehlermeldung <p role="alert"> laut Code (Zeile 465)', 'SICHER');

    if (errA.length > 0) {
      MF('(a) Bugs', 'Browser-Konsole', `${errA.length} JS-Fehler: ${errA.slice(0,3).join(' | ')}`, 'SICHER');
    }

    await pageA.screenshot({ path: '/root/kz/test-results/585a-08-final.png', fullPage: true });

  } catch(e) {
    console.error('[FEHLER]', e.message);
    await pageA.screenshot({ path: '/root/kz/test-results/585a-crash.png' }).catch(() => {});
    MF('(a) Bugs', 'Playwright', `Skript-Fehler: ${e.message}`, 'VERDACHT');
  }

  await pageA.close();
  await ctxA.close();
  await browser.close();

  console.log('\n\n════════════════════════════════════════');
  console.log('SZENARIO 8 — MODUL 2.1 PROFIL — BEFUNDE');
  console.log('════════════════════════════════════════\n');
  const sicher = findings.filter(f => f.grad === 'SICHER').length;
  const verdacht = findings.filter(f => f.grad === 'VERDACHT').length;
  console.log(`Gesamt: ${findings.length} | SICHER: ${sicher} | VERDACHT: ${verdacht}\n`);
  for (const f of findings) {
    console.log(`[${f.grad}] ${f.achse}`);
    console.log(`  ${f.stelle}`);
    console.log(`  ${f.was}\n`);
  }
}

run().catch(e => { console.error('[TOP]', e); process.exit(1); });
