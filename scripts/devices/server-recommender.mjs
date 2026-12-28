#!/usr/bin/env node
// The server recommender — R of the P104 device check (card 4.36, 3202cq, CEO).
//
// P104: A, an adult with a keystore account on an Android phone (the Galaxy's
// test app, role `android-erwachsen`), sends B a contact request by the
// recommendation route — R, a contact of both, recommends B to A, and A taps
// „Anfragen" on that recommendation. R is this: a headless Chromium on the CC
// server under Playwright, on dev, in the hidden test role `skript-empfehler`.
// That role is the partner of `android-erwachsen` only
// (signaling-server/testgeraete.js, src/app/lib/testmode/script-roles.ts), so
// its page's contacts scenario makes A its contact by itself; it is only online
// while this script runs. B is NOT a role: a fresh browser account the tester
// makes for each run (two role accounts are never strangers to each other —
// the stranger rule P104 relies on would be skipped).
//
//   node scripts/devices/server-recommender.mjs setup [--to <A's AL-ID>]
//       first time (or after an A rebuild, then with --to): a new test account
//       in the role, waits (up to 15 min) until A is its contact; prints A's
//       name (= toA) and its own (= R's name at A and at B).
//   node scripts/devices/server-recommender.mjs status
//       role, own name, contacts.
//   node scripts/devices/server-recommender.mjs name <first name>
//       3202dc: R's profile name (Menü › Profil › „Vorname" › „Speichern") — a
//       person without one shows as „Unbekannt" beside its AL-ID (P16).
//   node scripts/devices/server-recommender.mjs pair <B's short code> [--wait 300]
//       redeems B's six-letter code („Kurzcode zum Durchsagen" on B's QR-Code
//       screen): B becomes R's contact and R B's. Prints B's name (= toB).
//   node scripts/devices/server-recommender.mjs recommend <B's name> --to <A's name or AL-ID> [--stay 600]
//       recommends B to A („Kontakt teilen" on B's card, „<B> an <A>
//       empfehlen"); prints `sent=<epoch ms>` the moment it is confirmed, then
//       stays online --stay seconds (the recommendation goes out live only; an
//       A that is away gets it from R's outbox when both are there). --dry: walk
//       to the share list and check the button stands, send nothing.
//
// Options for every command: --profile <dir> (default ~/skript-empfehler-profile,
// the account's keys live there — keep it), --base <url> (default dev),
// --shots <dir> (screenshots on red, default ./server-recommender-shots).
// Dev only: the role and the test mode exist only there.

// document, localStorage, window: read inside page.evaluate, in the browser (browser globals for this file: eslint.config.js).
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterClose, closeKilledPage, killedRunAt } from './killed-run.mjs';

const ROLE = 'skript-empfehler';
const args = process.argv.slice(2);
const cmd = args[0];
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : def;
};
const BASE = opt('base', 'https://dev.aregoland.eu').replace(/\/$/, '');
const PROFILE = opt('profile', join(homedir(), 'skript-empfehler-profile'));
const SHOTS = opt('shots', 'server-recommender-shots');

const say = (line) => console.log(`${new Date().toLocaleTimeString('de-DE')} ${line}`);

/** Close the page before the browser, so it goes hidden as a closed tab does (3769, card 0.130). */
const shut = async (page) => {
  if (!page) return;
  await page.close().catch(() => {});
  await page.context().close().catch(() => {});
  await afterClose();
};

let stopping = null;
const shutOnSignal = (ctx) => {
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(sig, async () => {
      if (stopping) return;
      say(`stopped by ${sig} — closing the page first`);
      stopping = (async () => {
        for (const p of ctx.pages()) await p.close().catch(() => {});
        await ctx.close().catch(() => {});
        await afterClose();
      })();
      await stopping;
      process.exit(sig === 'SIGINT' ? 130 : 143);
    });
  }
};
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

