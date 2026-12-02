#!/usr/bin/env node
// The server child — Prüf-K of card 2 P152 (3964h, CEO 3824ag d).
//
// P152 needs a child below 12 linked to elternteil (the iPhone) as its
// guardian. kind and kind2 are shared partner roles every round talks to, and
// the laptop runs no emulators any more — so the child is this: a headless
// Chromium on the CC server under Playwright, on dev, in the hidden test role
// `skript-kind`. Like `skript-sender` (server-sender.mjs) the role is the last
// partner of one role only — `elternteil` — (signaling-server/testgeraete.js,
// src/app/lib/testmode/script-roles.ts); its page runs no test round but the
// contacts scenario, and its partner halves while this script holds it.
//
//   node scripts/devices/server-child.mjs setup
//       first time: a new test account in the role at „Ab 6" (a level-0
//       account may ask nobody for contact, 441i; from 12 no guardian holds
//       it any more), waits (up to 15 min) until elternteil is its contact.
//       Then family.child-setup on elternteil links it, with `hold` running.
//   node scripts/devices/server-child.mjs status
//       role, level, the guardian link as the Familie screen shows it, and
//       whether its guardian blocked „Fragen im Anruf hochstimmen" (P152).
//       Beside a running `hold` the hold page answers it (3964aa) — without
//       leaving the call, so without the Familie screen's link line.
//   node scripts/devices/server-child.mjs link <AG1k:…>
//       elternteil's stamped child code into the child's „Kein QR? Code
//       eingeben" (the scan without a camera) and „Verknüpfen" — the signed
//       link request (`requestGuardianLink`); stays online 2 min so it goes out.
//       Only by hand: under `hold` the page links itself on elternteil's code
//       (family.child-setup), and a red of that run names the code for this.
//   node scripts/devices/server-child.mjs hold [--stay 900]
//       the page online for --stay seconds: its partner halves answer
//       elternteil's scenarios (house.call-questions: join the house, join the
//       call on the house screen). `shot` asks this page for its screenshots.
//   node scripts/devices/server-child.mjs shot <name> [--fragen]
//       a screenshot of the page into --shots/<name>.png — of the running
//       `hold` page when one runs (it takes it within seconds), else of a
//       page opened for it. --fragen opens the house call's „Fragen" sheet
//       first (P152's view of the child).
//   node scripts/devices/server-child.mjs ask "<text>"
//       beside a running `hold`: the child asks <text> in the house call's
//       „Fragen" sheet („Frage senden"), as Prüf-K does in P152.
//
// Options for every command: --profile <dir> (default ~/skript-kind-profile,
// the account's keys live there — keep it), --base <url> (default dev),
// --shots <dir> (default ./server-child-shots). Dev only.

/* global document, localStorage, window -- read inside page.evaluate, in the browser */
import { chromium } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CHILD_ROLE as ROLE, parseChildArgs } from './server-child-args.mjs';
import { closeKilledPage, killedRunAt } from './killed-run.mjs';

const a = parseChildArgs(process.argv.slice(2));
if (a.error) { console.log(a.error); process.exit(2); }
const SHOTS = resolve(a.shots);
const LOCK = join(a.profile, '.server-child.lock');
/** `shot`/`ask` while `hold` runs: the request it leaves (JSON) and the hold page answers. */
const SHOT_REQUEST = join(a.profile, '.server-child.shot');

