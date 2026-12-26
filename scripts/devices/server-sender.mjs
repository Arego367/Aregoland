#!/usr/bin/env node
// The server sender — B of the P98/P99 device checks (card 4, 3522bs, CEO).
//
// Since 24.10 the laptop runs no Android emulators (Aras, cover 3489), and the
// adb runner drives only the Galaxy. B — the one who sends the picture (P98)
// and reads what arrived (P99) — is this: a headless Chromium on the CC server
// under Playwright, on dev, in the hidden test role `skript-sender`. That role
// is the last partner of `android-erwachsen` (the Galaxy) only — of `kind` until
// 6582bx, when that role moved to Safari (6816a) — (signaling-server/testgeraete.js,
// src/app/lib/testmode/script-roles.ts); its page runs no test round but the
// contacts scenario, and is only online while this script runs.
//
//   node scripts/devices/server-sender.mjs setup [--to <the Galaxy's AL-ID>]
//       first time (or after a rebuild of the Galaxy's account, then with --to): a new test account in the role, waits (up to 15 min) until
//       the Galaxy is its contact; prints the Galaxy's chat name (= toA) and its own (= toB).
//   node scripts/devices/server-sender.mjs status
//       role, chat names, whether the Galaxy is a contact.
//   node scripts/devices/server-sender.mjs send <file name> [--mb 6] [--stay 360]
//       a noise JPEG of about that size in the chat with the Galaxy; prints
//       `sent=<epoch ms>` the moment it is handed to the chat (for the
//       Galaxy's `mark-at`), then stays online --stay seconds so the Galaxy can
//       wake, connect and fetch it.
//   node scripts/devices/server-sender.mjs text <words> [--stay 360]
//       4114w (card 0 P137): a text message <words> in the chat with the Galaxy —
//       its notice is the one „Neue Nachricht", whose tap opens the chat. A
//       picture brings „Neue Datei" and a „Neue Nachricht" beside it, which the
//       emulator bundles; the tap then lands on the bundle, which opens the app
//       without any notice's target. Prints `sent=<epoch ms>`, stays online
//       --stay seconds like `send`.
//   node scripts/devices/server-sender.mjs moment <group> [--mb 50] [--stay 600]
//       3892 (P40, P86): the author of a moment video. Makes the group <group>
//       with the Galaxy if this account has none of that name (moments switched on),
//       records a real WebM video of about --mb megabytes in the page (noise,
//       so it does not shrink — it plays and has a still frame), shares it as a
//       moment there and prints `sent=<epoch ms>`; then stays online --stay
//       seconds. Ending the script is „the author's app closed" (P86).
//   node scripts/devices/server-sender.mjs online [--after 0] [--stay 600]
//       3892 (P86): the author's app comes back — waits --after seconds, then
//       opens the page and stays online --stay seconds, so an asked original
//       can be fetched. Start it together with the Galaxy's step file.
//   node scripts/devices/server-sender.mjs read <name>,<name>,… [--wait 300] [--absent <name>,…]
//       waits until every name stands in the chat with the Galaxy, then: each exactly
//       once (one message each), top to bottom in the given order; and none of
//       the --absent names (nor the listed ones) in any other chat. Exit 0 =
//       green, 1 = red (the line says why), 2 = could not run.
//
// --to <AL-ID>: the chat to use (the Galaxy's AL-ID). Required as soon as this
// account has more than one chat — every rebuild of the Galaxy's account leaves
// the former one here, and so does kind's from before 6582bx (3529aa); `status` lists them.
// Options for every command: --profile <dir> (default ~/skript-sender-profile,
// the account's keys live there — keep it), --base <url> (default dev),
// --shots <dir> (screenshots on red, default ./server-sender-shots).
// Dev only: the role and the test mode exist only there.

// document, localStorage, window: read inside page.evaluate / addInitScript, in the browser (browser globals for this file: eslint.config.js).
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterClose, closeKilledPage, killedRunAt } from './killed-run.mjs';

