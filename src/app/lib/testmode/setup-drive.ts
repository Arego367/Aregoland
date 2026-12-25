/**
 * Setting a test app up for its role without a hand on the device (3653ar,
 * card 0.130). The Windows and Linux test apps have no page driver like the
 * Apple shells' DebugDriver and no adb like Android: started as
 * `--einrichten <role>`, their shell opens dev's page with `#einrichten=<role>`;
 * a browser member opens `#testwelt=1&einrichten=<role>` itself (3489kb,
 * devices/browser-roles.ps1),
 * and this file walks the first start the way a person does — the language
 * („Weiter"), the welcome (the privacy tick, „Weiter"), „Neues Konto anlegen",
 * the role's level (adults „Ab 18 — Erwachsen", the two Kind roles „Ab 12"),
 * and on „Testrolle wählen" the role's „Übernehmen". The same steps as
 * DebugDriver.testWorld (native/ios), here in the page.
 *
 * Only in the test app's bundle (test-start.ts). A step that finds nothing
 * within its time is passed — an account that stands already goes straight to
 * the role pick — and the drive ends at the role pick's „Übernehmen" or after
 * ten minutes. The wish is kept in the session until then, so a reload in
 * between goes on.
 *
 * 5508: a test device whose account the server no longer has stands on
 * „Dein Konto gibt es nicht mehr" (AccountEndedScreen) — no role pick, no run,
 * nothing reported. 28.11 freund's role was lent to an emulator and never came
 * back, the night's sweep deleted the role-less account, and a restart with
 * `--einrichten freund` changed nothing for 35 h. So the drive does what a
 * person does there: „Daten auf diesem Gerät löschen" (the same local wipe),
 * then a fresh start with the wish in the fragment (the wipe empties the
 * session too) that walks the first start into a new account and the role.
 * Only on an explicit wish and only in the test world — a role's account on dev
 * holds no person's data.
 *
 * 6816b: `--einrichten nest-<12 characters>` adds an own Nest to the account that
 * stands here — the code a Nest's terminal prints, small letters. The Windows
 * test app has no hand that could type it (devices/start-test-app.ps1 `nest`).
 * It is the way „Verbinden" takes with a typed code; it sets up no role.
 */

import { isAccountEnded } from '@/app/auth/account-ended';
import { wipeLocalAccount } from '@/app/auth/account-deletion';
import { takeRoleOnServer } from '@/app/lib/testmode/roles-api';
import { ARRIVAL_MARK, isTestWorld } from '@/app/lib/testmode/test-world';
import { isScriptRole } from '@/app/lib/testmode/script-roles';
import { reportResult } from '@/app/lib/testmode/report';
import { getSessionToken } from '@/app/auth/session-token';
import { rememberRole } from '@/app/lib/testmode/test-mode-state';

const WISH_KEY = 'aregoland_testeinrichten';
const ROLE = /^[a-z][a-z0-9-]{0,29}$/;
const TOTAL_MS = 10 * 60_000;
/** 5685: set before the reload that passes the level step at 0; the next load skips the sign-up taps. */
const PASSED_LEVEL_KEY = 'aregoland_testeinrichten_stufe0';

/** The role names the role pick shows (de.json testmode.role.names). */
const ROLE_NAMES: Record<string, string> = {
  kind: 'Kind', elternteil: 'Elternteil', freund: 'Freund', grosseltern: 'Großelternteil', kind2: 'Zweites Kind', 'android-erwachsen': 'Android-Erwachsen',
  'safari-mac': 'Safari (Mac)', 'firefox-laptop': 'Firefox (Laptop)', 'edge-laptop': 'Edge (Laptop)', 'chrome-laptop': 'Chrome (Laptop)',
  'skript-sender': 'Skript-Sender (Server)', 'skript-kind': 'Skript-Kind (Server)', 'skript-empfehler': 'Skript-Empfehler (Server)',
};

/** The name the role pick shows for `role`, as the drive looks for it. */
export function roleName(role: string): string {
  return ROLE_NAMES[role] ?? role;
}

/**
 * A level-0 account may ask nobody for contact (441i): the Kind roles take 12,
 * the rest 18. 3964i/5735: the server child stays at 0, as a child's account
 * begins (Vision 1B.2B.3C) — the own choice holds no 6 (5022b), and from 12 no
 * guardian sets a level any more (`child_self_verified`). Its guardian's code
 * links it (`server-child.mjs link`) and family.child-setup sets 6.
 * 5685 (Aras 5685h): 0 is no own choice any more — `null` means „pick no
 * level": the account is in already (`markOnboardingDone` runs before the
 * level step), so the drive reloads past the step and the account keeps its
 * start level 0.
 */