/** One command per profile at a time (3892v, as server-sender). */
const LOCK = join(PROFILE, '.server-recommender.lock');
function takeProfileLock() {
  try {
    const [pid, what] = readFileSync(LOCK, 'utf8').split('\n');
    let alive = false;
    try { process.kill(Number(pid), 0); alive = true; } catch { /* gone */ }
    if (alive && Number(pid) !== process.pid) {
      say(`FAILED: the profile ${PROFILE} is in use by another server-recommender command (pid ${pid}: ${what}) — one command per profile at a time`);
      process.exit(2);
    }
  } catch { /* no lock */ }
  writeFileSync(LOCK, `${process.pid}\n${args.join(' ')}`);
  process.on('exit', () => { try { if (readFileSync(LOCK, 'utf8').startsWith(`${process.pid}\n`)) unlinkSync(LOCK); } catch { /* gone */ } });
}

async function open(hash = '') {
  mkdirSync(PROFILE, { recursive: true });
  const killedAt = killedRunAt(LOCK);
  takeProfileLock();
  const ctx = await chromium.launchPersistentContext(PROFILE, {
    headless: true,
    handleSIGINT: false,
    handleSIGTERM: false,
    handleSIGHUP: false,
    viewport: { width: 430, height: 900 },
    locale: 'de-DE',
  });
  shutOnSignal(ctx);
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  wire(page);
  await closeKilledPage(page, killedAt);
  await page.goto(`${BASE}/${hash}`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  return { ctx, page };
}

/** R's own lines about the recommendation's way out (the page's console). */
function wire(page) {
  page.on('console', (m) => {
    const t = m.text();
    if (/contact[-_ ]?share|contact-outbox|Empfehl|wakeup/i.test(t)) say(`  [R console ${m.type()}] ${t.slice(0, 300)}`);
  });
}

/** The app anew, as a closed and reopened tab (3947): the old page closed, the 3.5 s gap, a new tab. */
async function reopen(page, hash = '', hook = () => {}) {
  const next = await page.context().newPage();
  wire(next);
  hook(next);
  await page.close().catch(() => {});
  await next.waitForTimeout(3_500);
  await next.goto(`${BASE}/${hash}`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  return next;
}

/** The Testlauf screen opens over everything at start — closed by its own „Zurück" (4673u). */
async function leaveTestlauf(page) {
  for (let i = 0; i < 3; i++) {
    const title = page.getByRole('heading', { name: 'Testlauf', exact: true });
    if (!(await title.isVisible().catch(() => false))) return;
    const cover = page.locator('.inset-visible', { has: title }).last();
    const own = cover.getByRole('button', { name: /^Zurück$/ }).first();
    if (await own.isVisible().catch(() => false)) await own.click({ timeout: 5_000 }).catch(() => {});
    else await page.getByRole('button', { name: /^Zurück$/ }).last().click({ timeout: 5_000 }).catch(() => {});
    await page.waitForTimeout(1500);
  }
}

/** The Menschen screen, from wherever the page stands. `withChat`: until a chat row stands. */
async function toMenschen(page, ms = 120_000, withChat = true) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    await leaveTestlauf(page);
    if (withChat && await page.locator('[aria-label^="Chat mit "]').first().isVisible().catch(() => false)) return true;
    if (!withChat && await page.getByRole('heading', { name: 'Menschen' }).first().isVisible().catch(() => false)) return true;
    const tile = page.getByText('Menschen', { exact: true }).first();
    if (await tile.isVisible().catch(() => false)) { await tile.click().catch(() => {}); await page.waitForTimeout(1500); continue; }
    const back = page.getByRole('button', { name: /^Zurück$/ }).first();
    if (await back.isVisible().catch(() => false)) { await back.click().catch(() => {}); await page.waitForTimeout(1000); continue; }
    await page.waitForTimeout(2000);
  }
  return false;
}