const ROLE = 'skript-sender';
const args = process.argv.slice(2);
const cmd = args[0];
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : def;
};
const BASE = opt('base', 'https://dev.aregoland.eu').replace(/\/$/, '');
const PROFILE = opt('profile', join(homedir(), 'skript-sender-profile'));
const SHOTS = opt('shots', 'server-sender-shots');

const say = (line) => console.log(`${new Date().toLocaleTimeString('de-DE')} ${line}`);
/**
 * 3769: close the page before the browser, so it goes hidden the way a closed
 * tab does — `ctx.close()` alone ends it without a visibilitychange, and the
 * test mode then counted every run of this script as a restart (card 0.130).
 */
const shut = async (page) => {
  if (!page) return;
  await page.close().catch(() => {});
  await page.context().close().catch(() => {});
  await afterClose(); // 5733: the next run's page not within 3 s of this close
};
/**
 * 3982: a run ended by a signal (a seat's timeout, Ctrl-C, a kill) shuts the
 * same way — Playwright's own handler would close the browser with no
 * visibilitychange, and the next run's start counted as a restart (card 0.130).
 */
/**
 * 5280: the close a signal began, while it runs. The command's own wait then
 * throws („Target page … has been closed") and `fail` used to exit at once —
 * before the page's hidden mark was stored and the context closed, with the
 * profile lock removed, so the next run counted as a restart (P137's `text`
 * runs, cut by `timeout` before their stay, raised „neustart" 24.11 and 25.11).
 */
let stopping = null;
const shutOnSignal = (ctx) => {
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(sig, async () => {
      if (stopping) return;
      say(`stopped by ${sig} — closing the page first`);
      stopping = (async () => {
        for (const p of ctx.pages()) await p.close().catch(() => {});
        await ctx.close().catch(() => {});
        await afterClose(); // 5733
      })();
      await stopping;
      process.exit(sig === 'SIGINT' ? 130 : 143);
    });
  }
};
/** While a signal's close runs, nobody else ends the process: it ends it itself. */
const waitForStop = async () => { await stopping; return new Promise(() => {}); };
const fail = async (page, why, code = 1) => {
  if (stopping) return waitForStop();
  say(`FAILED: ${why}`);
  if (page) {
    try {
      mkdirSync(SHOTS, { recursive: true });
      const f = join(SHOTS, `failed-${Date.now()}.png`);
      await page.screenshot({ path: f, fullPage: true });
      say(`  screenshot ${f}`);
    } catch { /* the page may be gone */ }
  }
  await shut(page);
  process.exit(code);
};

/** How many wake-ups B sent during this run (3522ct: none = it reached A over a standing line). */
let wakeLines = 0;

/**
 * 3892v: one command per profile at a time. Chromium cannot open a profile a
 * second time — the second command saw empty storage and said „this profile
 * holds no role". The lock names the command that holds it; a lock whose
 * process is gone is taken over.
 */
const LOCK = join(PROFILE, '.server-sender.lock');
function takeProfileLock() {
  try {
    const [pid, what] = readFileSync(LOCK, 'utf8').split('\n');
    let alive = false;
    try { process.kill(Number(pid), 0); alive = true; } catch { /* gone */ }
    if (alive && Number(pid) !== process.pid) {
      say(`FAILED: the profile ${PROFILE} is in use by another server-sender command (pid ${pid}: ${what}) — one command per profile at a time; wait for it to end (P86: start \`online\` only after \`moment\` has ended)`);
      process.exit(2);
    }
  } catch { /* no lock */ }
  writeFileSync(LOCK, `${process.pid}\n${args.join(' ')}`);
  process.on('exit', () => { try { if (readFileSync(LOCK, 'utf8').startsWith(`${process.pid}\n`)) unlinkSync(LOCK); } catch { /* gone */ } });
}

