import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';
import { addPasswordEntry, countPasswordEntries, entryNameFor, getPasswordEntry, hasOtpSecret, loadPasswordEntries, removePasswordEntry, updatePasswordEntry } from '@/app/lib/passwords/entries';
import { otpCode } from '@/app/lib/passwords/otp-code';
import { buildOtpauthUri, parseOtpauthUri, type OtpAccount } from '@/app/lib/passwords/otpauth';
import { totp } from '@/app/lib/passwords/totp';
import { base32Decode } from '@/app/lib/passwords/base32';
import { GENERATOR_DEFAULTS, generatePassword } from '@/app/lib/passwords/generator';
import { addVaultCard, getVaultCard, normalizeCode, removeVaultCard } from '@/app/lib/passwords/cards';

/**
 * 3750d (card 13, also 3828l): the vault as this device's core keeps it
 * (cards module, 0.134.5). An entry with a 2FA code is written — name trimmed,
 * the password kept exactly as typed — reads back and is counted; its code is
 * the RFC 6238 one and the same as the browser extension's TypeScript copy
 * gives; the setup link reads back to the same account; the generator makes a
 * password of the asked length; editing takes the code off; a customer card
 * is kept with its barcode number without spaces; both are deleted again.
 * Nothing it writes stays; between own devices the entry and the card travel
 * and their deletes follow, as any entry's do.
 */
const RFC6238_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // "12345678901234567890"

export default scenarioOf({
  id: 'connection.vault',
  texts: {
    title: 'Tresor: Eintrag mit 2FA-Code, Karte, löschen',
    steps: {
      write: 'Eintrag mit 2FA-Code anlegen',
      read: 'Eintrag wieder lesen und zählen',
      code: '2FA-Code stimmt',
      link: 'Einrichtungs-Link liest sich zurück',
      generate: 'Passwort würfeln',
      edit: 'Bearbeiten nimmt den Code ab',
      card: 'Kundenkarte anlegen und entfernen',
      delete: 'Eintrag löschen',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const nonce = newNonce();
    const name = `Testlauf ${nonce}`;
    const password = '  geheim mit Leerzeichen  ';
    const otp: OtpAccount = { secret: RFC6238_SECRET, account: 'test@aregoland.de', issuer: 'Testlauf', algorithm: 'SHA1', digits: 8, period: 30 };
    let id = '';
    let cardId = '';
    try {
      await ctx.step('write', async () => {
        const entry = addPasswordEntry({ name: `  ${name}  `, username: 'test', password, otp });
        if (!entry) throw new Error('the entry lies nowhere');
        id = entry.id;
        if (entry.name !== name) throw new Error(`name ${JSON.stringify(entry.name)}`);
        if (entry.password !== password) throw new Error('the password was not kept as typed');
        if (addPasswordEntry({ name: '   ' })) throw new Error('an entry without a name was taken');
      });
      await ctx.step('read', async () => {
        const found = getPasswordEntry(id);
        if (!found || found.otp?.secret !== RFC6238_SECRET) throw new Error('the entry does not read back with its code');
        const all = loadPasswordEntries();
        if (!hasOtpSecret(all, RFC6238_SECRET)) throw new Error('its 2FA key is not found in the vault');
        const n = countPasswordEntries(all);
        if (n.all !== all.length || n.codes < 1) throw new Error(`counted ${JSON.stringify(n)} for ${all.length}`);
      });
      await ctx.step('code', async () => {
        const at = 59_000;
        const got = otpCode(otp, at);
        if (got?.code !== '94287082' || got.left !== 1) throw new Error(`RFC 6238 at 59 s gives ${JSON.stringify(got)}`);
        const key = base32Decode(RFC6238_SECRET);
        const now = Date.now();
        const ext = key && (await totp(key, now, { algorithm: 'SHA1', digits: 6, period: 30 }));
        const mine = otpCode({ ...otp, digits: 6 }, now)?.code;
        if (!ext || mine !== ext) throw new Error(`core ${mine} and extension ${ext} differ`);
        if (otpCode({ ...otp, secret: 'nicht base32!' }, now) !== null) throw new Error('a broken key gave a code');
      });
      await ctx.step('link', async () => {
        const back = parseOtpauthUri(buildOtpauthUri(otp));
        if (!back.ok) throw new Error(`the setup link is refused: ${back.reason}`);
        if (back.account.secret !== otp.secret || back.account.issuer !== otp.issuer || back.account.digits !== 8) throw new Error(`read back ${JSON.stringify(back.account)}`);
        if (entryNameFor(back.account, 'Ohne Namen') !== 'Testlauf') throw new Error('the name from the link is not its issuer');
      });
      await ctx.step('generate', async () => {
        const pw = generatePassword({ ...GENERATOR_DEFAULTS, length: 24, symbols: false, avoidAmbiguous: true });
        if (!pw || pw.length !== 24) throw new Error(`generated ${pw === null ? 'nothing' : `${pw.length} characters`}`);
        if (/[^A-Za-z0-9]|[0O1lI]/.test(pw)) throw new Error('the generator used a left-out character');
        if (generatePassword({ ...GENERATOR_DEFAULTS, lower: false, upper: false, digits: false, symbols: false }) !== null) throw new Error('a password without any set was made');
      });
      await ctx.step('edit', async () => {
        const edited = updatePasswordEntry(id, { name, username: 'test', password });
        if (!edited || edited.otp) throw new Error('editing did not take the code off');
        if (getPasswordEntry(id)?.otp) throw new Error('the code is still stored');
      });
      await ctx.step('card', async () => {
        const code = normalizeCode('4006 3813 3393 1', 'barcode');
        if (!code || code.value !== '4006381333931') throw new Error(`barcode kept as ${JSON.stringify(code)}`);
        const card = addVaultCard({ name: `Karte ${nonce}`, code });
        if (!card) throw new Error('the card lies nowhere');
        cardId = card.id;
        if (getVaultCard(cardId)?.kind !== 'card') throw new Error('the card does not read back');
        if (!removeVaultCard(cardId) || getVaultCard(cardId)) throw new Error('the card did not go');
        cardId = '';
      });
      await ctx.step('delete', async () => {
        if (!removePasswordEntry(id)) throw new Error('the delete lies nowhere');
        if (getPasswordEntry(id)) throw new Error('the entry is still there');
        id = '';
      });
    } finally {
      if (cardId) removeVaultCard(cardId);
      if (id) removePasswordEntry(id);
    }
  },
});