/** The names on the Menschen list (from „Chat mit <name> öffnen"). */
async function chatNames(page) {
  const labels = await page.locator('[aria-label^="Chat mit "]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''));
  return labels.map((l) => l.replace(/^Chat mit /, '').replace(/ öffnen$/, ''));
}

/** The role the page holds — read until it is there (the page sets it some seconds after loading). */
async function heldRole(page, waitMs = 30_000) {
  const read = () => page.evaluate(() => {
    try { return localStorage.getItem('aregoland_testrolle'); } catch { return null; }
  }).catch(() => null);
  const end = Date.now() + waitMs;
  let role = await read();
  while (!role && Date.now() < end) { await page.waitForTimeout(2000); role = await read(); }
  return role;
}

/** This account's own AL-ID — R's name at A and at B. */
async function ownName(page) {
  return page.evaluate(() => {
    try { return localStorage.getItem('aregoland_al_id'); } catch { return null; }
  }).catch(() => null);
}

/** The contact card of `name`: its chat, then the head's „Kontakt-Details öffnen". */
async function openCard(page, name) {
  const row = page.locator(`[aria-label="Chat mit ${name} öffnen"]`).first();
  const end = Date.now() + 90_000;
  for (;;) {
    await leaveTestlauf(page);
    try { await row.click({ timeout: 5_000 }); break; } catch (e) {
      if (Date.now() > end) throw e;
      await page.waitForTimeout(2000);
    }
  }
  await page.getByRole('button', { name: /^Kontakt-Details öffnen/ }).first().click({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Kontakt teilen' }).first().waitFor({ timeout: 60_000 });
}

/**
 * 3202dz: A's list name for its AL-ID. Neither the list nor a contact's card
 * shows a contact's AL-ID, and the page's store is sealed. R's contacts are A
 * (its one role partner, named by 3202-name-a.txt) and the B accounts of past
 * runs - AL-ID-shaped (unnamed) or „Prüf-…" (kz-browser). So the one contact
 * that is neither, and not this run's B, is A; anything else is no answer.
 */
function nameOfA(names, b) {
  const named = names.filter((n) => n !== b && !/^AL-/.test(n) && !/^Prüf-/.test(n));
  return named.length === 1 ? named[0] : null;
}

async function main() {
  if (!['setup', 'status', 'name', 'pair', 'recommend'].includes(cmd)) {
    console.log('usage: server-recommender.mjs setup [--to <A>] | status | name <first name> | pair <B\'s short code> [--wait 300] | recommend <B> --to <A> [--stay 600] [--dry]');
    process.exit(2);
  }
  const opened = await open('');
  const { ctx } = opened;
  let { page } = opened;
  try {
    if (cmd === 'setup') {
      const end = Date.now() + 15 * 60_000;
      if ((await heldRole(page, 15_000)) !== ROLE) {
        say(`setting up ${ROLE} on ${BASE} (profile ${PROFILE}) — account, role, then A as contact (up to 15 min)`);
        let roleAnswer = null;
        page = await reopen(page, `#testwelt=1&einrichten=${ROLE}`, (p) => p.on('response', async (r) => {
          if (r.request().method() === 'POST' && r.url().endsWith('/testgeraete/rolle')) {
            roleAnswer = `${r.status()} ${(await r.text().catch(() => '')).slice(0, 120)}`;
            say(`  the server on taking ${ROLE}: ${roleAnswer}`);
          }
        }));
        while (Date.now() < end && (await heldRole(page, 5_000)) !== ROLE) await page.waitForTimeout(3000);
        if ((await heldRole(page, 5_000)) !== ROLE) {
          return fail(page, roleAnswer?.includes('role_taken')
            ? `the role ${ROLE} is held by another account (an older setup) — free it with \`kz-host action app dev-testrolle freigeben ${ROLE}\`, then setup again`
            : `the role ${ROLE} was not taken (server: ${roleAnswer ?? 'never asked — the role pick did not come up'})`);
        }
      }
      say(`role ${ROLE} held; own name ${await ownName(page)}`);
      const want = opt('to', null);
      let names = [];
      while (Date.now() < end) {
        if (await toMenschen(page, 30_000)) {
          names = await chatNames(page);
          if (!want || names.includes(want)) break;
        }
        await page.waitForTimeout(5000);
      }
      if (want && !names.includes(want)) return fail(page, `${want} did not become a contact within 15 min (contacts: ${names.join(', ') || 'none'}; is the Galaxy's test loop running as android-erwachsen?)`);
      if (!names.length) return fail(page, 'A did not become a contact within 15 min (is the Galaxy\'s test loop running as android-erwachsen?)');
      say(`contacts: ${names.join(', ')} — ${want ? `toA=${want}` : names.length === 1 ? `toA=${names[0]}` : 'more than one: name A with --to <AL-ID>'}; R=${await ownName(page)}`);
      return;
    }
    if ((await heldRole(page)) !== ROLE) return fail(page, `this profile holds no ${ROLE} role — run "setup" first`, 2);
    if (cmd === 'status') {
      await toMenschen(page, 60_000);
      say(`role ${ROLE}; own name R=${await ownName(page)}; contacts: ${(await chatNames(page)).join(', ') || '(none)'}`);
      return;
    }
    if (cmd === 'name') {
      const first = args.slice(1).filter((a) => !a.startsWith('--')).join(' ').trim();
      if (!first) return fail(page, 'name wants the first name, e.g. Empfehler R', 2);
      await toMenschen(page, 60_000, false);
      await page.getByRole('button', { name: 'Menü' }).first().click({ timeout: 30_000 });
      await page.getByRole('menuitem', { name: 'Profil' }).first().click({ timeout: 30_000 });
      await page.getByRole('textbox', { name: 'Vorname' }).first().fill(first, { timeout: 30_000 });
      await page.getByRole('button', { name: 'Speichern' }).first().click({ timeout: 30_000 });
      await page.waitForTimeout(3000);
      say(`profile name „${first}" saved (R=${await ownName(page)})`);
      return;
    }
    if (cmd === 'pair') {
      const code = String(args[1] ?? '').trim().toUpperCase();
      if (!/^[A-Z0-9]{6}$/.test(code)) return fail(page, 'pair wants B\'s six-letter short code, e.g. HNMD6A', 2);
      const waitS = Number(opt('wait', '300'));
      if (!(await toMenschen(page, 120_000, false))) return fail(page, 'the Menschen screen did not come up', 2);
      const before = new Set(await chatNames(page));
      // The way kz-browser's `pair` walks (4936n, 5812bw, 5181): Menü › Einstellungen ›
      // Menschen › Kontakte › „Kontakt hinzufügen", „+ Kontakt" opened when shut, the code field.
      await page.getByRole('button', { name: 'Menü' }).first().click({ timeout: 30_000 });
      await page.getByRole('menuitem', { name: 'Einstellungen' }).first().click({ timeout: 30_000 });
      await page.getByRole('button', { name: 'Menschen', exact: true }).first().click({ timeout: 30_000 });
      await page.waitForTimeout(900);
      await page.getByRole('button', { name: 'Kontakte', exact: true }).first().click({ timeout: 30_000 });
      await page.waitForTimeout(900);
      await page.getByRole('button', { name: 'Kontakt hinzufügen' }).first().click({ timeout: 30_000 });
      const plus = page.getByRole('button', { name: '+ Kontakt', exact: true });
      if (await plus.getAttribute('aria-expanded', { timeout: 15_000 }).catch(() => null) === 'false') await plus.click({ timeout: 15_000 });
      await page.getByRole('textbox').first().fill(code);
      await page.getByRole('button', { name: 'Kontakt hinzufügen' }).last().click({ timeout: 30_000 });
      const added = page.getByText('In deinen Kontakten gespeichert').first();
      const refused = page.getByText(/Dieser Code ist abgelaufen\.|Dieser Code wurde bereits verwendet\.|Code nicht gefunden oder bereits abgelaufen\./).first();
      const end = Date.now() + 60_000;
      while (Date.now() < end) {
        if (await added.isVisible().catch(() => false)) break;
        if (await refused.isVisible().catch(() => false)) return fail(page, `the code was refused: „${await refused.textContent()}"`);
        await page.waitForTimeout(1000);
      }
      if (!(await added.isVisible().catch(() => false))) return fail(page, 'no „In deinen Kontakten gespeichert" within 60 s');
      say(`  code ${code} redeemed`);
      // B's row comes once the pairing stands on this side.
      const until = Date.now() + waitS * 1000;
      let fresh = [];
      while (Date.now() < until) {
        page = await reopen(page);
        if (await toMenschen(page, 60_000)) {
          fresh = (await chatNames(page)).filter((n) => !before.has(n));
          if (fresh.length) break;
        }
        await page.waitForTimeout(5000);
      }
      if (fresh.length !== 1) return fail(page, fresh.length ? `more than one new contact: ${fresh.join(', ')}` : `B's row did not come within ${waitS} s`);
      say(`B is a contact: toB=${fresh[0]} (R=${await ownName(page)})`);
      return;
    }
    if (cmd === 'recommend') {
      const b = args[1];
      let a = opt('to', null);
      if (!b || b.startsWith('--') || !a) return fail(page, 'recommend wants B\'s name and --to <A\'s name>', 2);
      const stay = Number(opt('stay', '600'));
      if (!(await toMenschen(page, 120_000))) return fail(page, 'the Menschen list did not come up', 2);
      const names = await chatNames(page);
      // 3202dz: --to takes A's AL-ID too - after `3202-name-a.txt` the list
      // shows A by its name („Android A"); see nameOfA.
      if (a && !names.includes(a) && /^AL-/.test(a)) {
        const byId = nameOfA(names, b);
        if (!byId) return fail(page, `${a} is no list name here and A is not one named contact (contacts: ${names.join(', ') || 'none'}) - give A's list name with --to`, 2);
        say(`  ${a} taken as A, „${byId}" here (R's one named contact)`);
        a = byId;
      }
      for (const n of [a, b]) if (!names.includes(n)) return fail(page, `${n} is no contact here (contacts: ${names.join(', ') || 'none'})`, 2);
      await openCard(page, b);
      await page.getByRole('button', { name: 'Kontakt teilen' }).first().click();
      const target = page.getByRole('button', { name: `${b} an ${a} empfehlen` }).first();
      await target.waitFor({ timeout: 30_000 }).catch(() => {});
      if (!(await target.isVisible().catch(() => false))) return fail(page, `no „${b} an ${a} empfehlen" in the share list — is ${a} a contact here?`);
      if (args.includes('--dry')) { say(`dry: „${b} an ${a} empfehlen" stands — nothing sent`); return; }
      await target.click({ timeout: 30_000 });
      const done = page.getByText(`${b} an ${a} empfohlen`).first();
      const error = page.getByText('Das Empfehlen hat nicht geklappt. Bitte gleich nochmal versuchen.').first();
      const end = Date.now() + 60_000;
      while (Date.now() < end) {
        if (await done.isVisible().catch(() => false)) break;
        if (await error.isVisible().catch(() => false)) return fail(page, 'the app said „Das Empfehlen hat nicht geklappt."');
        await page.waitForTimeout(500);
      }
      if (!(await done.isVisible().catch(() => false))) return fail(page, `no „${b} an ${a} empfohlen" within 60 s`);
      say(`sent=${Date.now()}`);
      say(`  ${b} recommended to ${a}; staying online ${stay} s`);
      const until = Date.now() + stay * 1000;
      while (Date.now() < until) await page.waitForTimeout(5000);
      say('done');
      return;
    }
  } finally {
    await shut(page);
    await ctx.close().catch(() => {});
  }
}

main().catch((err) => { if (stopping) return waitForStop(); say(`FAILED: ${err?.message ?? err}`); process.exit(2); });