async function open(hash = '') {
  mkdirSync(PROFILE, { recursive: true });
  const killedAt = killedRunAt(LOCK); // 4870: before the lock is taken over
  takeProfileLock();
  const ctx = await chromium.launchPersistentContext(PROFILE, {
    headless: true,
    handleSIGINT: false,
    handleSIGTERM: false,
    handleSIGHUP: false,
    viewport: { width: 430, height: 900 },
    locale: 'de-DE',
    args: ['--use-fake-ui-for-media-stream'],
  });
  shutOnSignal(ctx);
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  await wire(page);
  await closeKilledPage(page, killedAt);
  await page.goto(`${BASE}/${hash}`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  return { ctx, page };
}

/** What every page of this script reports (B's own send lines), wired once per page. */
async function wire(page) {
  // 3522co: what B itself does about the send — each wake-up it sends (and
  // whether its rhythm held it: 'gedrosselt' / 'pausiert', a server refusal
  // '429'), and the page's send errors. The Galaxy's log shows only what came in.
  await page.exposeFunction('__serverSenderLine', (line) => { wakeLines++; say(`  [B] ${line}`); });
  await page.addInitScript(() => {
    window.addEventListener('aregoland-wakeup-sent', (e) => {
      const d = e.detail ?? {};
      window.__serverSenderLine?.(`wakeup gesendet typ=${d.kind ?? '?'} ergebnis=${d.result ?? '?'}`);
    });
  });
  page.on('console', (m) => {
    const t = m.text();
    if (/\[P2P\]|sendFile|stalled|channel_|Weckruf|wakeup/i.test(t)) say(`  [B console ${m.type()}] ${t.slice(0, 300)}`);
  });
}

/**
 * 3947: the app anew — as a person closes the tab and opens it again: the old
 * page closed, the gap of a closed page (card 0.130, CLOSED_HIDDEN_MS = 3 s in
 * src/app/lib/testmode/metrics.ts), then a new tab. A reload or a goto on the
 * standing page came back within the gap and the test mode counted it as a
 * restart — each `moment` and `setup` run raised „neustart". `hook` is laid on
 * the new tab before it loads. Answers the new page.
 */
async function reopen(page, hash = '', hook = () => {}) {
  const next = await page.context().newPage();
  await wire(next);
  hook(next);
  await page.close().catch(() => {});
  await next.waitForTimeout(3_500);
  await next.goto(`${BASE}/${hash}`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  return next;
}

/** The Testlauf screen opens over everything at start — closed by its header arrow. */
async function leaveTestlauf(page) {
  for (let i = 0; i < 3; i++) {
    const title = page.getByRole('heading', { name: 'Testlauf', exact: true });
    if (!(await title.isVisible().catch(() => false))) return;
    // 3747v: the Testlauf screen stands over another screen with a „Zurück“ of its own on the
    // same spot — the first one is covered, and its click waited out 30 s and failed, each time.
    // 4673u: `.last()` in the page is not always the cover's own: take the „Zurück“ INSIDE the
    // full-screen layer that carries the heading, and only then the page's last one.
    const cover = page.locator('.inset-visible', { has: title }).last();
    const own = cover.getByRole('button', { name: /^Zurück$/ }).first();
    if (await own.isVisible().catch(() => false)) await own.click({ timeout: 5_000 }).catch(() => {});
    else await page.getByRole('button', { name: /^Zurück$/ }).last().click({ timeout: 5_000 }).catch(() => {});
    await page.waitForTimeout(1500);
  }
}

/** The Menschen list: from wherever the page stands. */
async function toMenschen(page, ms = 120_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    await leaveTestlauf(page);
    if (await page.locator('[aria-label^="Chat mit "]').first().isVisible().catch(() => false)) return true;
    const tile = page.getByText('Menschen', { exact: true }).first();
    if (await tile.isVisible().catch(() => false)) { await tile.click().catch(() => {}); await page.waitForTimeout(1500); continue; }
    const back = page.getByRole('button', { name: /^Zurück$/ }).first();
    if (await back.isVisible().catch(() => false)) { await back.click().catch(() => {}); await page.waitForTimeout(1000); continue; }
    await page.waitForTimeout(2000);
  }
  return false;
}

/** The names of the chats on the Menschen list (from „Chat mit <name> öffnen"). */
async function chatNames(page) {
  const labels = await page.locator('[aria-label^="Chat mit "]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''));
  return labels.map((l) => l.replace(/^Chat mit /, '').replace(/ öffnen$/, ''));
}

/** The role the page holds — read until it is there (the page sets it some seconds after loading, 3522bx). */
async function heldRole(page, waitMs = 30_000) {
  const read = () => page.evaluate(() => {
    try { return localStorage.getItem('aregoland_testrolle'); } catch { return null; }
  }).catch(() => null);
  const end = Date.now() + waitMs;
  let role = await read();
  while (!role && Date.now() < end) { await page.waitForTimeout(2000); role = await read(); }
  return role;
}

/** This account's own AL-ID — B's name in the Galaxy's Menschen list (toB). */
async function ownName(page) {
  return page.evaluate(() => {
    try { return localStorage.getItem('aregoland_al_id'); } catch { return null; }
  }).catch(() => null);
}

async function openChat(page, name) {
  const row = name ? page.locator(`[aria-label="Chat mit ${name} öffnen"]`) : page.locator('[aria-label^="Chat mit "]');
  // 4673u: the test mode lays its Testlauf screen over the page some seconds after the
  // start — after toMenschen had already found the list. The row's click then waited 30 s
  // on a cover that took every pointer event („Skript-Sender (Server)" on top) and the send
  // never happened, twice. Close the cover and try again until the chat opens.
  const end = Date.now() + 90_000;
  for (;;) {
    await leaveTestlauf(page);
    try {
      await row.first().click({ timeout: 5_000 });
      break;
    } catch (e) {
      if (Date.now() > end) throw e;
      say('  the chat row is covered — closing the Testlauf screen and trying again');
      await page.waitForTimeout(2000);
    }
  }
  await page.locator('input[type="file"][multiple]').first().waitFor({ state: 'attached', timeout: 60_000 });
}

/** A JPEG of random pixels (does not compress) of about `mb` megabytes, made in the page. */
async function noiseJpeg(page, mb) {
  const b64 = await page.evaluate(async (mbIn) => {
    // 3522bz: at quality 0.92 Chromium made 2.2 MB of noise for 6 asked; at
    // quality 1 it is about 2.9 bytes a pixel. The size is measured and the
    // picture made again until it is within 10 % (three rounds at most).
    const target = mbIn * 1024 * 1024;
    let px = target / 2.9;
    let blob = null;
    for (let round = 0; round < 3; round++) {
      const w = Math.round(Math.sqrt((px * 4) / 3));
      const h = Math.round((w * 3) / 4);
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const g = c.getContext('2d');
      const img = g.createImageData(w, h);
      for (let i = 0; i < img.data.length; i += 4) {
        img.data[i] = Math.random() * 256; img.data[i + 1] = Math.random() * 256; img.data[i + 2] = Math.random() * 256; img.data[i + 3] = 255;
      }
      g.putImageData(img, 0, 0);
      blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 1));
      if (Math.abs(blob.size - target) <= target * 0.1) break;
      px = (px * target) / blob.size;
    }
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return btoa(s);
  }, mb);
  return Buffer.from(b64, 'base64');
}