const say = (line) => console.log(`${new Date().toLocaleTimeString('de-DE')} ${line}`);
const shut = async (page) => {
  if (!page) return;
  await page.close().catch(() => {});
  await page.context().close().catch(() => {});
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

/** The pid holding the profile, or null (a lock whose process is gone does not count). */
function lockHolder() {
  try {
    const [pid, what] = readFileSync(LOCK, 'utf8').split('\n');
    process.kill(Number(pid), 0);
    return Number(pid) === process.pid ? null : { pid, what };
  } catch { return null; }
}

/** One command per profile at a time — Chromium cannot open a profile twice (as 3892v). */
function takeProfileLock() {
  const held = lockHolder();
  if (held) {
    say(`FAILED: the profile ${a.profile} is in use by another server-child command (pid ${held.pid}: ${held.what}) — wait for it to end`);
    process.exit(2);
  }
  writeFileSync(LOCK, `${process.pid}\n${process.argv.slice(2).join(' ')}`);
  process.on('exit', () => { try { if (readFileSync(LOCK, 'utf8').startsWith(`${process.pid}\n`)) unlinkSync(LOCK); } catch { /* gone */ } });
}

async function open(hash = '') {
  mkdirSync(a.profile, { recursive: true });
  const killedAt = killedRunAt(LOCK); // 4870: before the lock is taken over
  takeProfileLock();
  const ctx = await chromium.launchPersistentContext(a.profile, {
    headless: true,
    handleSIGINT: false,
    handleSIGTERM: false,
    handleSIGHUP: false,
    viewport: { width: 430, height: 900 },
    locale: 'de-DE',
    // The house call asks for the microphone: a fake one, granted.
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
    permissions: ['microphone'],
  });
  shutOnSignal(ctx);
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  await closeKilledPage(page, killedAt);
  await page.goto(`${a.base}/${hash}`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  return page;
}

/**
 * 3964q/t: what the child's partner half does (house-partner.ts `houseNote`) —
 * read from the page's list, not its console (the production build drops the
 * console), and printed as it comes. Answers how many lines were seen.
 */
async function printNotes(page, seen) {
  const n = await page.evaluate(() => {
    const x = window.__aregolandHouseNotes;
    return x ? { count: x.count, lines: x.lines.slice() } : { count: 0, lines: [] };
  }).catch(() => ({ count: seen, lines: [] }));
  // A count below the seen one: the page started anew. The list keeps only the newest 50.
  const fresh = n.count < seen ? n.count : n.count - seen;
  for (const line of n.lines.slice(Math.max(0, n.lines.length - fresh))) say(`  [Kind] ${String(line).slice(0, 400)}`);
  return n.count;
}

/** 3964q: the newest test texts in this page's chats (`aregoland_msg_<room>`), oldest first. */
async function testTexts(page, n = 8) {
  return page.evaluate((max) => {
    const out = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith('aregoland_msg_')) continue;
      try {
        for (const m of JSON.parse(localStorage.getItem(k) ?? '[]')) {
          if (typeof m?.text === 'string' && m.text.startsWith('[Testlauf')) out.push({ at: Number(m.at ?? Date.parse(m.timestamp ?? '') ?? 0) || 0, who: m.sender === 'me' ? 'Kind' : 'elternteil', text: m.text.slice(0, 90) });
        }
      } catch { /* not a list */ }
    }
    return out.sort((x, y) => x.at - y.at).slice(-max);
  }, n).catch(() => []);
}