export function roleLevel(role: string): string | null {
  if (role === 'skript-kind') return null;
  return role.startsWith('kind') ? 'Ab 12' : 'Ab 18 — Erwachsen';
}

/** The role from the fragment (`einrichten=<role>`), or null. */
export function wishFromHash(hash: string): string | null {
  const m = /(?:^#?|&)einrichten=([^&]+)/.exec(hash);
  const role = m ? decodeURIComponent(m[1]) : '';
  return ROLE.test(role) ? role : null;
}

/** Elements whose own text is `text` (or holds it, `contains`), visible, innermost first. */
export function findText(root: ParentNode, text: string, contains = false): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('button, a, label, [role="button"], [role="radio"], [role="checkbox"], h1, h2, h3, p, span, div'))) {
    const t = (el.innerText ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (!t || (contains ? !t.includes(text) : t !== text)) continue;
    if (out.some((o) => el.contains(o))) continue;
    for (let i = out.length - 1; i >= 0; i--) if (out[i].contains(el)) out.splice(i, 1);
    out.push(el);
  }
  return out;
}

function clickable(el: HTMLElement): HTMLElement {
  return el.closest<HTMLElement>('button, a, label, [role="button"], [role="radio"], [role="checkbox"]') ?? el;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor<T>(find: () => T | null, ms: number): Promise<T | null> {
  const end = Date.now() + ms;
  for (;;) {
    const v = find();
    if (v) return v;
    if (Date.now() > end) return null;
    await pause(500);
  }
}

async function tap(text: string, ms: number, contains = false): Promise<boolean> {
  const el = await waitFor(() => findText(document, text, contains)[0] ?? null, ms);
  if (!el) return false;
  clickable(el).click();
  await pause(1200);
  return true;
}

/** The privacy tick: clicked only when its box is not ticked yet (a second run must not untick it). */
async function tick(text: string, ms: number): Promise<void> {
  const el = await waitFor(() => findText(document, text, true)[0] ?? null, ms);
  if (!el) return;
  const box = clickable(el).querySelector<HTMLInputElement>('input[type="checkbox"]')
    ?? el.closest('label, div')?.querySelector<HTMLInputElement>('input[type="checkbox"]') ?? null;
  if (box?.checked) return;
  clickable(el).click();
  await pause(800);
}

/** On the role pick: the „Übernehmen" in the row titled with the role's name. */
async function takeRole(role: string, ms: number): Promise<boolean> {
  const name = roleName(role);
  const button = await waitFor(() => {
    for (const title of findText(document, name)) {
      let row: HTMLElement | null = title;
      for (let up = 0; row && up < 6; up++, row = row.parentElement) {
        const b = findText(row, 'Übernehmen')[0];
        if (b) return clickable(b);
      }
    }
    return null;
  }, ms);
  if (!button) return false;
  button.click();
  return true;
}

/** 5508: the start page that brings the wish back after the wipe (the fragment survives the reload, the session does not). */
export function freshStartHash(role: string): string {
  return `#${ARRIVAL_MARK}&einrichten=${encodeURIComponent(role)}`;
}

/**
 * 5508: the ended account's local data goes (twice at most: a native mirror
 * file still in use is cleared on the second try, AccountEndedScreen's own
 * „press again"), then the page starts anew with the wish. False when the
 * wipe left something — the screen stays, the next start tries again.
 */
async function clearEndedAccount(role: string): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    let wiped: boolean;
    try { wiped = await wipeLocalAccount(); } catch { wiped = true; }
    if (wiped) {
      history.replaceState(null, '', `${location.pathname}${location.search}${freshStartHash(role)}`);
      location.reload();
      return true;
    }
    await pause(2000);
  }
  return false;
}

/** 6816b: the Nest code in a wish `nest-<12 characters>`, as the pairing takes it, or null. */
export function nestWish(wish: string): string | null {
  const m = /^nest-([a-z2-9]{12})$/.exec(wish);
  return m ? m[1].toUpperCase() : null;
}

/**
 * 6816b: links the Nest behind `code` to the account that stands here — the
 * calls of AddNestCard („Verbinden", then the Nest's confirmation), without its
 * page. The end goes to the KZ as one result, so whoever started the drive reads
 * there which step failed.
 */
