import { test, expect, type Page } from '@playwright/test';

/**
 * Adding 2FA codes by scanning (AddOtpFlow.tsx, 597h; 3372b test gap).
 * passwords-screen.spec.ts drives „Schlüssel eintippen"; this drives the
 * scanner paths with a canvas camera the real scanner reads:
 *
 *   O1 an otpauth:// code → „2FA-Code speichern" with the account and the
 *      issuer as name; an emptied name is refused at the field; saving hands
 *      the account and the name over and closes
 *   O2 a counter-based (HOTP) code is refused with the reason, nothing lands
 *   O3 a Google transfer → „Welche sollen mit?": the count, the refused
 *      counter account named, one already in the vault unticked and marked
 *      „schon im Tresor", „1 übernehmen" imports exactly the new one, and
 *      „Umzug fertig" follows
 *   O4 a transfer that does not land (store full) → toast, no „Umzug fertig"
 *
 * Runs against the dev server of THIS work folder (playwright.config.ts).
 */

const HOST = '#add-otp-host';
const RFC_SECRET_B32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // "12345678901234567890"

// otpauth-migration:// built by hand, as in passwords-totp.smoke.mjs.
const ascii = (s: string) => [...Buffer.from(s, 'latin1')];
function varint(n: number): number[] {
  const out: number[] = [];
  while (n >= 0x80) { out.push((n & 0x7f) | 0x80); n = Math.floor(n / 128); }
  out.push(n);
  return out;
}
const field = (num: number, wire: number, payload: number[]) => [...varint(num * 8 + wire), ...payload];
const lenField = (num: number, bytes: number[]) => field(num, 2, [...varint(bytes.length), ...bytes]);
type P = { secret: number[]; name: string; issuer: string; type: number };
const params = (p: P) => [
  ...lenField(1, p.secret), ...lenField(2, ascii(p.name)), ...(p.issuer ? lenField(3, ascii(p.issuer)) : []),
  ...field(4, 0, varint(1)), ...field(5, 0, varint(1)), ...field(6, 0, varint(p.type)),
];
function migrationUri(list: P[]): string {
  const bytes = [...list.flatMap((p) => lenField(1, params(p))), ...field(2, 0, varint(1)), ...field(3, 0, varint(1)), ...field(4, 0, varint(0)), ...field(5, 0, varint(7))];
  return `otpauth-migration://offline?data=${encodeURIComponent(Buffer.from(bytes).toString('base64'))}`;
}

async function mount(page: Page, qr: string, existing: string | null = null, importResult = -1): Promise<void> {
  await page.goto('/');
  await page.evaluate(async ([q, e, r]) => {
    let m: typeof import('./add-otp-flow.mount');
    try {
      m = await import('/tests/add-otp-flow.mount.ts');
    } catch (err) {
      throw new Error(`Mount helper not loadable — does the dev server serve this work folder? ${String(err)}`);
    }
    await m.mountAddOtp(q as string, e as string | null, r as number);
  }, [qr, existing, importResult] as const);
  await page.getByRole('button', { name: /QR-Code scannen/ }).click();
}

const win = <T,>(page: Page, key: string) => page.evaluate((k) => (window as unknown as Record<string, unknown>)[k], key) as Promise<T>;

test('O1 a scanned code is named, an empty name refused, saving hands it over', async ({ page }) => {
  await mount(page, 'otpauth://totp/GitHub:mia%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub');
  const sheet = page.getByRole('dialog', { name: '2FA-Code speichern' });
  await expect(sheet).toBeVisible({ timeout: 20_000 });
  await expect(sheet).toContainText('QR-Code erkannt.');
  await expect(sheet).toContainText('Konto: mia@example.com');
  const name = sheet.getByLabel('Name', { exact: true });
  await expect(name).toHaveValue('GitHub');
  await name.fill('');
  await sheet.getByRole('button', { name: 'Speichern' }).click();
  await expect(sheet).toContainText('Gib dem Dienst einen Namen.');
  expect(await win<unknown[]>(page, '__accounts')).toEqual([]);
  await name.fill('GitHub privat');
  await sheet.getByRole('button', { name: 'Speichern' }).click();
  await expect.poll(() => win(page, '__accounts')).toEqual([{ name: 'GitHub privat', secret: 'JBSWY3DPEHPK3PXP', account: 'mia@example.com' }]);
  await expect.poll(() => win(page, '__closed')).toBe(1);
});

test('O2 a counter-based code is refused with the reason', async ({ page }) => {
  await mount(page, 'otpauth://hotp/Old:me?secret=JBSWY3DPEHPK3PXP&counter=3');
  await expect(page.getByText('Dieser Code zählt bei jeder Anmeldung weiter statt nach der Uhr.', { exact: false })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('dialog', { name: '2FA-Code speichern' })).toHaveCount(0);
  expect(await win<unknown[]>(page, '__accounts')).toEqual([]);
});

const TRANSFER = migrationUri([
  { secret: ascii('12345678901234567890'), name: 'old', issuer: 'GitHub', type: 2 },
  { secret: ascii('abcdefghijabcdefghij'), name: 'mia', issuer: 'Posteo', type: 2 },
  { secret: ascii('zyxwvutsrqzyxwvutsrq'), name: 'Old:counter', issuer: '', type: 1 },
]);

test('O3 a transfer: count, refused account, already-there unticked, imports only the new one', async ({ page }) => {
  await mount(page, TRANSFER, RFC_SECRET_B32);
  const sheet = page.getByRole('dialog', { name: 'Welche sollen mit?' });
  await expect(sheet).toBeVisible({ timeout: 20_000 });
  await expect(sheet).toContainText('2 Konten gefunden.');
  await expect(sheet).toContainText('1 Konto zählt bei jeder Anmeldung weiter');
  await expect(sheet).toContainText('schon im Tresor');
  await sheet.getByRole('button', { name: '1 übernehmen' }).click();
  await expect.poll(() => win<Array<Array<{ issuer: string }>>>(page, '__imported')).toHaveLength(1);
  const imported = await win<Array<Array<{ issuer: string; secret: string }>>>(page, '__imported');
  expect(imported[0].map((a) => a.issuer)).toEqual(['Posteo']);
  await expect(page.getByRole('dialog', { name: 'Umzug fertig' })).toBeVisible();
});

test('O4 a transfer that does not land says so and does not report done', async ({ page }) => {
  await mount(page, TRANSFER, null, 0);
  const sheet = page.getByRole('dialog', { name: 'Welche sollen mit?' });
  await expect(sheet).toBeVisible({ timeout: 20_000 });
  await sheet.getByRole('button', { name: '2 übernehmen' }).click();
  await expect.poll(() => win<unknown[]>(page, '__imported')).toHaveLength(1);
  await expect(page.getByRole('dialog', { name: 'Umzug fertig' })).toHaveCount(0);
  await expect(sheet).toBeVisible();
});