/** The messages of the open chat that name `name` (image alt or a file row's text), by message. */
async function messagesNaming(page, names) {
  return page.evaluate((list) => {
    const out = [];
    const rows = Array.from(document.querySelectorAll('[data-msg-id]'));
    rows.forEach((row, idx) => {
      const texts = [
        ...Array.from(row.querySelectorAll('img[alt]')).map((i) => i.getAttribute('alt') ?? ''),
        ...Array.from(row.querySelectorAll('span, p, a')).map((e) => (e.textContent ?? '').trim()),
      ];
      for (const n of list) if (texts.some((t) => t === n || t.includes(n))) out.push({ name: n, idx, id: row.getAttribute('data-msg-id') });
    });
    return out;
  }, names);
}

/** The Kreis list: the page anew, the Testlauf screen closed, the dashboard tile. Answers the new page. */
async function toKreis(old) {
  const page = await reopen(old);
  const tile = page.locator('[data-testid="dashboard-tile-kreis"]');
  const end = Date.now() + 120_000;
  while (Date.now() < end) {
    await leaveTestlauf(page);
    if (await tile.isVisible().catch(() => false)) { await tile.click(); break; }
    // The page may stand on another screen (Menschen under the Testlauf screen): back out.
    const back = page.getByRole('button', { name: /^Zurück$/ }).first();
    if (await back.isVisible().catch(() => false)) { await back.click().catch(() => {}); await page.waitForTimeout(1000); continue; }
    await page.waitForTimeout(2000);
  }
  await page.getByRole('heading', { name: 'Kreis' }).first().waitFor({ timeout: 60_000 });
  return page;
}