async function pairOwnNest(code: string): Promise<void> {
  const at = Date.now();
  let step = 'account';
  let error: string | null = null;
  try {
    const { loadIdentity } = await import('@/app/auth/identity');
    if (!(await waitFor(() => (loadIdentity() && getSessionToken() ? true : null), 3 * 60_000))) throw new Error('kein angemeldetes Konto auf diesem Gerät');
    const [pairing, names, bytes] = await Promise.all([
      import('@/app/lib/nest-pairing'), import('@/app/lib/nest/nest-name'), import('@/app/lib/nest/nest-byte-transport'),
    ]);
    step = 'code';
    const r = await pairing.redeemNestPairCodeChecked(code);
    if (r.kind !== 'ok') throw new Error(r.kind === 'mismatch' ? 'der Code passt nicht zum Schlüssel des Nests' : 'der Code gilt nicht (mehr)');
    step = 'confirm';
    const ack = pairing.waitForNestPairAck(r.info.deviceId, 2 * 60_000);
    await pairing.sendNestPairAnchor(r.info);
    if (!(await ack)) throw new Error('das Nest hat nicht bestätigt (2 min gewartet)');
    names.rememberNestName(r.info.deviceId, names.nestNameFrom(r.info));
    const transport = bytes.getNestByteTransport();
    transport.bindPairedNest(r.info.deviceId);
    transport.storePairedNest(r.info.deviceId, await pairing.takePairedNestAddr(r.info.deviceId));
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  await reportResult({
    scenario: 'connection.nest-drive', category: 'connection', sections: ['0.130'],
    ok: error === null, failedStep: error === null ? null : step, error, durationMs: Date.now() - at, at,
  });
}

let running = false;

/** At start (test-start.ts): a wish in the fragment or the session starts the drive. */
export function startSetupDrive(): void {
  if (running || typeof window === 'undefined') return;
  let role = wishFromHash(location.hash);
  try {
    if (role) sessionStorage.setItem(WISH_KEY, role);
    else role = wishFromHash(`#einrichten=${sessionStorage.getItem(WISH_KEY) ?? ''}`);
  } catch { /* no session storage: this start only */ }
  if (!role) return;
  running = true;
  const wanted = role;
  const end = Date.now() + TOTAL_MS;
  void (async () => {
    try {
      const nest = nestWish(wanted);
      if (nest) {
        // The code is good for one try: a reload must not send it again.
        try { sessionStorage.removeItem(WISH_KEY); } catch { /* this start only */ }
        await pairOwnNest(nest);
        return;
      }
      if (isAccountEnded() && isTestWorld()) {
        await clearEndedAccount(wanted);
        return;
      }
      let passedLevel = false;
      try { passedLevel = sessionStorage.getItem(PASSED_LEVEL_KEY) === wanted; sessionStorage.removeItem(PASSED_LEVEL_KEY); } catch { /* no session storage */ }
      // The language is German already (test-start.ts); a picker still standing is passed either way.
      if (!passedLevel) {
        if (!(await tap('Weiter', 8_000))) await tap('Continue', 2_000);
        await tick('Ich habe die Datenschutzerkl', 30_000);
        await tap('Weiter', 10_000);
        if (await tap('Neues Konto anlegen', 30_000)) {
          await waitFor(() => findText(document, 'Was willst du ausprobieren?', true)[0] ?? null, 60_000);
          const level = roleLevel(wanted);
          if (level === null) {
            // 5685: no level to pick — reload past the step; the wish stays in
            // session storage (this run never ends, so `finally` does not drop it).
            try { sessionStorage.setItem(PASSED_LEVEL_KEY, wanted); } catch { /* the next load taps again, slower */ }
            location.reload();
            await new Promise<never>(() => {});
          }
          await tap(level as string, 10_000, true);
          await tap('Weiter', 10_000);
          await tap('Ohne Änderung weiter', 8_000);
        }
      }
      // 3522bs: a script role is hidden from the role pick — once the pick
      // stands (the account is there), the drive takes it on the server.
      if (isScriptRole(wanted)) {
        await waitFor(() => findText(document, 'Testrolle wählen')[0] ?? null, Math.max(0, end - Date.now()));
        const r = await takeRoleOnServer(wanted, 'CC-Server (Skript)');
        if (r.outcome === 'taken' || (r.outcome === 'already_holds' && r.holds === wanted)) rememberRole(wanted);
        return;
      }
      await takeRole(wanted, Math.max(0, end - Date.now()));
    } finally {
      try { sessionStorage.removeItem(WISH_KEY); } catch { /* gone with the session */ }
      running = false;
    }
  })();
}