/** The app anew in a new tab, after the gap of a closed page (as server-sender.mjs `reopen`, 3947). */
async function reopen(page, hash, hook = () => {}) {
  const next = await page.context().newPage();
  hook(next);
  await page.close().catch(() => {});
  await next.waitForTimeout(3_500);
  await next.goto(`${a.base}/${hash}`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  return next;
}

async function leaveTestlauf(page) {
  for (let i = 0; i < 3; i++) {
    if (!(await page.getByRole('heading', { name: 'Testlauf', exact: true }).isVisible().catch(() => false))) return;
    // 3747v: the Testlauf screen stands over another screen with a „Zurück“ of its own on the
    // same spot — the first one is covered, and its click waited out 30 s and failed, each time.
    await page.getByRole('button', { name: /^Zurück$/ }).last().click({ timeout: 5_000 }).catch(() => {});
    await page.waitForTimeout(1500);
  }
}

/**
 * 5713s: whether elternteil is a contact, as the page's own test loop judges it —
 * its `connection.contacts` rows through the result door. A chat with elternteil
 * is no proof (elternteil's test texts open one from a non-contact), nor is a
 * stored status (it outlived the list entry): setup answered „contact" while the
 * scenario said „kein Kontakt mit elternteil", and family.child-setup waited on
 * a page that never read elternteil's code. Answers `{ ok, error }` of the newest row.
 */
function watchContactsVerdict(ctx) {
  const seen = { ok: null, error: null };
  ctx.on('request', (r) => {
    if (r.method() !== 'POST' || !r.url().endsWith('/testgeraete/ergebnis')) return;
    try {
      const row = JSON.parse(r.postData() ?? '{}');
      if (row.scenario !== 'connection.contacts') return;
      seen.ok = row.ok === true;
      seen.error = row.ok === true ? null : String(row.error ?? 'red');
    } catch { /* not a row */ }
  });
  return seen;
}

/** 5713s: what to do when elternteil never answers this child's request. */
const ONE_SIDED = 'elternteil still holds an older contact of this child and drops its new request (a one-sided pair): '
  + 'free the role (`kz-host action app dev-testrolle freigeben skript-kind`) and run setup with a fresh --profile';

async function heldRole(page, waitMs = 30_000) {
  const read = () => page.evaluate(() => { try { return localStorage.getItem('aregoland_testrolle'); } catch { return null; } }).catch(() => null);
  const end = Date.now() + waitMs;
  let role = await read();
  while (!role && Date.now() < end) { await page.waitForTimeout(2000); role = await read(); }
  return role;
}

/** The page's first visible words, one line (the setup's trail). */
async function screenLine(page) {
  const text = await page.evaluate(() => document.body?.innerText ?? '').catch(() => '');
  return text.replace(/\s+/g, ' ').trim().slice(0, 120);
}

async function level(page) {
  return page.evaluate(() => {
    try { const f = JSON.parse(localStorage.getItem('aregoland_fsk') ?? 'null'); return typeof f?.level === 'number' ? f.level : null; } catch { return null; }
  }).catch(() => null);
}

/** The Familie screen — the event the app's own toasts open it with. */
async function toFamily(page) {
  await leaveTestlauf(page);
  await page.evaluate(() => window.dispatchEvent(new Event('aregoland-open-family')));
  await page.getByText('QR-Code scannen').or(page.getByText(/^Verknüpft mit /)).or(page.getByText(/Deine Bitte ist unterwegs|Bitte ist unterwegs/))
    .first().waitFor({ timeout: 60_000 });
}

/** What the Familie screen says about the guardian link. */
async function linkState(page) {
  if (await page.getByText(/^Verknüpft mit /).first().isVisible().catch(() => false)) return (await page.getByText(/^Verknüpft mit /).first().textContent())?.trim() ?? 'verknüpft';
  if (await page.getByText(/unterwegs/).first().isVisible().catch(() => false)) return 'Bitte unterwegs — wartet auf die Bestätigung des Verwalters';
  return 'kein Verwalter verknüpft';
}

/** The house call's „Fragen" sheet, opened when it is not (3964j). False when the call shows no such button. */
async function openQuestions(page) {
  const sheet = page.getByRole('dialog', { name: 'Fragen' });
  if (await sheet.isVisible().catch(() => false)) return true;
  const button = page.getByRole('button', { name: /^Fragen/ }).first();
  if (!(await button.isVisible().catch(() => false))) return false;
  await button.click();
  await sheet.waitFor({ timeout: 10_000 }).catch(() => {});
  return sheet.isVisible().catch(() => false);
}

/** The status lines that need no screen (3964aa: the hold page answers them from the call). */
async function statusLines(page) {
  const votes = await page.evaluate(() => { try { return localStorage.getItem('aregoland_child_call_votes'); } catch { return null; } }).catch(() => null);
  const lines = [`role ${ROLE}; level ${await level(page) ?? '?'}; „Fragen im Anruf hochstimmen": ${votes === 'false' ? 'vom Verwalter aus' : 'an'}`];
  const texts = await testTexts(page);
  lines.push(texts.length ? 'newest test texts in the chats:' : 'no test texts in the chats');
  for (const t of texts) lines.push(`  ${t.at ? new Date(t.at).toLocaleTimeString('de-DE') : '?'} ${t.who}: ${t.text}`);
  return lines;
}

/** What the hold page does for a request: `{ file, fragen, ask, status }`. Answers a line for the asking command. */
async function serve(page, req) {
  if (req.status) return `ok\n${(await statusLines(page)).join('\n')}`;
  if (req.ask || req.fragen) {
    if (!(await openQuestions(page))) return 'no house call with „Fragen" on the page';
  }
  if (req.ask) {
    await page.getByLabel('Deine Frage').fill(req.ask);
    await page.getByRole('button', { name: 'Frage senden' }).click();
    await page.waitForTimeout(2000);
  }
  if (req.file) await page.screenshot({ path: req.file, fullPage: true });
  return 'ok';
}

async function main() {
  // `shot`/`ask` beside a running hold: the hold page does it.
  if ((a.cmd === 'shot' || a.cmd === 'ask' || a.cmd === 'status') && lockHolder()?.what?.startsWith('hold')) {
    const status = a.cmd === 'status';
    const file = join(SHOTS, a.cmd === 'shot' ? `${a.name}.png` : `${a.cmd}-${Date.now()}.png`);
    const answer = `${file}.antwort`;
    mkdirSync(SHOTS, { recursive: true });
    for (const f of [file, answer]) { try { unlinkSync(f); } catch { /* none yet */ } }
    writeFileSync(SHOT_REQUEST, JSON.stringify({ file: status ? null : file, answer, fragen: !!a.fragen, ask: a.text ?? null, status }));
    const end = Date.now() + 30_000;
    while (Date.now() < end && !existsSync(answer)) await new Promise((r) => setTimeout(r, 500));
    const said = existsSync(answer) ? readFileSync(answer, 'utf8') : null;
    try { unlinkSync(answer); } catch { /* none */ }
    // 5713s: unanswered, the request must not outlive its asker — a later hold
    // (another seat, whose /tmp cannot see this answer path) took it and died.
    if (said === null) {
      try { if (JSON.parse(readFileSync(SHOT_REQUEST, 'utf8')).answer === answer) unlinkSync(SHOT_REQUEST); } catch { /* taken or gone */ }
    }
    if (said === null || !said.startsWith('ok')) { say(`FAILED: ${said ?? 'the hold page did not answer in 30 s'}`); process.exit(1); }
    if (status) { for (const line of said.split('\n').slice(1)) say(line); say('(from the hold page — the guardian link line needs `status` without a running hold)'); return; }
    say(a.cmd === 'shot' ? `screenshot ${file} (of the hold page)` : `asked „${a.text}" — screenshot ${file}`);
    return;
  }
  if (a.cmd === 'ask') { say('FAILED: ask needs a running `hold` (the child in the house call)'); process.exit(2); }
  let page = await open('');
  const contacts = watchContactsVerdict(page.context());
  try {
    if (a.cmd === 'setup') {
      const end = Date.now() + 15 * 60_000;
      if ((await heldRole(page, 15_000)) !== ROLE) {
        say(`setting up ${ROLE} on ${a.base} (profile ${a.profile}) — account at „Ab 6", role, then elternteil as contact (up to 15 min)`);
        let roleAnswer = null;
        page = await reopen(page, `#testwelt=1&einrichten=${ROLE}`, (p) => p.on('response', async (r) => {
          if (r.request().method() === 'POST' && r.url().endsWith('/testgeraete/rolle')) {
            roleAnswer = `${r.status()} ${(await r.text().catch(() => '')).slice(0, 120)}`;
            say(`  the server on taking ${ROLE}: ${roleAnswer}`);
          }
        }));
        // 3747r: where the first start stands, each time it changes — a setup
        // that never reaches the role pick names the screen it stopped on.
        let shown = '';
        while (Date.now() < end && (await heldRole(page, 5_000)) !== ROLE) {
          const now = await screenLine(page);
          if (now !== shown) say(`  page: ${now || '(empty)'}`);
          shown = now;
          await page.waitForTimeout(3000);
        }
        if ((await heldRole(page, 5_000)) !== ROLE) {
          return fail(page, roleAnswer?.includes('role_taken')
            ? `the role ${ROLE} is held by another account (an older setup) — free it with \`kz-host action app dev-testrolle freigeben ${ROLE}\`, then setup again`
            : `the role ${ROLE} was not taken (server: ${roleAnswer ?? 'never asked — the role pick did not come up'})`);
        }
      }
      say(`role ${ROLE} held, level ${await level(page) ?? '?'}; waiting for elternteil as contact (the page's connection.contacts)`);
      let said = null;
      while (Date.now() < end) {
        if (contacts.ok === true) {
          say('contact: elternteil (connection.contacts green) — next: `hold`, and family.child-setup on elternteil');
          return;
        }
        if (contacts.error && contacts.error !== said) { said = contacts.error; say(`  connection.contacts: ${said}`); }
        // 5713s: a fresh child stays at level 0 (own choice holds no 6 since 5022b) and
        // may ask nobody — waiting cannot help; the setup path for it is 5735.
        if (said?.includes('Stufe 0')) {
          return fail(page, 'this child account is at level 0 and may ask nobody for contact — a fresh account cannot reach „Ab 6" by itself any more (task 5735)');
        }
        await page.waitForTimeout(5000);
      }
      return fail(page, said?.includes('Anfrage zugestellt, keine Antwort')
        ? `elternteil did not become a contact within 15 min — ${ONE_SIDED}`
        : `elternteil did not become a contact within 15 min (${said ?? 'no connection.contacts result — is the page\'s test loop running?'}; is elternteil's test loop running on the iPhone?)`);
    }
    if ((await heldRole(page)) !== ROLE) return fail(page, `this profile holds no ${ROLE} role — run "setup" first`, 2);
    if (a.cmd === 'status') {
      await toFamily(page).catch(() => {});
      say(`guardian: ${await linkState(page)}`);
      for (const line of await statusLines(page)) say(line);
      return;
    }
    if (a.cmd === 'link') {
      await toFamily(page);
      if (!(await page.getByText('QR-Code scannen').first().isVisible().catch(() => false))) return fail(page, `no code entry here — ${await linkState(page)}`, 2);
      await page.getByRole('button', { name: 'Kein QR? Code eingeben' }).click();
      await page.getByLabel('Verknüpfungscode vom Elternteil').fill(a.code);
      await page.getByRole('button', { name: 'Verknüpfen' }).first().click();
      // The question before the link (1353e): the same word confirms it.
      const confirm = page.getByRole('button', { name: 'Verknüpfen' }).first();
      await page.waitForTimeout(1500);
      if (await page.getByLabel('Verknüpfungscode vom Elternteil').isVisible().catch(() => false)) {
        return fail(page, 'the app did not take the code (wrong, expired or used — have family.child-setup show a new one)');
      }
      await confirm.click();
      await page.getByText(/unterwegs|^Verknüpft mit /).first().waitFor({ timeout: 30_000 })
        .catch(() => fail(page, 'after „Verknüpfen" no request stands on the Familie screen'));
      say(`link request sent: ${await linkState(page)} — staying online 2 min so it goes out`);
      await page.waitForTimeout(120_000);
      say(`now: ${await linkState(page)}`);
      return;
    }
    if (a.cmd === 'hold') {
      await leaveTestlauf(page);
      say(`holding ${ROLE} online for ${a.stay} s (level ${await level(page) ?? '?'}) — \`shot <name>\` takes the page's screenshot`);
      const until = Date.now() + a.stay * 1000;
      let lastSay = Date.now();
      let seen = 0;
      while (Date.now() < until) {
        seen = await printNotes(page, seen);
        if (existsSync(SHOT_REQUEST)) {
          let req = null;
          try { req = JSON.parse(readFileSync(SHOT_REQUEST, 'utf8')); } catch { /* half written: next tick */ }
          if (req) {
            try { unlinkSync(SHOT_REQUEST); } catch { /* taken */ }
            const said = await serve(page, req).catch((e) => `failed: ${e?.message ?? e}`);
            say(`  ${req.status ? 'status' : req.ask ? `asked „${req.ask}"` : 'screenshot'} → ${said.split('\n')[0]}${req.file ? ` (${req.file})` : ''}`);
            // 5713s: an asker that gave up, or sits in another seat's /tmp, has no
            // folder to answer into — say so and hold on, never end the hold.
            if (req.answer) { try { writeFileSync(req.answer, said); } catch (e) { say(`  the answer could not be written (${e?.code ?? e}) — its asker is gone`); } }
          }
        }
        if (Date.now() - lastSay > 300_000) { lastSay = Date.now(); say(`  still holding, ${Math.round((until - Date.now()) / 1000)} s left`); }
        await page.waitForTimeout(1000);
      }
      say('hold over');
      return;
    }
    if (a.cmd === 'shot') {
      await leaveTestlauf(page);
      await page.waitForTimeout(3000);
      mkdirSync(SHOTS, { recursive: true });
      const file = join(SHOTS, `${a.name}.png`);
      const said = await serve(page, { file, fragen: !!a.fragen });
      if (said !== 'ok') return fail(page, said);
      say(`screenshot ${file}`);
    }
  } finally {
    await shut(page);
  }
}

main().catch((err) => { if (stopping) return waitForStop(); say(`FAILED: ${err?.message ?? err}`); process.exit(2); });