const groupRow = (page, group) => page.getByRole('button', { name: new RegExp(group.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).first();

/**
 * 3892: the group <group> with the Galaxy (toA), moments switched on — made through
 * the screens as a person does („Gruppe erstellen", „Gruppe verwalten"); an
 * existing group of that name is taken as it is, with moments switched on.
 * Answers the page it ends on (toKreis opens the app anew).
 */
async function ensureMomentGroup(old, group, toA) {
  let page = await toKreis(old);
  if (!(await groupRow(page, group).isVisible({ timeout: 5_000 }).catch(() => false))) {
    await page.getByRole('button', { name: 'Gruppe erstellen' }).first().click();
    const sheet = page.getByRole('dialog', { name: 'Neue Gruppe' });
    await sheet.getByLabel('Gruppenname').fill(group);
    await sheet.getByRole('button', { name: toA }).first().click();
    const create = sheet.getByRole('button', { name: 'Gruppe anlegen' });
    if (await create.isDisabled()) return fail(page, `„Gruppe anlegen" stays off for this account (unverified?) — no group, no moment`, 2);
    await create.click();
    await sheet.waitFor({ state: 'hidden', timeout: 60_000 });
    say(`  group ${group} made with ${toA}`);
    // The app goes on into the new group — back to the list, the one way in below.
    page = await toKreis(page);
  }
  await groupRow(page, group).click();
  await page.getByRole('button', { name: new RegExp(`Gruppe ${group} verwalten|^Gruppe verwalten$`) }).first().click();
  const manage = page.getByRole('dialog', { name: 'Gruppe verwalten' });
  const sw = manage.getByRole('switch', { name: 'Momente' });
  if ((await sw.getAttribute('aria-checked')) !== 'true') { await sw.click(); say('  moments switched on'); }
  await manage.getByRole('button', { name: 'Schließen' }).first().click();
  await manage.waitFor({ state: 'hidden', timeout: 30_000 });
  return page;
}

/**
 * 3892: a real video of about `mb` megabytes, made and kept in the page (it
 * never crosses to the script — 50 MB through the debugging line would be
 * slow and big): a canvas of noise recorded with MediaRecorder (WebM/VP8,
 * which the Android WebView plays) until the size is reached. Laid into the
 * share sheet's file input as a person's pick would be.
 */
async function pickNoiseVideo(page, name, mb) {
  return page.evaluate(async ({ name, mb }) => {
    const target = mb * 1024 * 1024;
    const w = 640, h = 360;
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d');
    const img = g.createImageData(w, h);
    const mime = ['video/webm;codecs=vp8', 'video/webm'].find((x) => MediaRecorder.isTypeSupported(x));
    const rec = new MediaRecorder(c.captureStream(30), { mimeType: mime, videoBitsPerSecond: 40_000_000 });
    const parts = [];
    let size = 0;
    rec.ondataavailable = (e) => { if (e.data.size) { parts.push(e.data); size += e.data.size; } };
    rec.start(1000);
    const giveUp = performance.now() + 300_000;
    await new Promise((res) => {
      const draw = () => {
        const d = img.data;
        for (let i = 0; i < d.length; i += 4) { d[i] = Math.random() * 256; d[i + 1] = Math.random() * 256; d[i + 2] = Math.random() * 256; d[i + 3] = 255; }
        g.putImageData(img, 0, 0);
        if (size < target && performance.now() < giveUp) requestAnimationFrame(draw); else res();
      };
      draw();
    });
    await new Promise((res) => { rec.onstop = res; rec.stop(); });
    const file = new File(parts, name, { type: 'video/webm' });
    const input = Array.from(document.querySelectorAll('input[type="file"]')).find((i) => (i.getAttribute('accept') ?? '').includes('video'));
    if (!input) return { error: 'the share sheet has no file input that takes a video' };
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return { bytes: file.size };
  }, { name, mb });
}

async function stayOnline(page, stay) {
  const until = Date.now() + stay * 1000;
  while (Date.now() < until) await page.waitForTimeout(5000);
}

async function main() {
  if (!['setup', 'status', 'send', 'text', 'read', 'moment', 'online'].includes(cmd)) {
    console.log('usage: server-sender.mjs setup | status | send <file name> [--mb 6] [--stay 360] | text <words> [--stay 360] | moment <group> [--mb 50] [--stay 600] | online [--after 0] [--stay 600] | read <names> [--wait 300] [--absent <names>]');
    process.exit(2);
  }
  // 3892 (P86): the author's app is away until --after has passed.
  if (cmd === 'online') {
    const after = Number(opt('after', '0'));
    if (after > 0) { say(`  away for ${after} s — the author's app is closed`); await new Promise((r) => setTimeout(r, after * 1000)); }
  }
  const opened = await open('');
  const { ctx } = opened;
  let { page } = opened; // 3947: reopen() hands on a new tab
  try {
    if (cmd === 'setup') {
      // 3522bx: setup can run again at any time — a profile that holds the role
      // goes straight on to the contact; it never sets up a second account.
      const end = Date.now() + 15 * 60_000;
      if ((await heldRole(page, 15_000)) !== ROLE) {
        say(`setting up ${ROLE} on ${BASE} (profile ${PROFILE}) — account, role, then the Galaxy as contact (up to 15 min)`);
        // 3892q: the server's answer to taking the role — the page keeps it to itself,
        // and a role still held by an older account looked like a 15-minute timeout.
        let roleAnswer = null;
        // 3892q: the app reads the wish only at its start — the tab opened anew with it (3947).
        page = await reopen(page, `#testwelt=1&einrichten=${ROLE}`, (p) => p.on('response', async (r) => {
          if (r.request().method() === 'POST' && r.url().endsWith('/testgeraete/rolle')) {
            roleAnswer = `${r.status()} ${(await r.text().catch(() => '')).slice(0, 120)}`;
            say(`  the server on taking ${ROLE}: ${roleAnswer}`);
          }
        }));
        while (Date.now() < end && (await heldRole(page, 5_000)) !== ROLE) await page.waitForTimeout(3000);
        if ((await heldRole(page, 5_000)) !== ROLE) {
          return fail(page, roleAnswer?.includes('role_taken')
            ? `the role ${ROLE} is held by another account (an older setup) — free it with \`kz-host action app dev-testrolle freigeben ${ROLE}\` (the hidden roles are not in \`liste\`), then setup again`
            : `the role ${ROLE} was not taken (server: ${roleAnswer ?? 'never asked — the role pick did not come up'})`);
        }
      }
      say(`role ${ROLE} held; own name toB=${await ownName(page)}`);
      // 3529aa: after a rebuild of the Galaxy's account the former accounts stand here already —
      // with --to <the Galaxy's new AL-ID> setup waits for THAT contact, not for any.
      const want = opt('to', null);
      let names = [];
      while (Date.now() < end) {
        if (await toMenschen(page, 30_000)) {
          names = await chatNames(page);
          if (!want || names.includes(want)) break;
        }
        await page.waitForTimeout(5000);
      }
      if (want && !names.includes(want)) return fail(page, `${want} did not become a contact within 15 min (chats: ${names.join(', ') || 'none'}; is its test loop running?)`);
      if (!names.length) return fail(page, 'the Galaxy did not become a contact within 15 min (is its test loop running on the Galaxy?)');
      const toA = want ?? (names.length === 1 ? names[0] : null);
      say(`contact: ${names.join(', ')} — ${toA ? `toA=${toA}` : 'more than one chat: name the Galaxy with --to <AL-ID> (setup and every command)'} toB=${await ownName(page)}`);
      return;
    }
    if (!(await heldRole(page))) return fail(page, `this profile holds no role — run "setup" first`, 2);
    if (!(await toMenschen(page))) return fail(page, 'the Menschen list with a chat did not come up', 2);
    const names = await chatNames(page);
    if (cmd === 'status') {
      say(`role ${await heldRole(page)}; own name toB=${await ownName(page)}; chats: ${names.join(', ') || '(none)'}`
        + (names.length > 1 ? ' — more than one: name the Galaxy\'s AL-ID with --to <AL-ID> on every command' : ` (toA=${names[0] ?? '?'})`));
      return;
    }
    // 3529aa: every rebuild of A's account leaves the former one as
    // a contact here, and the list sorts a new contact without messages BELOW
    // an old one. The first row was then a former account: P137's text
    // went there, so A never got a wake for it. With more than one chat the
    // target is named, never guessed.
    const to = opt('to', null) ?? (names.length === 1 ? names[0] : null);
    if (!to) return fail(page, `this account has ${names.length} chats (${names.join(', ')}) — name the Galaxy's AL-ID with --to <AL-ID> (A's Profil, or: kz-host action app dev-testrolle liste)`, 2);
    if (!names.includes(to)) return fail(page, `no chat with ${to} here (chats: ${names.join(', ') || 'none'}) — pair it with "setup" first`, 2);
    if (cmd === 'send') {
      const file = args[1];
      if (!file || file.startsWith('--')) return fail(page, 'send wants a file name, e.g. kz98a123456.jpg', 2);
      const mb = Number(opt('mb', '6'));
      const stay = Number(opt('stay', '360'));
      await openChat(page, to);
      const buffer = await noiseJpeg(page, mb);
      const sent = Date.now();
      await page.locator('input[type="file"][multiple]').first().setInputFiles({ name: file, mimeType: 'image/jpeg', buffer });
      say(`sent=${sent}`);
      say(`  ${file} (${(buffer.length / 1048576).toFixed(1)} MB) handed to the chat with ${to}; staying online ${stay} s so the Galaxy can fetch it`);
      const until = Date.now() + stay * 1000;
      while (Date.now() < until) await page.waitForTimeout(5000);
      // 3522ct: no wake line is an answer too — B reached A over a line that stood.
      say(wakeLines ? `  [B] ${wakeLines} wake-up line(s) above` : '  [B] sent no wake-up — it reached the Galaxy over a line that stood (the app was not ended)');
      say('done');
      return;
    }
    if (cmd === 'text') {
      const words = args[1];
      if (!words || words.startsWith('--')) return fail(page, 'text wants the words, e.g. kz137a123456', 2);
      const stay = Number(opt('stay', '360'));
      await openChat(page, to);
      const box = page.getByPlaceholder('Nachricht…').first();
      await box.fill(words);
      const sent = Date.now();
      await page.getByRole('button', { name: 'Senden', exact: true }).first().click();
      say(`sent=${sent}`);
      say(`  „${words}" sent in the chat with ${to}; staying online ${stay} s`);
      await stayOnline(page, stay);
      say(wakeLines ? `  [B] ${wakeLines} wake-up line(s) above` : '  [B] sent no wake-up — it reached the device over a line that stood (the app was not ended)');
      say('done');
      return;
    }
    if (cmd === 'online') {
      const stay = Number(opt('stay', '600'));
      say(`  online (the author's app is back) — staying ${stay} s so the asked video can be fetched`);
      await stayOnline(page, stay);
      say('done');
      return;
    }
    if (cmd === 'moment') {
      const group = args[1];
      if (!group || group.startsWith('--')) return fail(page, 'moment wants a group name, e.g. Video3892', 2);
      const mb = Number(opt('mb', '50'));
      const stay = Number(opt('stay', '600'));
      page = await ensureMomentGroup(page, group, to);
      await page.getByRole('button', { name: 'Moment teilen' }).first().click();
      // 5358: „Moment teilen" opens the page „Neuer Moment" (no sheet any more).
      const sheet = page.locator('[data-moment-page]');
      await sheet.waitFor({ timeout: 30_000 });
      const file = `kz3892-${Date.now().toString(36)}.webm`;
      say(`  recording ${file} (about ${mb} MB) in the page …`);
      const picked = await pickNoiseVideo(page, file, mb);
      if (picked.error) return fail(page, picked.error);
      await sheet.getByLabel('Gewähltes Video').first().waitFor({ timeout: 120_000 });
      await sheet.getByRole('button', { name: 'Teilen', exact: true }).click();
      await sheet.waitFor({ state: 'hidden', timeout: 300_000 });
      const sent = Date.now();
      say(`sent=${sent}`);
      say(`  ${file} (${(picked.bytes / 1048576).toFixed(1)} MB) shared as a moment in ${group} with ${to}; staying online ${stay} s`);
      await stayOnline(page, stay);
      say(wakeLines ? `  [B] ${wakeLines} wake-up line(s) above` : '  [B] sent no wake-up');
      say('done — the author\'s app is closed now');
      return;
    }
    if (cmd === 'read') {
      const want = (args[1] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      if (!want.length || args[1].startsWith('--')) return fail(page, 'read wants the names, e.g. kz99a1.jpg,kz99b1.jpg', 2);
      const absent = (opt('absent', '') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      const waitS = Number(opt('wait', '300'));
      await openChat(page, to);
      const end = Date.now() + waitS * 1000;
      let hits = [];
      while (Date.now() < end) {
        hits = await messagesNaming(page, want);
        if (want.every((n) => hits.some((h) => h.name === n))) break;
        await page.waitForTimeout(3000);
      }
      const byMsg = new Map();
      for (const h of hits) if (!byMsg.has(`${h.name}|${h.id}`)) byMsg.set(`${h.name}|${h.id}`, h);
      const seen = [...byMsg.values()].sort((a, b) => a.idx - b.idx);
      say(`top to bottom: ${seen.map((h) => h.name).join(', ') || '(none)'}`);
      const bad = want.map((n) => [n, seen.filter((h) => h.name === n).length]).filter(([, c]) => c !== 1);
      if (bad.length) return fail(page, `not each once: ${bad.map(([n, c]) => `${n} ${c} times`).join(', ')}`);
      const order = seen.map((h) => h.name).join(',');
      if (order !== want.join(',')) return fail(page, `order ${order}, wanted ${want.join(',')}`);
      say(`each once, in order: ${want.join(', ')}`);
      // none of them in any other chat of this account
      const others = names.filter((n) => n !== to);
      for (const other of others) {
        await toMenschen(page);
        await openChat(page, other);
        const there = await messagesNaming(page, [...want, ...absent]);
        if (there.length) return fail(page, `shows in the chat with ${other}: ${[...new Set(there.map((h) => h.name))].join(', ')}`);
      }
      if (absent.length) {
        await toMenschen(page);
        await openChat(page, to);
        const there = await messagesNaming(page, absent);
        if (there.length) return fail(page, `shows here although it should not: ${[...new Set(there.map((h) => h.name))].join(', ')}`);
      }
      say(`none of them in another chat (${others.length} other chat(s) on this side)`);
      return;
    }
  } finally {
    await shut(page);
    await ctx.close().catch(() => {});
  }
}

main().catch((err) => { if (stopping) return waitForStop(); say(`FAILED: ${err?.message ?? err}`); process.exit(2); });
